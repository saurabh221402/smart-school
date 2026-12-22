import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Providers } from '@smartschool/providers';
import { AuditService } from '../../common/audit/audit.service';
import { ScopeService } from '../../common/auth/scope.service';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';
import { PROVIDERS } from '../providers/providers.module';

export const MAX_FILE_BYTES = 10 * 1024 * 1024; // FR-STU-05
export const DOCUMENT_TYPES = ['birth_certificate', 'transfer_certificate', 'photo', 'aadhaar', 'report_card', 'other'] as const;
const URL_TTL_SEC = 600; // signed URLs expire in 10 minutes

/** Detect type from magic bytes, never from the client-supplied name or mime (PRD 10.3 #7). */
export function sniffMime(buf: Buffer): 'application/pdf' | 'image/jpeg' | 'image/png' | null {
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  return null;
}

@Injectable()
export class DocumentsService {
  constructor(
    private readonly db: Db,
    private readonly scope: ScopeService,
    private readonly audit: AuditService,
    @Inject(PROVIDERS) private readonly providers: Providers,
  ) {}

  async upload(p: Principal, studentId: string, type: string, file: { buffer: Buffer; originalname: string } | undefined) {
    if (!file) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'file', message: 'errors.fileRequired' }] });
    if (!(DOCUMENT_TYPES as readonly string[]).includes(type)) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'type', message: 'unknown type' }] });
    if (file.buffer.length > MAX_FILE_BYTES) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'file', message: 'errors.fileTooLarge' }] });
    const mime = sniffMime(file.buffer);
    if (!mime) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'file', message: 'errors.fileType' }] });
    if (type === 'photo' && mime === 'application/pdf') throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'file', message: 'errors.fileType' }] });

    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, studentId, 'students.manage');
    const key = `${p.organizationId}/students/${studentId}/${randomUUID()}`;
    await this.providers.files.put(key, file.buffer, mime);
    // Virus scanning runs through the storage adapter in production (ADR 0008); local dev marks clean.
    const stored = await tx.file.create({
      data: {
        organizationId: p.organizationId,
        bucketKey: key,
        mime,
        size: file.buffer.length,
        checksum: createHash('sha256').update(file.buffer).digest('hex'),
        originalName: file.originalname.slice(0, 200),
        uploadedBy: p.userId,
        scanStatus: this.providers.files.key === 'local' ? 'clean' : 'pending',
      },
    });
    const doc = await tx.studentDocument.create({ data: { organizationId: p.organizationId, studentId, type, fileId: stored.id, uploadedBy: p.userId } });
    if (type === 'photo') await tx.student.update({ where: { id: studentId }, data: { photoFileId: stored.id } });
    await this.audit.record({ action: 'student.document.upload', entityType: 'student', entityId: studentId, after: { type, fileId: stored.id, size: stored.size } });
    return { id: doc.id, fileId: stored.id, type, mime, size: stored.size };
  }

  async list(p: Principal, studentId: string) {
    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, studentId);
    const docs = await tx.studentDocument.findMany({ where: { studentId }, orderBy: { createdAt: 'desc' } });
    const files = await tx.file.findMany({ where: { id: { in: docs.map((d) => d.fileId) } } });
    const byId = new Map(files.map((f) => [f.id, f]));
    return docs.map((d) => ({ id: d.id, type: d.type, createdAt: d.createdAt, mime: byId.get(d.fileId)?.mime, size: byId.get(d.fileId)?.size, name: byId.get(d.fileId)?.originalName }));
  }

  /** Files are private; access only through a 10-minute signed URL (FR-STU-05). */
  async url(p: Principal, studentId: string, documentId: string) {
    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, studentId);
    const doc = await tx.studentDocument.findFirst({ where: { id: documentId, studentId } });
    if (!doc) throw notFound('document');
    return this.signedUrlForFile(doc.fileId);
  }

  async photoUrl(p: Principal, studentId: string) {
    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, studentId);
    const s = await tx.student.findUniqueOrThrow({ where: { id: studentId }, select: { photoFileId: true } });
    if (!s.photoFileId) throw notFound('photo');
    return this.signedUrlForFile(s.photoFileId);
  }

  private async signedUrlForFile(fileId: string) {
    const file = await this.db.tx.file.findUnique({ where: { id: fileId } });
    if (!file || file.scanStatus === 'infected') throw notFound('file');
    return { url: await this.providers.files.signedUrl(file.bucketKey, URL_TTL_SEC), expiresIn: URL_TTL_SEC };
  }

  async remove(p: Principal, studentId: string, documentId: string) {
    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, studentId, 'students.manage');
    const doc = await tx.studentDocument.findFirst({ where: { id: documentId, studentId } });
    if (!doc) throw notFound('document');
    await tx.studentDocument.delete({ where: { id: doc.id } });
    await tx.student.updateMany({ where: { id: studentId, photoFileId: doc.fileId }, data: { photoFileId: null } });
    await this.audit.record({ action: 'student.document.delete', entityType: 'student', entityId: studentId, before: doc });
  }
}

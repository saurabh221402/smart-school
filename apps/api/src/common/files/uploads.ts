import { createHash, randomUUID } from 'node:crypto';
import type { Tx } from '@smartschool/db';
import type { FileStore } from '@smartschool/providers';
import { sniffMime } from '../../modules/people/documents.service';
import type { Principal } from '../context/request-context';
import { AppError } from '../errors/app-error';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export interface UploadedFile { buffer: Buffer; originalname: string }

/** Stores a PDF/JPEG/PNG upload (type sniffed from bytes, PRD 10.3 #7) and records it in `files`. */
export async function storeUpload(tx: Tx, files: FileStore, p: Principal, file: UploadedFile, prefix: string) {
  if (file.buffer.length > MAX_UPLOAD_BYTES) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'file', message: 'errors.fileTooLarge' }] });
  const mime = sniffMime(file.buffer);
  if (!mime) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'file', message: 'errors.fileType' }] });
  const key = `${p.organizationId}/${prefix}/${randomUUID()}`;
  await files.put(key, file.buffer, mime);
  return tx.file.create({
    data: {
      organizationId: p.organizationId, bucketKey: key, mime, size: file.buffer.length,
      checksum: createHash('sha256').update(file.buffer).digest('hex'), originalName: file.originalname.slice(0, 200),
      uploadedBy: p.userId, scanStatus: files.key === 'local' ? 'clean' : 'pending',
    },
  });
}

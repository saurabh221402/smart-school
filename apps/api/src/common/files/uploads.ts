import { createHash, randomUUID } from 'node:crypto';
import type { Tx } from '@smartschool/db';
import type { FileStore, VirusScanner } from '@smartschool/providers';
import type { Principal } from '../context/request-context';
import { AppError } from '../errors/app-error';

/** File type from magic bytes, never from the name or the browser's claim. */
export function sniffMime(buf: Buffer): 'application/pdf' | 'image/jpeg' | 'image/png' | null {
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  return null;
}

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export interface UploadedFile { buffer: Buffer; originalname: string }

/**
 * Scans bytes before they are stored (PRD 10.3 #7). Infected → 422 with `errors.fileInfected`; scanner down → 503
 * (fail closed). Returns the status to record: `clean`, or `unscanned` when scanning is explicitly off.
 */
export async function scanUpload(scanner: VirusScanner, buffer: Buffer): Promise<'clean' | 'unscanned'> {
  let result;
  try {
    result = await scanner.scan(buffer);
  } catch {
    throw new AppError('UPLOAD_SCAN_UNAVAILABLE');
  }
  if (result === 'infected') throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'file', message: 'errors.fileInfected' }] });
  return scanner.key === 'off' ? 'unscanned' : 'clean';
}

/** Stores a PDF/JPEG/PNG upload (type sniffed from bytes, virus-scanned, PRD 10.3 #7) and records it in `files`. */
export async function storeUpload(tx: Tx, providers: { files: FileStore; scanner: VirusScanner }, p: Principal, file: UploadedFile, prefix: string) {
  if (file.buffer.length > MAX_UPLOAD_BYTES) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'file', message: 'errors.fileTooLarge' }] });
  const mime = sniffMime(file.buffer);
  if (!mime) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'file', message: 'errors.fileType' }] });
  const scanStatus = await scanUpload(providers.scanner, file.buffer);
  const key = `${p.organizationId}/${prefix}/${randomUUID()}`;
  await providers.files.put(key, file.buffer, mime);
  return tx.file.create({
    data: {
      organizationId: p.organizationId, bucketKey: key, mime, size: file.buffer.length,
      checksum: createHash('sha256').update(file.buffer).digest('hex'), originalName: file.originalname.slice(0, 200),
      uploadedBy: p.userId, scanStatus,
    },
  });
}

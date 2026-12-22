import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { FileStore } from './types';

/** S3-compatible object storage (AWS S3, Cloudflare R2, MinIO). Bucket stays private; reads via presigned URLs. */
export class S3FileStore implements FileStore {
  readonly key = 's3';
  private readonly s3: S3Client;

  constructor(private readonly cfg: { bucket: string; region: string; endpoint?: string; accessKeyId?: string; secretAccessKey?: string; forcePathStyle?: boolean }) {
    if (!cfg.bucket) throw new Error('S3 storage needs S3_BUCKET');
    this.s3 = new S3Client({
      region: cfg.region || 'auto',
      endpoint: cfg.endpoint || undefined,
      forcePathStyle: cfg.forcePathStyle ?? false,
      credentials: cfg.accessKeyId && cfg.secretAccessKey ? { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey } : undefined,
    });
  }

  private safe(key: string): string {
    if (!key || key.startsWith('/') || key.split('/').some((p) => p === '..' || p === '')) throw new Error('invalid file key');
    return key;
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.s3.send(new PutObjectCommand({ Bucket: this.cfg.bucket, Key: this.safe(key), Body: body, ContentType: contentType, ServerSideEncryption: this.cfg.endpoint ? undefined : 'AES256' }));
  }

  async get(key: string): Promise<Buffer> {
    const r = await this.s3.send(new GetObjectCommand({ Bucket: this.cfg.bucket, Key: this.safe(key) }));
    if (!r.Body) throw new Error('empty object');
    return Buffer.from(await r.Body.transformToByteArray());
  }

  async delete(key: string): Promise<void> {
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.cfg.bucket, Key: this.safe(key) }));
  }

  signedUrl(key: string, expiresInSec: number): Promise<string> {
    return getSignedUrl(this.s3, new GetObjectCommand({ Bucket: this.cfg.bucket, Key: this.safe(key) }), { expiresIn: expiresInSec });
  }
}

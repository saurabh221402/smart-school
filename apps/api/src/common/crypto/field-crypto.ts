import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ENV, type Env } from '../../config/env';

/**
 * Field-level encryption for bank details and medical notes (PRD 10.3 #4).
 * AES-256-GCM; format `v1:<iv>:<tag>:<ciphertext>` (base64url) so keys can rotate by version.
 */
@Injectable()
export class FieldCrypto {
  private readonly key: Buffer;
  constructor(@Inject(ENV) env: Env) {
    this.key = createHash('sha256').update(env.FIELD_ENCRYPTION_KEY).digest();
  }

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join(':');
  }

  decrypt(token: string): string {
    const [v, iv, tag, data] = token.split(':');
    if (v !== 'v1' || !iv || !tag || !data) throw new Error('unsupported ciphertext');
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
  }

  encryptJson(value: unknown): string {
    return this.encrypt(JSON.stringify(value));
  }

  decryptJson<T>(token: string): T {
    return JSON.parse(this.decrypt(token)) as T;
  }
}

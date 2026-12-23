import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Tx } from '@smartschool/db';
import { ENV, type Env } from '../../config/env';
import { AppError } from '../../common/errors/app-error';

const TTL_MS = 5 * 60_000; // FR-AUTH-02: 5-minute expiry
const MAX_ATTEMPTS = 3;
const MAX_SENDS_PER_HOUR = 5;

/** OTPs are stored only as HMAC hashes (FR-AUTH-02). */
@Injectable()
export class OtpService {
  constructor(@Inject(ENV) private readonly env: Env) {}

  private hash(target: string, code: string): string {
    return createHmac('sha256', this.env.OTP_PEPPER).update(`${target}:${code}`).digest('hex');
  }

  async issue(tx: Tx, target: string, purpose: 'login' | 'reset' | 'second_factor' | 'signup'): Promise<string> {
    const since = new Date(Date.now() - 60 * 60_000);
    const sent = await tx.otpChallenge.count({ where: { target, purpose, createdAt: { gte: since } } });
    if (sent >= MAX_SENDS_PER_HOUR) throw new AppError('RATE_LIMITED');
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await tx.otpChallenge.updateMany({ where: { target, purpose, consumedAt: null }, data: { consumedAt: new Date() } });
    await tx.otpChallenge.create({
      data: { target, purpose, codeHash: this.hash(target, code), expiresAt: new Date(Date.now() + TTL_MS) },
    });
    return code;
  }

  /** Verifies and consumes. Attempt counting is committed even when verification fails. */
  async verify(tx: Tx, target: string, purpose: 'login' | 'reset' | 'second_factor' | 'signup', code: string): Promise<'ok' | 'invalid' | 'expired' | 'exceeded'> {
    const challenge = await tx.otpChallenge.findFirst({
      where: { target, purpose, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!challenge) return 'expired';
    if (challenge.expiresAt < new Date()) return 'expired';
    if (challenge.attempts >= MAX_ATTEMPTS) return 'exceeded';
    const a = Buffer.from(challenge.codeHash, 'hex');
    const b = Buffer.from(this.hash(target, code), 'hex');
    if (a.length === b.length && timingSafeEqual(a, b)) {
      await tx.otpChallenge.update({ where: { id: challenge.id }, data: { consumedAt: new Date() } });
      return 'ok';
    }
    const attempts = challenge.attempts + 1;
    await tx.otpChallenge.update({ where: { id: challenge.id }, data: { attempts } });
    return attempts >= MAX_ATTEMPTS ? 'exceeded' : 'invalid';
  }
}

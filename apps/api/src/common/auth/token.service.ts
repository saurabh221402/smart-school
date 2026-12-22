import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { jwtVerify, SignJWT, errors as joseErrors } from 'jose';
import { ENV, type Env } from '../../config/env';
import { AppError } from '../errors/app-error';
import type { AuthUser } from '../context/request-context';

export const ACCESS_TOKEN_TTL_SEC = 15 * 60; // FR-AUTH-04
const ISSUER = 'smartschool';
const AUDIENCE = 'smartschool-api';

@Injectable()
export class TokenService {
  private readonly key: Uint8Array;
  constructor(@Inject(ENV) env: Env) {
    this.key = new TextEncoder().encode(env.JWT_ACCESS_SECRET);
  }

  async signAccess(user: AuthUser): Promise<string> {
    return new SignJWT({ fid: user.familyId, pa: user.isPlatformAdmin, ...(user.impersonatorId ? { imp: user.impersonatorId } : {}) })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.userId)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${ACCESS_TOKEN_TTL_SEC}s`)
      .sign(this.key);
  }

  async verifyAccess(token: string): Promise<AuthUser> {
    try {
      const { payload } = await jwtVerify(token, this.key, { issuer: ISSUER, audience: AUDIENCE, algorithms: ['HS256'] });
      if (typeof payload.sub !== 'string' || typeof payload.fid !== 'string') throw new AppError('UNAUTHENTICATED');
      return {
        userId: payload.sub,
        familyId: payload.fid,
        isPlatformAdmin: payload.pa === true,
        ...(typeof payload.imp === 'string' ? { impersonatorId: payload.imp } : {}),
      };
    } catch (e) {
      if (e instanceof joseErrors.JWTExpired) throw new AppError('TOKEN_EXPIRED');
      throw new AppError('UNAUTHENTICATED');
    }
  }

  /** Opaque refresh token; only its SHA-256 is stored. */
  newRefreshToken(): { token: string; hash: string } {
    const token = randomBytes(32).toString('base64url');
    return { token, hash: TokenService.hash(token) };
  }

  static hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}

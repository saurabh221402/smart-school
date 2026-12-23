import { Controller, Get, HttpCode, Inject, Post, Put, Query, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { type AuthResponse, type SecondFactorChallenge, zLanguage, zOtpRequest, zOtpVerify, zPasswordLogin, zPasswordReset, zSecondFactorVerify, zTwoFactorSet } from '@smartschool/contracts';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Public, UserScoped } from '../../common/auth/access.decorators';
import { CurrentUser } from '../../common/auth/principal.decorator';
import type { AuthUser } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError } from '../../common/errors/app-error';
import { ApiZodBody, ZBody } from '../../common/validation/zod';
import { ENV, type Env } from '../../config/env';
import { AuthService, type IssuedSession } from './auth.service';
import type { Language } from '@smartschool/contracts';

export const REFRESH_COOKIE = 'ss_rt';
const COOKIE_PATH = '/api/v1/auth';
// Per-IP limit on credential endpoints; relaxed only in automated tests.
const AUTH_THROTTLE = { default: { limit: process.env.NODE_ENV === 'test' ? 1000 : 10, ttl: 60_000 } };

/** Sets the httpOnly refresh cookie and returns the body (shared with invitation acceptance). */
export function writeSession(res: Response, session: IssuedSession, secure: boolean): AuthResponse {
  res.cookie(REFRESH_COOKIE, session.refreshToken, { httpOnly: true, secure, sameSite: 'lax', path: COOKIE_PATH, expires: session.refreshExpiresAt });
  return session.response;
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Post('login')
  @Public()
  @HttpCode(200)
  @Throttle(AUTH_THROTTLE)
  @ApiZodBody(zPasswordLogin)
  async login(@ZBody(zPasswordLogin) body: z.infer<typeof zPasswordLogin>, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AuthResponse | SecondFactorChallenge> {
    const result = await this.auth.loginWithPassword(body.identifier, body.password, this.client(req));
    return 'twoFactorRequired' in result ? result : this.respond(res, result);
  }

  /** FR-AUTH-06 second step: the code sent after the password. */
  @Post('2fa/verify')
  @Public()
  @HttpCode(200)
  @Throttle(AUTH_THROTTLE)
  @ApiZodBody(zSecondFactorVerify)
  async verifySecondFactor(@ZBody(zSecondFactorVerify) body: z.infer<typeof zSecondFactorVerify>, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AuthResponse> {
    return this.respond(res, await this.auth.verifySecondFactor(body.challenge, body.code, this.client(req)));
  }

  @Post('2fa/code')
  @UserScoped()
  @HttpCode(200)
  @Throttle(AUTH_THROTTLE)
  twoFactorCode(@CurrentUser() user: AuthUser) {
    if (user.impersonatorId) throw new AppError('FORBIDDEN', { reason: 'impersonation' });
    return this.auth.requestTwoFactorCode(user.userId);
  }

  @Put('2fa')
  @UserScoped()
  @ApiZodBody(zTwoFactorSet)
  setTwoFactor(@CurrentUser() user: AuthUser, @ZBody(zTwoFactorSet) body: z.infer<typeof zTwoFactorSet>) {
    if (user.impersonatorId) throw new AppError('FORBIDDEN', { reason: 'impersonation' });
    return this.auth.setTwoFactor(user.userId, body.enabled, body.code);
  }

  @Post('otp/request')
  @Public()
  @HttpCode(202)
  @Throttle(AUTH_THROTTLE)
  @ApiZodBody(zOtpRequest)
  async requestOtp(@ZBody(zOtpRequest) body: z.infer<typeof zOtpRequest>): Promise<{ sent: true }> {
    await this.auth.requestOtp(body.mobile, body.purpose);
    return { sent: true };
  }

  @Post('otp/verify')
  @Public()
  @HttpCode(200)
  @Throttle(AUTH_THROTTLE)
  @ApiZodBody(zOtpVerify)
  async verifyOtp(@ZBody(zOtpVerify) body: z.infer<typeof zOtpVerify>, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AuthResponse> {
    return this.respond(res, await this.auth.verifyOtp(body.mobile, body.code, this.client(req)));
  }

  @Post('password/reset')
  @Public()
  @HttpCode(204)
  @Throttle(AUTH_THROTTLE)
  @ApiZodBody(zPasswordReset)
  async reset(@ZBody(zPasswordReset) body: z.infer<typeof zPasswordReset>): Promise<void> {
    await this.auth.resetPassword(body.mobile, body.code, body.newPassword);
  }

  @Post('refresh')
  @Public()
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AuthResponse> {
    const token = (req.cookies as Record<string, string | undefined>)[REFRESH_COOKIE];
    if (!token) throw new AppError('UNAUTHENTICATED');
    try {
      return this.respond(res, await this.auth.refresh(token, this.client(req)));
    } catch (e) {
      res.clearCookie(REFRESH_COOKIE, { path: COOKIE_PATH });
      throw e;
    }
  }

  @Post('logout')
  @Public()
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.auth.logout((req.cookies as Record<string, string | undefined>)[REFRESH_COOKIE]);
    res.clearCookie(REFRESH_COOKIE, { path: COOKIE_PATH });
  }

  @Post('logout-all')
  @UserScoped()
  @HttpCode(204)
  async logoutAll(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.auth.logoutAll(user.userId);
    res.clearCookie(REFRESH_COOKIE, { path: COOKIE_PATH });
  }

  @Get('me')
  @UserScoped()
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user, this.db.tx);
  }

  @Put('me/language')
  @UserScoped()
  @HttpCode(204)
  async language(@CurrentUser() user: AuthUser, @ZBody(z.object({ language: zLanguage })) body: { language: Language }): Promise<void> {
    await this.auth.setLanguage(user.userId, body.language);
  }

  /** Development only: read the last OTP sent through the mock SMS adapter (for e2e tests). */
  @Get('dev/last-otp')
  @Public()
  devOtp(@Query('mobile') mobile: string): { code: string } {
    if (this.env.NODE_ENV === 'production') throw new AppError('NOT_FOUND');
    const code = this.auth.devOtps.get(mobile);
    if (!code) throw new AppError('NOT_FOUND');
    return { code };
  }

  private respond(res: Response, session: IssuedSession): AuthResponse {
    return writeSession(res, session, this.env.NODE_ENV === 'production');
  }

  private client(req: Request) {
    return { ip: req.ip, userAgent: req.header('user-agent') };
  }
}

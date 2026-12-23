import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { type AuthResponse, type MembershipSummary, type SecondFactorChallenge, TWO_FACTOR_ROLES, zMobile } from '@smartschool/contracts';
import type { Tx } from '@smartschool/db';
import { t } from '@smartschool/i18n';
import type { Providers } from '@smartschool/providers';
import { AuditService } from '../../common/audit/audit.service';
import { IamService } from '../../common/auth/iam.service';
import { ACCESS_TOKEN_TTL_SEC, TokenService } from '../../common/auth/token.service';
import type { AuthUser } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError } from '../../common/errors/app-error';
import { PROVIDERS } from '../providers/providers.module';
import { OtpService } from './otp.service';
import { dummyVerify, hashPassword, passwordProblem, verifyPassword } from './password';
import type { Language } from '@smartschool/contracts';

const DAY_MS = 24 * 60 * 60_000;
const PARENT_ONLY_ROLES = new Set(['parent', 'student']);

export interface IssuedSession {
  response: AuthResponse;
  refreshToken: string;
  refreshExpiresAt: Date;
}

interface ClientInfo {
  ip?: string;
  userAgent?: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly db: Db,
    private readonly tokens: TokenService,
    private readonly otp: OtpService,
    private readonly audit: AuditService,
    private readonly iam: IamService,
    @Inject(PROVIDERS) private readonly providers: Providers,
  ) {}

  /** FR-AUTH-02 staff login by mobile/email + password. */
  async loginWithPassword(identifier: string, password: string, client: ClientInfo): Promise<IssuedSession | SecondFactorChallenge> {
    const id = identifier.trim();
    // FR-AUTH-08: school-created student usernames are letters/digits with at least one letter.
    const where = id.includes('@')
      ? { email: id.toLowerCase() }
      : /^[a-z][a-z0-9._-]{3,39}$/i.test(id)
        ? { username: id.toLowerCase() }
        : { mobile: this.normalizeMobile(id) };
    const user = await this.db.client.user.findFirst({ where });
    const ok = user?.passwordHash && user.status !== 'disabled'
      ? await verifyPassword(user.passwordHash, password)
      : await dummyVerify(password);
    if (!user || !ok) {
      await this.auditPlatform({ action: 'auth.login_failed', entityType: 'user', entityId: user?.id ?? null });
      throw new AppError('INVALID_CREDENTIALS');
    }
    if (user.isPlatformAdmin || user.twoFactorEnabled) return this.secondFactorChallenge(user);
    return this.startSession(user.id, client, 'password');
  }

  // ───────────── FR-AUTH-06 two-factor ─────────────

  private async secondFactorChallenge(user: { id: string; mobile: string | null; preferredLanguage: Language }): Promise<SecondFactorChallenge> {
    if (!user.mobile) throw new AppError('FORBIDDEN', { reason: 'two_factor_needs_mobile' });
    await this.sendSecondFactor(user.id, user.mobile, user.preferredLanguage);
    return { twoFactorRequired: true, challenge: await this.tokens.signChallenge(user.id), mobile: `••••••${user.mobile.slice(-4)}` };
  }

  private async sendSecondFactor(userId: string, mobile: string, lang: Language) {
    const code = await this.db.run({ kind: 'user', userId }, (tx) => this.otp.issue(tx, mobile, 'second_factor'));
    await this.providers.sms.send({ to: mobile, templateKey: 'otp', text: t(lang, 'messages.otp', { code }) });
    if (this.providers.mockOutbox) this.devOtps.set(mobile, code);
  }

  private async checkSecondFactor(userId: string, mobile: string, code: string) {
    const result = await this.db.run({ kind: 'user', userId }, (tx) => this.otp.verify(tx, mobile, 'second_factor', code));
    this.throwOtpResult(result);
  }

  async verifySecondFactor(challenge: string, code: string, client: ClientInfo): Promise<IssuedSession> {
    const userId = await this.tokens.verifyChallenge(challenge);
    const user = await this.db.client.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.mobile || user.status === 'disabled') throw new AppError('UNAUTHENTICATED');
    await this.checkSecondFactor(user.id, user.mobile, code);
    return this.startSession(user.id, client, 'password_otp');
  }

  /** Sends a code to the user's own mobile before turning two-factor on or off. */
  async requestTwoFactorCode(userId: string): Promise<{ mobile: string }> {
    const user = await this.db.client.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.mobile) throw new AppError('FORBIDDEN', { reason: 'two_factor_needs_mobile' });
    await this.sendSecondFactor(user.id, user.mobile, user.preferredLanguage);
    return { mobile: `••••••${user.mobile.slice(-4)}` };
  }

  async setTwoFactor(userId: string, enabled: boolean, code: string): Promise<{ enabled: boolean }> {
    const user = await this.db.client.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.isPlatformAdmin && !enabled) throw new AppError('FORBIDDEN', { reason: 'platform_requires_two_factor' });
    const eligible = user.isPlatformAdmin || (await this.db.run({ kind: 'user', userId }, (tx) => tx.membership.count({ where: { userId, status: 'active', role: { OR: [{ key: { in: [...TWO_FACTOR_ROLES] } }, { baseRoleKey: { in: [...TWO_FACTOR_ROLES] } }] } } }))) > 0;
    if (!eligible) throw new AppError('FORBIDDEN', { reason: 'role_not_eligible' });
    if (!user.mobile) throw new AppError('FORBIDDEN', { reason: 'two_factor_needs_mobile' });
    await this.checkSecondFactor(user.id, user.mobile, code);
    await this.db.client.user.update({ where: { id: userId }, data: { twoFactorEnabled: enabled } });
    await this.auditPlatform({ action: enabled ? 'auth.2fa.enabled' : 'auth.2fa.disabled', entityType: 'user', entityId: userId, actorUserId: userId });
    return { enabled };
  }

  /** FR-AUTH-02 OTP send. Always succeeds for unknown numbers (no account enumeration). */
  async requestOtp(mobileInput: string, purpose: 'login' | 'reset'): Promise<void> {
    const mobile = this.normalizeMobile(mobileInput);
    const user = await this.db.client.user.findUnique({ where: { mobile } });
    if (!user || user.status === 'disabled') return;
    const code = await this.db.run({ kind: 'user', userId: user.id }, (tx) => this.otp.issue(tx, mobile, purpose));
    const lang = user.preferredLanguage;
    await this.providers.sms.send({ to: mobile, templateKey: 'otp', text: t(lang, 'messages.otp', { code }) });
    if (this.providers.mockOutbox) this.devOtps.set(mobile, code);
  }

  /** FR-ONB-01: verify the admin mobile before a school signs up. Refuses numbers that already have an account. */
  async requestSignupOtp(mobileInput: string): Promise<void> {
    const mobile = this.normalizeMobile(mobileInput);
    if (await this.db.client.user.findUnique({ where: { mobile } })) throw new AppError('CONFLICT', { reason: 'account_exists' });
    const code = await this.db.run({ kind: 'platform' }, (tx) => this.otp.issue(tx, mobile, 'signup'));
    await this.providers.sms.send({ to: mobile, templateKey: 'otp', text: t('en', 'messages.otp', { code }) });
    if (this.providers.mockOutbox) this.devOtps.set(mobile, code);
  }

  async verifySignupOtp(mobileInput: string, code: string): Promise<string> {
    const mobile = this.normalizeMobile(mobileInput);
    const result = await this.db.run({ kind: 'platform' }, (tx) => this.otp.verify(tx, mobile, 'signup', code));
    this.throwOtpResult(result);
    return mobile;
  }

  /** Dev/test only: last OTP per mobile when the mock SMS adapter is active. */
  readonly devOtps = new Map<string, string>();

  async verifyOtp(mobileInput: string, code: string, client: ClientInfo): Promise<IssuedSession> {
    const mobile = this.normalizeMobile(mobileInput);
    const user = await this.db.client.user.findUnique({ where: { mobile } });
    if (!user || user.status === 'disabled') throw new AppError('OTP_INVALID');
    // FR-AUTH-06: with two-factor on, an OTP alone is one factor; the password is required too.
    if (user.isPlatformAdmin || user.twoFactorEnabled) throw new AppError('FORBIDDEN', { reason: 'password_and_code_required' });
    const result = await this.db.run({ kind: 'user', userId: user.id }, (tx) => this.otp.verify(tx, mobile, 'login', code));
    this.throwOtpResult(result);
    if (user.status === 'invited') {
      // Parents are created from student records and activated on first OTP login (FR-AUTH-07).
      await this.db.client.user.update({ where: { id: user.id }, data: { status: 'active' } });
    }
    return this.startSession(user.id, client, 'otp');
  }

  /** FR-AUTH-05: reset by OTP; invalidates all sessions. */
  async resetPassword(mobileInput: string, code: string, newPassword: string): Promise<void> {
    const problem = passwordProblem(newPassword);
    if (problem) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'newPassword', message: problem }] });
    const mobile = this.normalizeMobile(mobileInput);
    const user = await this.db.client.user.findUnique({ where: { mobile } });
    if (!user) throw new AppError('OTP_INVALID');
    const result = await this.db.run({ kind: 'user', userId: user.id }, (tx) => this.otp.verify(tx, mobile, 'reset', code));
    this.throwOtpResult(result);
    const passwordHash = await hashPassword(newPassword);
    await this.db.client.$transaction([
      this.db.client.user.update({ where: { id: user.id }, data: { passwordHash } }),
      this.db.client.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    await this.auditPlatform({ action: 'auth.password_reset', entityType: 'user', entityId: user.id, actorUserId: user.id });
  }

  /**
   * FR-AUTH-04 rotation. A token that was already used means it was stolen or replayed:
   * revoke the whole family.
   */
  async refresh(token: string, client: ClientInfo): Promise<IssuedSession> {
    const hash = TokenService.hash(token);
    const existing = await this.db.client.refreshToken.findUnique({ where: { tokenHash: hash } });
    if (!existing) throw new AppError('UNAUTHENTICATED');
    if (existing.usedAt || existing.revokedAt) {
      await this.db.client.refreshToken.updateMany({
        where: { familyId: existing.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.auditPlatform({ action: 'auth.refresh_reuse_detected', entityType: 'user', entityId: existing.userId, actorUserId: existing.userId });
      throw new AppError('TOKEN_REUSED');
    }
    if (existing.expiresAt < new Date()) throw new AppError('TOKEN_EXPIRED');
    const claimed = await this.db.client.refreshToken.updateMany({
      where: { id: existing.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (claimed.count !== 1) throw new AppError('TOKEN_REUSED');
    return this.issue(existing.userId, existing.familyId, client);
  }

  async logout(token: string | undefined): Promise<void> {
    if (!token) return;
    const existing = await this.db.client.refreshToken.findUnique({ where: { tokenHash: TokenService.hash(token) } });
    if (existing) {
      await this.db.client.refreshToken.updateMany({ where: { familyId: existing.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
    }
  }

  /** "Log out of all devices" (FR-AUTH-04). */
  async logoutAll(userId: string): Promise<void> {
    await this.db.client.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    await this.auditPlatform({ action: 'auth.logout_all', entityType: 'user', entityId: userId, actorUserId: userId });
  }

  async me(user: AuthUser, tx: Tx): Promise<Omit<AuthResponse, 'accessToken' | 'expiresIn'>> {
    const u = await tx.user.findUniqueOrThrow({ where: { id: user.userId } });
    return {
      user: { id: u.id, name: u.name, preferredLanguage: u.preferredLanguage, isPlatformAdmin: u.isPlatformAdmin },
      memberships: await this.membershipSummaries(tx, u.id),
    };
  }

  /**
   * FR-PLT-01 impersonation: a short-lived access token for the target user carrying the platform
   * admin's id (no refresh token, so it ends with the token). Every audit row records both.
   */
  async impersonationResponse(targetUserId: string, impersonatorId: string): Promise<AuthResponse> {
    const [target, admin] = await Promise.all([this.db.client.user.findUniqueOrThrow({ where: { id: targetUserId } }), this.db.client.user.findUniqueOrThrow({ where: { id: impersonatorId } })]);
    if (target.isPlatformAdmin || target.status === 'disabled') throw new AppError('FORBIDDEN', { reason: 'not_impersonable' });
    const memberships = await this.db.run({ kind: 'user', userId: target.id }, (tx) => this.membershipSummaries(tx, target.id));
    const accessToken = await this.tokens.signAccess({ userId: target.id, familyId: `imp-${randomUUID()}`, isPlatformAdmin: false, impersonatorId });
    return {
      accessToken, expiresIn: ACCESS_TOKEN_TTL_SEC,
      user: { id: target.id, name: target.name, preferredLanguage: target.preferredLanguage, isPlatformAdmin: false, impersonatedBy: admin.name },
      memberships,
    };
  }

  async setLanguage(userId: string, language: Language): Promise<void> {
    await this.db.client.user.update({ where: { id: userId }, data: { preferredLanguage: language } });
  }

  async touchMembership(tx: Tx, membershipId: string): Promise<void> {
    await tx.membership.update({ where: { id: membershipId }, data: { lastUsedAt: new Date() } });
  }

  /** Session after a successful invitation acceptance (FR-AUTH-07). */
  sessionFor(userId: string, client: ClientInfo, method: string): Promise<IssuedSession> {
    return this.startSession(userId, client, method);
  }

  // ───────────────────────── internals ─────────────────────────

  private async startSession(userId: string, client: ClientInfo, method: string): Promise<IssuedSession> {
    await this.db.client.user.update({ where: { id: userId }, data: { lastLoginAt: new Date() } });
    await this.auditPlatform({ action: `auth.login.${method}`, entityType: 'user', entityId: userId, actorUserId: userId });
    return this.issue(userId, randomUUID(), client);
  }

  private async issue(userId: string, familyId: string, client: ClientInfo): Promise<IssuedSession> {
    const user = await this.db.client.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.status === 'disabled') throw new AppError('UNAUTHENTICATED');
    const memberships = await this.db.run({ kind: 'user', userId }, (tx) => this.membershipSummaries(tx, userId));
    const parentOnly = memberships.length > 0 && memberships.every((m) => PARENT_ONLY_ROLES.has(m.role));
    const ttlDays = parentOnly ? 90 : 30;
    const { token, hash } = this.tokens.newRefreshToken();
    const refreshExpiresAt = new Date(Date.now() + ttlDays * DAY_MS);
    await this.db.client.refreshToken.create({
      data: {
        userId,
        familyId,
        tokenHash: hash,
        expiresAt: refreshExpiresAt,
        ip: client.ip ?? null,
        userAgent: client.userAgent?.slice(0, 300) ?? null,
      },
    });
    const accessToken = await this.tokens.signAccess({ userId, familyId, isPlatformAdmin: user.isPlatformAdmin });
    return {
      refreshToken: token,
      refreshExpiresAt,
      response: {
        accessToken,
        expiresIn: ACCESS_TOKEN_TTL_SEC,
        user: { id: user.id, name: user.name, preferredLanguage: user.preferredLanguage, isPlatformAdmin: user.isPlatformAdmin, twoFactorEnabled: user.twoFactorEnabled || user.isPlatformAdmin },
        memberships,
      },
    };
  }

  private async membershipSummaries(tx: Tx, userId: string): Promise<MembershipSummary[]> {
    const rows = await tx.membership.findMany({
      where: { userId, status: 'active' },
      include: { organization: true, role: true },
      orderBy: [{ lastUsedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'asc' }],
    });
    const branchIds = rows.map((r) => r.branchId).filter((b): b is string => !!b);
    const branches = branchIds.length ? await tx.branch.findMany({ where: { id: { in: branchIds } } }) : [];
    const branchName = new Map(branches.map((b) => [b.id, b.name]));
    return rows
      .filter((r) => !r.organization.archivedAt)
      .map((r) => ({
        id: r.id,
        organizationId: r.organizationId,
        organizationName: r.organization.name,
        branchId: r.branchId,
        branchName: r.branchId ? (branchName.get(r.branchId) ?? null) : null,
        role: r.role.baseRoleKey ?? r.role.key,
        roleName: r.role.name,
      }));
  }

  private throwOtpResult(result: 'ok' | 'invalid' | 'expired' | 'exceeded'): void {
    if (result === 'invalid') throw new AppError('OTP_INVALID');
    if (result === 'expired') throw new AppError('OTP_EXPIRED');
    if (result === 'exceeded') throw new AppError('OTP_ATTEMPTS_EXCEEDED');
  }

  private normalizeMobile(input: string): string {
    const parsed = zMobile.safeParse(input);
    if (!parsed.success) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'mobile', message: 'errors.invalidMobile' }] });
    return parsed.data;
  }

  private auditPlatform(entry: Parameters<AuditService['record']>[0]): Promise<void> {
    return this.db.run({ kind: 'platform' }, (tx) => this.audit.record(entry, tx));
  }

  /** For IamService cache invalidation on membership changes. */
  invalidatePrincipal(membershipId: string): void {
    this.iam.invalidate(membershipId);
  }
}

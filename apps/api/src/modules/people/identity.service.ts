import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Tx } from '@smartschool/db';
import type { Providers } from '@smartschool/providers';
import { ENV, type Env } from '../../config/env';
import { AppError } from '../../common/errors/app-error';
import { PROVIDERS } from '../providers/providers.module';
import type { Language } from '@smartschool/contracts';

const INVITE_TTL_MS = 7 * 24 * 60 * 60_000; // FR-AUTH-07

/** One person, one account (FR-AUTH-01): users are found by mobile before being created. */
@Injectable()
export class IdentityService {
  constructor(@Inject(ENV) private readonly env: Env, @Inject(PROVIDERS) private readonly providers: Providers) {}

  async ensureUser(tx: Tx, input: { mobile: string; name: string; email?: string | null; preferredLanguage?: Language }) {
    const existing = await tx.user.findUnique({ where: { mobile: input.mobile } });
    if (existing) return existing;
    const email = input.email?.toLowerCase() ?? null;
    const emailTaken = email ? await tx.user.findUnique({ where: { email } }) : null;
    return tx.user.create({
      data: { mobile: input.mobile, name: input.name, email: emailTaken ? null : email, status: 'invited', preferredLanguage: input.preferredLanguage ?? 'en' },
    });
  }

  async roleId(tx: Tx, organizationId: string, roleKeyOrId: string): Promise<{ id: string; key: string; base: string }> {
    const role = /^[0-9a-f-]{36}$/i.test(roleKeyOrId)
      ? await tx.role.findFirst({ where: { id: roleKeyOrId, organizationId } })
      : await tx.role.findFirst({ where: { key: roleKeyOrId, organizationId: null } });
    if (!role || role.key === 'platform_admin') throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'role', message: 'unknown role' }] });
    return { id: role.id, key: role.key, base: role.baseRoleKey ?? role.key };
  }

  async ensureMembership(tx: Tx, args: { userId: string; organizationId: string; branchId: string | null; roleId: string }) {
    const existing = await tx.membership.findFirst({ where: { userId: args.userId, organizationId: args.organizationId, branchId: args.branchId, roleId: args.roleId } });
    if (existing) {
      return existing.status === 'active' ? existing : tx.membership.update({ where: { id: existing.id }, data: { status: 'active' } });
    }
    return tx.membership.create({ data: { ...args } });
  }

  /** Staff invitation link by WhatsApp with SMS fallback (FR-AUTH-07). Returns the raw token. */
  async invite(tx: Tx, args: { organizationId: string; branchId: string | null; userId: string; membershipId: string; roleId: string; mobile: string; name: string; invitedBy: string; schoolName: string; language: Language }) {
    await tx.invitation.updateMany({ where: { userId: args.userId, organizationId: args.organizationId, status: 'pending' }, data: { status: 'revoked' } });
    const token = randomBytes(24).toString('base64url');
    await tx.invitation.create({
      data: {
        organizationId: args.organizationId,
        branchId: args.branchId,
        mobile: args.mobile,
        name: args.name,
        roleId: args.roleId,
        userId: args.userId,
        membershipId: args.membershipId,
        tokenHash: IdentityService.hash(token),
        invitedBy: args.invitedBy,
        expiresAt: new Date(Date.now() + INVITE_TTL_MS),
      },
    });
    const link = `${this.env.WEB_ORIGIN}/invite/${token}`;
    await this.providers.whatsapp.sendTemplate({
      to: args.mobile,
      templateKey: 'staff_invite',
      language: args.language,
      category: 'utility',
      params: { name: args.name, school: args.schoolName, link },
    });
    this.devInvites.set(args.mobile, token);
    return token;
  }

  /** Dev/test only: last invite token per mobile (mock messaging). */
  readonly devInvites = new Map<string, string>();

  static hash(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }
}

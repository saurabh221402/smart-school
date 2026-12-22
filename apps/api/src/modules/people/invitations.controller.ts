import { Controller, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { type AuthResponse, zAcceptInvite } from '@smartschool/contracts';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { Public } from '../../common/auth/access.decorators';
import { Db } from '../../common/db/db.service';
import { AppError } from '../../common/errors/app-error';
import { ZBody } from '../../common/validation/zod';
import { writeSession } from '../auth/auth.controller';
import { AuthService } from '../auth/auth.service';
import { hashPassword, passwordProblem } from '../auth/password';
import { ENV, type Env } from '../../config/env';
import { IdentityService } from './identity.service';

const THROTTLE = { default: { limit: process.env.NODE_ENV === 'test' ? 1000 : 20, ttl: 60_000 } };

/** FR-AUTH-07: staff accept an invitation link (valid 7 days) and set a password. */
@ApiTags('invitations')
@Controller('invitations')
export class InvitationsController {
  constructor(private readonly db: Db, private readonly auth: AuthService, private readonly audit: AuditService, @Inject(ENV) private readonly env: Env) {}

  private find(token: string) {
    // Token-gated lookup across tenants: platform context, read of one row by token hash.
    return this.db.run({ kind: 'platform' }, async (tx) => {
      const inv = await tx.invitation.findUnique({ where: { tokenHash: IdentityService.hash(token) } });
      if (!inv) return null;
      const org = await tx.organization.findUnique({ where: { id: inv.organizationId }, select: { name: true } });
      const role = await tx.role.findUnique({ where: { id: inv.roleId }, select: { key: true, baseRoleKey: true } });
      return { inv, orgName: org?.name ?? '', role: role?.baseRoleKey ?? role?.key ?? '' };
    });
  }

  @Get(':token')
  @Public()
  @Throttle(THROTTLE)
  async info(@Param('token') token: string) {
    const found = await this.find(token);
    if (!found) throw new AppError('NOT_FOUND');
    const { inv } = found;
    const usable = inv.status === 'pending' && inv.expiresAt > new Date();
    return { name: inv.name, organizationName: found.orgName, role: found.role, status: usable ? 'pending' : inv.status === 'accepted' ? 'accepted' : 'expired' };
  }

  @Post(':token/accept')
  @Public()
  @HttpCode(200)
  @Throttle(THROTTLE)
  async accept(@Param('token') token: string, @ZBody(zAcceptInvite) body: z.infer<typeof zAcceptInvite>, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AuthResponse> {
    const problem = passwordProblem(body.password);
    if (problem) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'password', message: problem }] });
    const found = await this.find(token);
    if (!found?.inv.userId || found.inv.status !== 'pending' || found.inv.expiresAt < new Date()) throw new AppError('NOT_FOUND');
    const { inv } = found;
    const passwordHash = await hashPassword(body.password);
    await this.db.run({ kind: 'platform' }, async (tx) => {
      await tx.user.update({ where: { id: inv.userId! }, data: { passwordHash, status: 'active' } });
      await tx.invitation.update({ where: { id: inv.id }, data: { status: 'accepted', acceptedAt: new Date() } });
      await this.audit.record({ action: 'invitation.accept', entityType: 'user', entityId: inv.userId, organizationId: inv.organizationId, branchId: inv.branchId, actorUserId: inv.userId }, tx);
    });
    const session = await this.auth.sessionFor(inv.userId!, { ip: req.ip, userAgent: req.header('user-agent') }, 'invitation');
    return writeSession(res, session, this.env.NODE_ENV === 'production');
  }
}

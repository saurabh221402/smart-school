import { Injectable } from '@nestjs/common';
import { resolveSetting, TRIAL_DAYS, todayIn, type zSignup } from '@smartschool/contracts';
import { settingLayers } from '@smartschool/db';
import type { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { Db } from '../../common/db/db.service';
import { AppError } from '../../common/errors/app-error';
import { AuthService } from '../auth/auth.service';
import { hashPassword, passwordProblem } from '../auth/password';

const NIL = '00000000-0000-0000-0000-000000000000';

/**
 * FR-ONB-01 self-serve signup: verified admin mobile → organization on a 30-day Growth trial,
 * first branch, owner account and trial credits; the owner lands in the setup wizard.
 */
@Injectable()
export class SignupService {
  constructor(private readonly db: Db, private readonly auth: AuthService, private readonly audit: AuditService) {}

  requestOtp(mobile: string) {
    return this.auth.requestSignupOtp(mobile);
  }

  async signup(input: z.infer<typeof zSignup>) {
    if (input.website) throw new AppError('VALIDATION_FAILED'); // honeypot
    const problem = passwordProblem(input.password);
    if (problem) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'password', message: problem }] });
    const mobile = await this.auth.verifySignupOtp(input.mobile, input.code);
    const passwordHash = await hashPassword(input.password);
    const userId = await this.db.run({ kind: 'platform' }, async (tx) => {
      if (await tx.user.findUnique({ where: { mobile } })) throw new AppError('CONFLICT', { reason: 'account_exists' });
      const today = todayIn();
      const trialEndsOn = new Date(today.getTime() + TRIAL_DAYS * 86_400_000);
      const user = await tx.user.create({ data: { name: input.adminName, mobile, passwordHash, status: 'active' } });
      const org = await tx.organization.create({ data: { name: input.schoolName, state: input.state, planKey: 'growth', planStatus: 'trial', trialEndsOn } });
      const branch = await tx.branch.create({ data: { organizationId: org.id, code: 'MAIN', name: input.schoolName, board: input.board, address: { city: input.city, state: input.state } } });
      const role = await tx.role.findFirstOrThrow({ where: { key: 'owner', organizationId: null } });
      await tx.membership.create({ data: { userId: user.id, organizationId: org.id, branchId: null, roleId: role.id } });
      // FR-BIL-09: a partner/referral code attributes the school; its discount applies at the first payment.
      if (input.referralCode) {
        const code = await tx.coupon.findUnique({ where: { code: input.referralCode } });
        if (!code?.active || !code.partnerId) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'referralCode', message: 'invalid_coupon' }] });
        await tx.partnerReferral.create({ data: { partnerId: code.partnerId, orgId: org.id, code: code.code } });
      }
      const credits = resolveSetting('platform.billing.trialCredits', await settingLayers(tx, NIL, null)) as number;
      if (credits > 0) await tx.creditLedger.create({ data: { organizationId: org.id, branchId: branch.id, delta: credits, reason: 'allowance', ref: 'trial' } });
      await this.audit.record({ action: 'onboarding.signup', entityType: 'organization', entityId: org.id, organizationId: org.id, actorUserId: user.id, after: { plan: 'growth', trialEndsOn: trialEndsOn.toISOString().slice(0, 10), students: input.students, city: input.city } }, tx);
      return user.id;
    });
    return userId;
  }
}

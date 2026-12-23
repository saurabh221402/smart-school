import { Controller, Get, Headers, HttpCode, Param, Post, Put, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { type AuthResponse, zAddonEdit, zBillingProfile, zCheckout, zCouponEdit, zPartner, zPartnerPayout, zPlanEdit, zSignup } from '@smartschool/contracts';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { ENV, type Env } from '../../config/env';
import { Public, PlatformOnly, RequirePermission } from '../../common/auth/access.decorators';
import { CurrentPrincipal } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { AppError } from '../../common/errors/app-error';
import { Id } from '../../common/validation/uuid.pipe';
import { ApiZodBody, ZBody } from '../../common/validation/zod';
import { writeSession } from '../auth/auth.controller';
import { AuthService } from '../auth/auth.service';
import { Inject } from '@nestjs/common';
import { BillingService } from './billing.service';
import { SignupService } from './signup.service';

const SIGNUP_THROTTLE = { default: { limit: process.env.NODE_ENV === 'test' ? 1000 : 5, ttl: 60_000 } };
const key = (k?: string) => {
  if (!k || !/^[\w-]{8,100}$/.test(k)) throw new AppError('IDEMPOTENCY_KEY_REQUIRED');
  return k;
};

@ApiTags('billing')
@Controller('billing')
export class BillingController {
  constructor(private readonly svc: BillingService) {}

  @Get() @RequirePermission('billing.manage')
  overview(@CurrentPrincipal() p: Principal) { return this.svc.overview(p); }

  @Put('profile') @RequirePermission('billing.manage') @ApiZodBody(zBillingProfile)
  profile(@CurrentPrincipal() p: Principal, @ZBody(zBillingProfile) b: z.infer<typeof zBillingProfile>) { return this.svc.updateProfile(p, b); }

  @Post('quote') @RequirePermission('billing.manage') @HttpCode(200) @ApiZodBody(zCheckout)
  quote(@CurrentPrincipal() p: Principal, @ZBody(zCheckout) b: z.infer<typeof zCheckout>) { return this.svc.quote(p, b); }

  @Post('checkout') @RequirePermission('billing.manage') @ApiZodBody(zCheckout)
  checkout(@CurrentPrincipal() p: Principal, @ZBody(zCheckout) b: z.infer<typeof zCheckout>, @Headers('idempotency-key') k?: string) { return this.svc.checkout(p, b, key(k)); }

  @Post('invoices/:id/pay') @RequirePermission('billing.manage')
  pay(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @Headers('idempotency-key') k?: string) { return this.svc.payInvoice(p, id, key(k)); }

  @Get('invoices/:id') @RequirePermission('billing.manage')
  status(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.invoiceStatus(p, id); }

  @Get('invoices/:id/url') @RequirePermission('billing.manage')
  url(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.invoiceUrl(p, id); }
}

@ApiTags('signup')
@Controller('public/signup')
export class SignupController {
  constructor(private readonly svc: SignupService, private readonly auth: AuthService, @Inject(ENV) private readonly env: Env) {}

  @Post('otp') @Public() @HttpCode(202) @Throttle(SIGNUP_THROTTLE) @ApiZodBody(z.object({ mobile: z.string().trim().min(10).max(16) }))
  async otp(@ZBody(z.object({ mobile: z.string().trim().min(10).max(16) })) b: { mobile: string }) {
    await this.svc.requestOtp(b.mobile);
    return { sent: true };
  }

  @Post() @Public() @HttpCode(201) @Throttle(SIGNUP_THROTTLE) @ApiZodBody(zSignup)
  async signup(@ZBody(zSignup) b: z.infer<typeof zSignup>, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AuthResponse> {
    const userId = await this.svc.signup(b);
    const session = await this.auth.sessionFor(userId, { ip: req.ip, userAgent: req.header('user-agent') }, 'signup');
    return writeSession(res, session, this.env.NODE_ENV === 'production');
  }
}

@ApiTags('platform')
@Controller('platform/billing')
export class PlatformBillingController {
  constructor(private readonly svc: BillingService) {}

  @Get('catalogue') @PlatformOnly('platform.billing.manage')
  catalogue() { return this.svc.catalogue(); }

  @Put('plans/:key') @PlatformOnly('platform.billing.manage') @ApiZodBody(zPlanEdit)
  plan(@Param('key') k: string, @ZBody(zPlanEdit) b: z.infer<typeof zPlanEdit>) { return this.svc.savePlan(k, b); }

  @Put('addons') @PlatformOnly('platform.billing.manage') @ApiZodBody(zAddonEdit)
  addon(@ZBody(zAddonEdit) b: z.infer<typeof zAddonEdit>) { return this.svc.saveAddon(b); }

  @Put('coupons') @PlatformOnly('platform.billing.manage') @ApiZodBody(zCouponEdit)
  coupon(@ZBody(zCouponEdit) b: z.infer<typeof zCouponEdit>) { return this.svc.saveCoupon(b); }

  @Get('partners') @PlatformOnly('platform.billing.manage')
  partners() { return this.svc.partners(); }

  @Post('partners') @PlatformOnly('platform.billing.manage') @ApiZodBody(zPartner)
  createPartner(@ZBody(zPartner) b: z.infer<typeof zPartner>) { return this.svc.savePartner(null, b); }

  @Put('partners/:id') @PlatformOnly('platform.billing.manage') @ApiZodBody(zPartner)
  updatePartner(@Param('id', Id) id: string, @ZBody(zPartner) b: z.infer<typeof zPartner>) { return this.svc.savePartner(id, b); }

  @Get('partners/:id/statement') @PlatformOnly('platform.billing.manage')
  statement(@Param('id', Id) id: string) { return this.svc.partnerStatement(id); }

  @Post('partners/:id/payout') @PlatformOnly('platform.billing.manage') @HttpCode(200) @ApiZodBody(zPartnerPayout)
  payout(@Param('id', Id) id: string, @ZBody(zPartnerPayout) b: z.infer<typeof zPartnerPayout>) { return this.svc.payPartner(id, b.reference); }

  @Get('revenue') @PlatformOnly('platform.billing.manage')
  revenue() { return this.svc.revenue(); }
}

import { Controller, Get, Headers, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { zApplication, zApplicationApprove, zApplicationReject, zEnquiryNote, zEnquiryUpdate } from '@smartschool/contracts';
import type { z } from 'zod';
import { Public, RequirePermission } from '../../common/auth/access.decorators';
import { CurrentPrincipal } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Id } from '../../common/validation/uuid.pipe';
import { ApiZodBody, ZBody } from '../../common/validation/zod';
import { AdmissionsService } from './admissions.service';

type B<T extends z.ZodType> = z.infer<T>;
const PUBLIC_THROTTLE = { default: { limit: process.env.NODE_ENV === 'test' ? 1000 : 5, ttl: 60_000 } };

@ApiTags('admissions')
@Controller()
export class AdmissionsController {
  constructor(private readonly svc: AdmissionsService) {}

  // ───────── public (FR-ADM-03) ─────────

  @Get('public/sites/:slug/application-form') @Public()
  form(@Param('slug') slug: string) { return this.svc.publicForm(slug.toLowerCase().slice(0, 60)); }

  @Post('public/sites/:slug/applications') @Public() @Throttle(PUBLIC_THROTTLE) @ApiZodBody(zApplication)
  submit(@Param('slug') slug: string, @ZBody(zApplication) b: B<typeof zApplication>, @Headers('idempotency-key') key?: string) { return this.svc.submit(slug.toLowerCase().slice(0, 60), b, key); }

  @Get('public/applications/:token') @Public()
  status(@Param('token') token: string) { return this.svc.publicStatus(token); }

  // ───────── pipeline (FR-ADM-02) ─────────

  @Get('admissions/pipeline') @RequirePermission('admissions_crm.manage')
  pipeline(@CurrentPrincipal() p: Principal) { return this.svc.pipeline(p); }

  @Get('admissions/enquiries/:id') @RequirePermission('admissions_crm.manage')
  enquiry(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.enquiry(p, id); }

  @Patch('admissions/enquiries/:id') @RequirePermission('admissions_crm.manage') @ApiZodBody(zEnquiryUpdate)
  update(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zEnquiryUpdate) b: B<typeof zEnquiryUpdate>) { return this.svc.update(p, id, b); }

  @Post('admissions/enquiries/:id/notes') @RequirePermission('admissions_crm.manage') @ApiZodBody(zEnquiryNote)
  note(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zEnquiryNote) b: B<typeof zEnquiryNote>) { return this.svc.addNote(p, id, b); }

  @Get('admissions/report') @RequirePermission('admissions_crm.manage')
  report(@CurrentPrincipal() p: Principal, @Query('from') from?: string, @Query('to') to?: string) { return this.svc.report(p, from, to); }

  // ───────── applications ─────────

  @Get('admissions/applications') @RequirePermission('admissions_crm.manage')
  applications(@CurrentPrincipal() p: Principal, @Query('status') status?: string) { return this.svc.applications(p, status); }

  @Get('admissions/applications/:id') @RequirePermission('admissions_crm.manage')
  application(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.application(p, id); }

  @Post('admissions/applications/:id/approve') @RequirePermission('admissions_crm.manage') @HttpCode(200) @ApiZodBody(zApplicationApprove)
  approve(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zApplicationApprove) b: B<typeof zApplicationApprove>) { return this.svc.approve(p, id, b.sectionId, b.comment); }

  @Post('admissions/applications/:id/reject') @RequirePermission('admissions_crm.manage') @HttpCode(200) @ApiZodBody(zApplicationReject)
  reject(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zApplicationReject) b: B<typeof zApplicationReject>) { return this.svc.reject(p, id, b.comment); }
}

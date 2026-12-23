import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Put, Query, Req, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IDEMPOTENCY_HEADER, resolveSetting, todayIn, zChequeUpdate, zCollect, zConcessionRequest, zDayClose, zDecision, zFeeHead, zFineRule, zOnlinePay, zStructureCreate, zStructureUpdate, zAssign, computeFine } from '@smartschool/contracts';
import { queueFeeReminders, settingLayers } from '@smartschool/db';
import type { Request } from 'express';
import { z } from 'zod';
import { RequirePermission } from '../../common/auth/access.decorators';
import { CurrentPrincipal, requireBranch } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { TxTimeout } from '../../common/db/tenant-transaction.interceptor';
import { AppError } from '../../common/errors/app-error';
import { Id } from '../../common/validation/uuid.pipe';
import { ApiZodBody, ZBody, ZQuery } from '../../common/validation/zod';
import { ENV, type Env } from '../../config/env';
import { ConcessionsService } from './concessions.service';
import { FeesCollectionService } from './fees-collection.service';
import { FeesReportsService } from './fees-reports.service';
import { FeesSetupService } from './fees-setup.service';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const zRange = z.object({ from: z.iso.date(), to: z.iso.date() });

function idempotencyKey(req: Request): string {
  const key = req.header(IDEMPOTENCY_HEADER);
  if (!key || key.length < 8 || key.length > 100) throw new AppError('IDEMPOTENCY_KEY_REQUIRED');
  return key;
}

@ApiTags('fees')
@Controller('fees')
export class FeesController {
  constructor(
    private readonly setup: FeesSetupService,
    private readonly collection: FeesCollectionService,
    private readonly concessions: ConcessionsService,
    private readonly reports: FeesReportsService,
    private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // ───── setup ─────
  @Get('heads') @RequirePermission('fees.view')
  heads(@CurrentPrincipal() p: Principal) { return this.setup.heads(p); }

  @Post('heads/defaults') @RequirePermission('fees.configure')
  defaults(@CurrentPrincipal() p: Principal) { return this.setup.ensureDefaultHeads(p); }

  @Post('heads') @RequirePermission('fees.configure') @ApiZodBody(zFeeHead)
  createHead(@CurrentPrincipal() p: Principal, @ZBody(zFeeHead) b: z.infer<typeof zFeeHead>) { return this.setup.createHead(p, b); }

  @Get('structures') @RequirePermission('fees.view')
  structures(@CurrentPrincipal() p: Principal) { return this.setup.structures(p); }

  @Post('structures') @RequirePermission('fees.configure') @ApiZodBody(zStructureCreate)
  createStructures(@CurrentPrincipal() p: Principal, @ZBody(zStructureCreate) b: z.infer<typeof zStructureCreate>) { return this.setup.createStructures(p, b); }

  @Put('structures/:id') @RequirePermission('fees.configure') @TxTimeout(120_000) @ApiZodBody(zStructureUpdate)
  updateStructure(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zStructureUpdate) b: z.infer<typeof zStructureUpdate>) { return this.setup.updateStructure(p, id, b); }

  @Post('structures/:id/assign') @RequirePermission('fees.configure') @HttpCode(200) @TxTimeout(180_000) @ApiZodBody(zAssign)
  assign(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zAssign) b: z.infer<typeof zAssign>) { return this.setup.assign(p, id, b.studentIds); }

  @Get('fine-rule') @RequirePermission('fees.view')
  fineRule(@CurrentPrincipal() p: Principal) { return this.setup.fineRule(p); }

  @Put('fine-rule') @RequirePermission('fees.configure') @ApiZodBody(zFineRule)
  setFineRule(@CurrentPrincipal() p: Principal, @ZBody(zFineRule) b: z.infer<typeof zFineRule>) { return this.setup.setFineRule(p, b); }

  /** FR-FEE-00 simulator: what fine would this rule charge? */
  @Post('fine-rule/simulate') @RequirePermission('fees.view') @HttpCode(200)
  simulate(@ZBody(zFineRule.extend({ dueOn: z.iso.date(), asOf: z.iso.date() })) b: z.infer<typeof zFineRule> & { dueOn: string; asOf: string }) {
    return { fine: computeFine({ type: b.type, amount: b.amount, graceDays: b.graceDays, cap: b.cap ?? null, slabs: b.slabs }, b.dueOn, b.asOf) };
  }

  // ───── students and collection ─────
  @Get('students/:studentId') @RequirePermission('fees.view')
  studentFees(@CurrentPrincipal() p: Principal, @Param('studentId', Id) id: string) { return this.collection.studentFees(p, id); }

  @Post('collect') @RequirePermission('fees.collect') @ApiZodBody(zCollect)
  collect(@CurrentPrincipal() p: Principal, @ZBody(zCollect) b: z.infer<typeof zCollect>, @Req() req: Request) { return this.collection.collect(p, b, idempotencyKey(req)); }

  @Post('pay') @RequirePermission('fees.pay_online') @ApiZodBody(zOnlinePay)
  pay(@CurrentPrincipal() p: Principal, @ZBody(zOnlinePay) b: z.infer<typeof zOnlinePay>, @Req() req: Request) { return this.collection.startOnline(p, b.studentId, b.invoiceIds, idempotencyKey(req)); }

  @Get('payments') @RequirePermission('fees.collect')
  payments(@CurrentPrincipal() p: Principal, @Query('date') date?: string, @Query('mode') mode?: string, @Query('chequeStatus') chequeStatus?: string) {
    return this.collection.listPayments(p, { date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined, mode, chequeStatus });
  }

  @Get('payments/:id/status') @RequirePermission('fees.view')
  status(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.collection.paymentStatus(p, id); }

  @Put('payments/:id/cheque') @RequirePermission('fees.collect') @ApiZodBody(zChequeUpdate)
  cheque(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zChequeUpdate) b: z.infer<typeof zChequeUpdate>) { return this.collection.updateCheque(p, id, b.status, b.note); }

  @Get('receipts/:id') @RequirePermission('fees.view')
  receipt(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.collection.receipt(p, id); }

  @Post('receipts/:id/cancel') @RequirePermission('fees.collect') @HttpCode(200)
  cancelReceipt(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(z.object({ reason: z.string().trim().min(3).max(300) })) b: { reason: string }) { return this.collection.cancelReceipt(p, id, b.reason); }

  @Post('invoices/:id/waive-fine') @RequirePermission('fees.collect') @HttpCode(200)
  waive(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(z.object({ reason: z.string().trim().min(3).max(300) })) b: { reason: string }) { return this.collection.waiveFine(p, id, b.reason); }

  @Get('day-close') @RequirePermission('fees.collect')
  dayTotals(@CurrentPrincipal() p: Principal, @Query('date') date?: string) { return this.collection.dayTotals(p, date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined); }

  @Post('day-close') @RequirePermission('fees.collect') @ApiZodBody(zDayClose)
  closeDay(@CurrentPrincipal() p: Principal, @ZBody(zDayClose) b: z.infer<typeof zDayClose>) { return this.collection.closeDay(p, b); }

  /** FR-FEE-09 manual bulk reminder from the dashboard. */
  @Post('reminders') @RequirePermission('fees.collect') @HttpCode(200) @TxTimeout(60_000)
  async remind(@CurrentPrincipal() p: Principal, @Body() body: { scope?: string }) {
    const scope = body?.scope === 'due_this_week' ? 'due_this_week' : 'overdue';
    const branchId = requireBranch(p);
    const layers = await settingLayers(this.db.tx, p.organizationId, branchId);
    const queued = await queueFeeReminders(this.db.tx, {
      organizationId: p.organizationId, branchId, today: todayIn(), daysBefore: resolveSetting('fees.reminder.daysBefore', layers), repeatEveryDays: resolveSetting('fees.reminder.repeatEveryDays', layers),
      webOrigin: this.env.WEB_ORIGIN, quietHours: resolveSetting('communication.quietHours', layers), manual: scope,
    });
    return { queued };
  }

  // ───── concessions ─────
  @Post('concessions') @RequirePermission('fees.concession.request') @ApiZodBody(zConcessionRequest)
  requestConcession(@CurrentPrincipal() p: Principal, @ZBody(zConcessionRequest) b: z.infer<typeof zConcessionRequest>) { return this.concessions.request(p, b); }

  @Get('concessions') @RequirePermission('fees.view')
  listConcessions(@CurrentPrincipal() p: Principal, @Query('studentId') studentId?: string, @Query('status') status?: string) {
    return this.concessions.list(p, { studentId: studentId && /^[0-9a-f-]{36}$/i.test(studentId) ? studentId : undefined, status });
  }

  @Post('concessions/:id/decision') @RequirePermission('fees.concession.approve') @HttpCode(200)
  decide(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zDecision) b: z.infer<typeof zDecision>) { return this.concessions.decide(p, id, b.decision, b.comment); }

  // ───── reports (FR-FEE-12) ─────
  @Get('reports/collection') @RequirePermission('reports.view', 'B')
  collectionReport(@CurrentPrincipal() p: Principal, @ZQuery(zRange) q: z.infer<typeof zRange>) { return this.reports.collection(p, q.from, q.to); }

  @Get('reports/settlement') @RequirePermission('fees.configure')
  settlement(@CurrentPrincipal() p: Principal, @ZQuery(zRange) q: z.infer<typeof zRange>) { return this.reports.settlement(p, q.from, q.to); }

  @Get('reports/outstanding') @RequirePermission('reports.view', 'B')
  outstanding(@CurrentPrincipal() p: Principal) { return this.reports.outstanding(p); }

  @Get('reports/defaulters') @RequirePermission('reports.view', 'B')
  defaulters(@CurrentPrincipal() p: Principal, @Query('bucket') bucket?: string) { return this.reports.defaulters(p, bucket); }

  @Get('reports/concessions') @RequirePermission('reports.view', 'B')
  concessionReport(@CurrentPrincipal() p: Principal) { return this.reports.concessions(p); }

  @Get('reports/:kind/xlsx') @RequirePermission('reports.view', 'B') @Header('Content-Type', XLSX)
  async xlsx(@CurrentPrincipal() p: Principal, @Param('kind') kind: string, @Query('from') from?: string, @Query('to') to?: string, @Query('bucket') bucket?: string) {
    if (kind !== 'defaulters' && kind !== 'collection') throw new AppError('NOT_FOUND');
    const buf = await this.reports.toXlsx(kind, p, { from, to, bucket });
    return new StreamableFile(buf, { disposition: `attachment; filename="${kind}.xlsx"` });
  }
}

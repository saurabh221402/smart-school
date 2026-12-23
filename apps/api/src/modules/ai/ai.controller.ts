import { Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { zAsk, zInsights, zNoticeDraft, zPaperDraft, zPaperSave, zRemarkDrafts } from '@smartschool/contracts';
import type { z } from 'zod';
import { RequirePermission } from '../../common/auth/access.decorators';
import { CurrentPrincipal } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { TxTimeout } from '../../common/db/tenant-transaction.interceptor';
import { Id } from '../../common/validation/uuid.pipe';
import { ApiZodBody, ZBody } from '../../common/validation/zod';
import { AiService } from './ai.service';
import { FeeRiskService } from './fee-risk.service';

type B<T extends z.ZodType> = z.infer<T>;
const UUID = /^[0-9a-f-]{36}$/i;

/** M9 AI. Model calls can take tens of seconds, so these requests get a longer transaction window. */
@ApiTags('ai')
@Controller('ai')
export class AiController {
  constructor(private readonly svc: AiService, private readonly risk: FeeRiskService) {}

  @Post('ask') @RequirePermission('ai.ask') @HttpCode(200) @TxTimeout(150_000) @ApiZodBody(zAsk)
  ask(@CurrentPrincipal() p: Principal, @ZBody(zAsk) b: B<typeof zAsk>) { return this.svc.ask(p, b); }

  @Get('ask/history') @RequirePermission('ai.ask')
  history(@CurrentPrincipal() p: Principal) { return this.svc.history(p); }

  @Post('insights') @RequirePermission('ai.ask', 'B') @HttpCode(200) @TxTimeout(150_000) @ApiZodBody(zInsights)
  insights(@CurrentPrincipal() p: Principal, @ZBody(zInsights) b: B<typeof zInsights>) { return this.svc.insights(p, b.language); }

  @Post('notice-draft') @RequirePermission('ai.notices') @HttpCode(200) @TxTimeout(60_000) @ApiZodBody(zNoticeDraft)
  noticeDraft(@CurrentPrincipal() p: Principal, @ZBody(zNoticeDraft) b: B<typeof zNoticeDraft>) { return this.svc.draftNotice(p, b); }

  @Get('fee-risk') @RequirePermission('ai.fee_risk')
  feeRisk(@CurrentPrincipal() p: Principal, @Query('level') level?: string) { return this.risk.list(p, level === 'high' ? 'high' : 'medium'); }

  @Post('remarks') @RequirePermission('ai.remarks') @HttpCode(200) @TxTimeout(150_000) @ApiZodBody(zRemarkDrafts)
  remarks(@CurrentPrincipal() p: Principal, @ZBody(zRemarkDrafts) b: B<typeof zRemarkDrafts>) { return this.svc.draftRemarks(p, b); }

  @Get('remarks') @RequirePermission('ai.remarks')
  remarkDrafts(@CurrentPrincipal() p: Principal, @Query('termId') termId?: string, @Query('sectionId') sectionId?: string) {
    if (!termId || !sectionId || !UUID.test(termId) || !UUID.test(sectionId)) return [];
    return this.svc.remarkDrafts(p, termId, sectionId);
  }

  @Get('papers') @RequirePermission('ai.papers')
  papers(@CurrentPrincipal() p: Principal) { return this.svc.papers(p); }

  @Post('papers') @RequirePermission('ai.papers') @TxTimeout(200_000) @ApiZodBody(zPaperDraft)
  draftPaper(@CurrentPrincipal() p: Principal, @ZBody(zPaperDraft) b: B<typeof zPaperDraft>) { return this.svc.draftPaper(p, b); }

  @Get('papers/:id') @RequirePermission('ai.papers')
  paper(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.paper(p, id); }

  @Put('papers/:id') @RequirePermission('ai.papers') @ApiZodBody(zPaperSave)
  savePaper(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zPaperSave) b: B<typeof zPaperSave>) { return this.svc.savePaper(p, id, b); }
}

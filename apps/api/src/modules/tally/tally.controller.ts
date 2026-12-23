import { Controller, Get, Put, Query, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { zTallySettings } from '@smartschool/contracts';
import type { z } from 'zod';
import { RequirePermission } from '../../common/auth/access.decorators';
import { CurrentPrincipal } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { ApiZodBody, ZBody } from '../../common/validation/zod';
import { TallyService } from './tally.service';

const xmlFile = (xml: string, name: string) => new StreamableFile(Buffer.from(xml, 'utf8'), { type: 'application/xml; charset=utf-8', disposition: `attachment; filename="${name}"`, length: Buffer.byteLength(xml) });

@ApiTags('tally')
@Controller('tally')
export class TallyController {
  constructor(private readonly svc: TallyService) {}

  @Get('settings') @RequirePermission('tally.export')
  config(@CurrentPrincipal() p: Principal) { return this.svc.config(p); }

  @Put('settings') @RequirePermission('tally.export') @ApiZodBody(zTallySettings)
  save(@CurrentPrincipal() p: Principal, @ZBody(zTallySettings) b: z.infer<typeof zTallySettings>) { return this.svc.saveConfig(p, b); }

  @Get('summary') @RequirePermission('tally.export')
  summary(@CurrentPrincipal() p: Principal, @Query('from') from?: string, @Query('to') to?: string) { return this.svc.summary(p, from, to); }

  @Get('vouchers.xml') @RequirePermission('tally.export')
  async vouchers(@CurrentPrincipal() p: Principal, @Query('from') from?: string, @Query('to') to?: string) {
    const r = await this.svc.vouchers(p, from, to);
    return xmlFile(r.xml, `tally-receipts-${r.from}-to-${r.to}.xml`);
  }

  @Get('masters.xml') @RequirePermission('tally.export')
  async masters(@CurrentPrincipal() p: Principal) { return xmlFile(await this.svc.masters(p), 'tally-ledgers.xml'); }
}

import { Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { zCalendarEvent, zEmergency, zNoticeCreate } from '@smartschool/contracts';
import { z } from 'zod';
import { RequirePermission } from '../../common/auth/access.decorators';
import { CurrentPrincipal } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { TxTimeout } from '../../common/db/tenant-transaction.interceptor';
import { Id } from '../../common/validation/uuid.pipe';
import { ApiZodBody, ZBody, ZQuery } from '../../common/validation/zod';
import { CommunicationService } from './communication.service';

const zRange = z.object({ from: z.iso.date(), to: z.iso.date() });

@ApiTags('communication')
@Controller()
export class CommunicationController {
  constructor(private readonly svc: CommunicationService) {}

  @Post('notices')
  @RequirePermission('notices.send')
  @TxTimeout(120_000)
  @ApiZodBody(zNoticeCreate)
  create(@CurrentPrincipal() p: Principal, @ZBody(zNoticeCreate) body: z.infer<typeof zNoticeCreate>) {
    return this.svc.createNotice(p, body);
  }

  @Post('notices/emergency')
  @RequirePermission('notices.send', 'B')
  @TxTimeout(120_000)
  @ApiZodBody(zEmergency)
  emergency(@CurrentPrincipal() p: Principal, @ZBody(zEmergency) body: z.infer<typeof zEmergency>) {
    return this.svc.emergency(p, body);
  }

  @Get('notices')
  @RequirePermission('notices.send')
  sent(@CurrentPrincipal() p: Principal) {
    return this.svc.sentNotices(p);
  }

  @Get('notices/feed')
  @RequirePermission('notices.view')
  feed(@CurrentPrincipal() p: Principal) {
    return this.svc.feed(p);
  }

  @Get('notices/:id')
  @RequirePermission('notices.send')
  stats(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    return this.svc.noticeStats(p, id);
  }

  @Post('notices/:id/read')
  @RequirePermission('notices.view')
  @HttpCode(204)
  read(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    return this.svc.markRead(p, id);
  }

  @Get('calendar')
  @RequirePermission('dashboard.view')
  calendar(@CurrentPrincipal() p: Principal, @ZQuery(zRange) q: z.infer<typeof zRange>) {
    return this.svc.calendar(p, q.from, q.to);
  }

  @Post('calendar')
  @RequirePermission('academics.manage')
  @ApiZodBody(zCalendarEvent)
  createEvent(@CurrentPrincipal() p: Principal, @ZBody(zCalendarEvent) body: z.infer<typeof zCalendarEvent>) {
    return this.svc.createEvent(p, body);
  }

  @Delete('calendar/:id')
  @RequirePermission('academics.manage')
  @HttpCode(204)
  deleteEvent(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    return this.svc.deleteEvent(p, id);
  }

  @Get('inbox')
  @RequirePermission('dashboard.view')
  inbox(@CurrentPrincipal() p: Principal) {
    return this.svc.inbox(p);
  }

  @Get('inbox/count')
  @RequirePermission('dashboard.view')
  inboxCount(@CurrentPrincipal() p: Principal) {
    return this.svc.inboxCount(p);
  }

  @Post('inbox/:id/dismiss')
  @RequirePermission('dashboard.view')
  @HttpCode(204)
  dismiss(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    return this.svc.dismiss(p, id);
  }

  @Get('credits')
  @RequirePermission('branch.settings.manage')
  credits(@CurrentPrincipal() p: Principal) {
    return this.svc.credits(p);
  }
}

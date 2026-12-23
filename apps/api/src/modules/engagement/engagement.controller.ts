import { Controller, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { zCertificateRequest, zChatSend, zChatStart, zId, zTicketCreate, zTicketUpdate } from '@smartschool/contracts';
import { z } from 'zod';
import { RequirePermission, UserScoped } from '../../common/auth/access.decorators';
import { CurrentPrincipal, CurrentUser } from '../../common/auth/principal.decorator';
import type { AuthUser, Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { Id } from '../../common/validation/uuid.pipe';
import { ApiZodBody, ZBody } from '../../common/validation/zod';
import { EngagementService } from './engagement.service';

const zEnabled = z.object({ enabled: z.boolean() });
const zFulfil = z.object({ certificateId: zId.nullable(), comment: z.string().trim().max(300).optional() });

@ApiTags('chat')
@Controller('chat')
export class ChatController {
  constructor(private readonly svc: EngagementService) {}

  @Get() @RequirePermission('messages.parent_teacher')
  list(@CurrentPrincipal() p: Principal) { return this.svc.conversations(p); }

  @Get('contacts/:studentId') @RequirePermission('messages.parent_teacher')
  contacts(@CurrentPrincipal() p: Principal, @Param('studentId', Id) id: string) { return this.svc.contacts(p, id); }

  @Post() @RequirePermission('messages.parent_teacher') @ApiZodBody(zChatStart)
  start(@CurrentPrincipal() p: Principal, @ZBody(zChatStart) b: z.infer<typeof zChatStart>) { return this.svc.start(p, b.studentId, b.teacherMembershipId); }

  @Get(':id') @RequirePermission('messages.parent_teacher')
  messages(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @Query('reason') reason?: string) { return this.svc.messages(p, id, reason?.slice(0, 200)); }

  @Post(':id/messages') @RequirePermission('messages.parent_teacher') @ApiZodBody(zChatSend)
  send(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zChatSend) b: z.infer<typeof zChatSend>) { return this.svc.send(p, id, b.body); }

  @Put('preference') @RequirePermission('messages.parent_teacher', 'A') @ApiZodBody(zEnabled)
  preference(@CurrentPrincipal() p: Principal, @ZBody(zEnabled) b: z.infer<typeof zEnabled>) { return this.svc.setChatEnabled(p, b.enabled); }
}

@ApiTags('complaints')
@Controller('complaints')
export class ComplaintsController {
  constructor(private readonly svc: EngagementService) {}

  @Post() @RequirePermission('complaints.raise') @ApiZodBody(zTicketCreate)
  raise(@CurrentPrincipal() p: Principal, @ZBody(zTicketCreate) b: z.infer<typeof zTicketCreate>) { return this.svc.raise(p, b); }

  @Get('mine') @RequirePermission('complaints.raise')
  mine(@CurrentPrincipal() p: Principal) { return this.svc.tickets(p); }

  @Get() @RequirePermission('complaints.manage')
  list(@CurrentPrincipal() p: Principal, @Query('status') status?: string) { return this.svc.tickets(p, ['open', 'in_progress', 'resolved', 'closed'].includes(status ?? '') ? status : undefined); }

  @Get(':id') @RequirePermission('dashboard.view')
  get(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.ticket(p, id); }

  @Patch(':id') @RequirePermission('dashboard.view') @ApiZodBody(zTicketUpdate)
  update(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zTicketUpdate) b: z.infer<typeof zTicketUpdate>) { return this.svc.updateTicket(p, id, b); }
}

@ApiTags('certificates')
@Controller('certificate-requests')
export class CertificateRequestsController {
  constructor(private readonly svc: EngagementService) {}

  @Post() @RequirePermission('certificates.request') @ApiZodBody(zCertificateRequest)
  request(@CurrentPrincipal() p: Principal, @ZBody(zCertificateRequest) b: z.infer<typeof zCertificateRequest>) { return this.svc.requestCertificate(p, b); }

  @Get('mine') @RequirePermission('certificates.request')
  mine(@CurrentPrincipal() p: Principal) { return this.svc.certificateRequests(p); }

  @Get() @RequirePermission('certificates.issue')
  list(@CurrentPrincipal() p: Principal, @Query('studentId') studentId?: string) { return this.svc.certificateRequests(p, studentId && /^[0-9a-f-]{36}$/i.test(studentId) ? studentId : undefined); }

  @Post(':id/fulfil') @RequirePermission('certificates.issue') @HttpCode(200) @ApiZodBody(zFulfil)
  fulfil(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zFulfil) b: z.infer<typeof zFulfil>) { return this.svc.fulfil(p, id, b.certificateId, b.comment); }
}

@ApiTags('id-cards')
@Controller('id-cards')
export class IdCardsController {
  constructor(private readonly svc: EngagementService) {}

  @Get() @RequirePermission('students.manage')
  cards(@CurrentPrincipal() p: Principal, @Query('kind') kind?: string, @Query('sectionId') sectionId?: string) {
    return this.svc.idCards(p, kind === 'staff' ? 'staff' : 'students', sectionId && /^[0-9a-f-]{36}$/i.test(sectionId) ? sectionId : undefined);
  }
}

/** FR-DSH-04: per-person opt-out of the daily summary (follows the person, not the school). */
@ApiTags('preferences')
@Controller('me/preferences')
export class PreferencesController {
  constructor(private readonly db: Db) {}

  @Get() @UserScoped()
  get(@CurrentUser() u: AuthUser) {
    return this.db.run({ kind: 'platform' }, async (tx) => {
      const rows = await tx.userPreference.findMany({ where: { userId: u.userId } });
      return Object.fromEntries(rows.map((r) => [r.key, r.value]));
    });
  }

  @Put('digest') @UserScoped() @ApiZodBody(zEnabled)
  digest(@CurrentUser() u: AuthUser, @ZBody(zEnabled) b: z.infer<typeof zEnabled>) {
    return this.db.run({ kind: 'platform' }, async (tx) => {
      await tx.userPreference.upsert({ where: { userId_key: { userId: u.userId, key: 'digest' } }, create: { userId: u.userId, key: 'digest', value: b.enabled }, update: { value: b.enabled } });
      return { digest: b.enabled };
    });
  }
}

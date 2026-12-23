import { Controller, Get, Header, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { Public } from '../../common/auth/access.decorators';
import { AppError } from '../../common/errors/app-error';
import { ZBody } from '../../common/validation/zod';
import type { Providers } from '@smartschool/providers';
import { Db } from '../../common/db/db.service';
import { PROVIDERS } from '../providers/providers.module';
import { FeesCollectionService } from './fees-collection.service';
import { routeParentQuestion } from '@smartschool/db';

/** Provider webhooks (PRD 13): signature verified, raw payload stored, idempotent. */
@ApiExcludeController()
@Controller()
export class WebhooksController {
  constructor(
    private readonly collection: FeesCollectionService,
    private readonly db: Db,
    @Inject(PROVIDERS) private readonly providers: Providers,
  ) {}

  /** Meta's subscription handshake for the WhatsApp status webhook. */
  @Get('webhooks/whatsapp')
  @Public()
  @Header('content-type', 'text/plain')
  whatsappVerify(@Query('hub.mode') mode?: string, @Query('hub.verify_token') token?: string, @Query('hub.challenge') challenge?: string) {
    const expected = this.providers.whatsapp.verifyToken;
    if (mode !== 'subscribe' || !expected || token !== expected || !challenge) throw new AppError('FORBIDDEN');
    return challenge.slice(0, 200);
  }

  /** Delivery receipts: marks messages delivered/failed so the SMS fallback only runs when needed. */
  @Post('webhooks/whatsapp')
  @Public()
  @HttpCode(200)
  async whatsappStatus(@Req() req: RawBodyRequest<Request>) {
    const parse = this.providers.whatsapp.parseWebhook?.bind(this.providers.whatsapp);
    if (!req.rawBody || !parse) throw new AppError('NOT_FOUND');
    let updates;
    try {
      updates = parse(req.rawBody, req.headers);
    } catch {
      throw new AppError('FORBIDDEN', { reason: 'bad_signature' });
    }
    if (updates.length === 0) return { ok: true };
    await this.db.run({ kind: 'platform' }, async (tx) => {
      for (const u of updates) {
        if (u.status === 'inbound') {
          // FR-WEB-03: "STOP" withdraws marketing consent for this number in every school.
          if (/^\s*(stop|unsubscribe|stop all|band|बंद|रोकें)\s*$/i.test(u.text)) {
            const mobile = `+${u.from.length === 10 ? `91${u.from}` : u.from}`;
            await tx.enquiry.updateMany({ where: { mobile, marketingOptIn: true }, data: { marketingOptIn: false } });
          } else {
            // FR-AI-04: a registered parent's question goes to their school's assistant (worker).
            await routeParentQuestion(tx, u.from, u.text);
          }
          continue;
        }
        if (u.status === 'delivered') {
          await tx.message.updateMany({ where: { providerRef: u.providerRef, channel: 'whatsapp', status: { in: ['sent', 'queued'] } }, data: { status: 'delivered', deliveredAt: new Date() } });
        } else {
          await tx.message.updateMany({ where: { providerRef: u.providerRef, channel: 'whatsapp', status: { in: ['sent', 'queued'] } }, data: { status: 'failed', error: u.error ?? 'failed' } });
        }
      }
    });
    return { ok: true };
  }

  @Post('webhooks/payments/:provider')
  @Public()
  @HttpCode(200)
  async payment(@Param('provider') provider: string, @Req() req: RawBodyRequest<Request>) {
    if (!req.rawBody) throw new AppError('VALIDATION_FAILED');
    await this.collection.handleWebhook(provider, req.rawBody, req.headers);
    return { ok: true };
  }

  /** Development only: the mock checkout page's "Pay" button. */
  @Post('webhooks/mock-gateway/simulate')
  @Public()
  @HttpCode(200)
  simulate(@ZBody(z.object({ orderId: z.string().min(5).max(100), outcome: z.enum(['success', 'failure']) })) b: { orderId: string; outcome: 'success' | 'failure' }) {
    return this.collection.simulateMockPayment(b.orderId, b.outcome);
  }

  /** Public receipt verification behind the QR code (FR-FEE-08). */
  @Get('receipts/verify/:token')
  @Public()
  verify(@Param('token') token: string) {
    return this.collection.verifyReceipt(token);
  }
}

import { Controller, Get, HttpCode, Param, Post, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { Public } from '../../common/auth/access.decorators';
import { AppError } from '../../common/errors/app-error';
import { ZBody } from '../../common/validation/zod';
import { FeesCollectionService } from './fees-collection.service';

/** Provider webhooks (PRD 13): signature verified, raw payload stored, idempotent. */
@ApiExcludeController()
@Controller()
export class WebhooksController {
  constructor(private readonly collection: FeesCollectionService) {}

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

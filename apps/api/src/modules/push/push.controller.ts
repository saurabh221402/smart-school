import { Controller, Delete, Get, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Providers } from '@smartschool/providers';
import type { Request } from 'express';
import { z } from 'zod';
import { Public, UserScoped } from '../../common/auth/access.decorators';
import { CurrentUser } from '../../common/auth/principal.decorator';
import type { AuthUser } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { ZBody } from '../../common/validation/zod';
import { PROVIDERS } from '../providers/providers.module';

const zSub = z.object({ endpoint: z.url().max(1000), keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }) });

/** PWA web push subscriptions (PRD 10.5). Push delivers in-app notices and alerts. */
@ApiTags('push')
@Controller('push')
export class PushController {
  constructor(private readonly db: Db, @Inject(PROVIDERS) private readonly providers: Providers) {}

  @Get('key')
  @Public()
  key() {
    return { publicKey: this.providers.push.publicKey };
  }

  @Post('subscriptions')
  @UserScoped()
  @HttpCode(204)
  async subscribe(@CurrentUser() u: AuthUser, @ZBody(zSub) body: z.infer<typeof zSub>, @Req() req: Request) {
    await this.db.tx.pushSubscription.upsert({
      where: { endpoint: body.endpoint },
      create: { userId: u.userId, endpoint: body.endpoint, keys: body.keys, userAgent: req.header('user-agent')?.slice(0, 200) ?? null },
      update: { userId: u.userId, keys: body.keys },
    });
  }

  @Delete('subscriptions')
  @UserScoped()
  @HttpCode(204)
  async unsubscribe(@CurrentUser() u: AuthUser, @ZBody(z.object({ endpoint: z.url() })) body: { endpoint: string }) {
    await this.db.tx.pushSubscription.deleteMany({ where: { endpoint: body.endpoint, userId: u.userId } });
  }
}

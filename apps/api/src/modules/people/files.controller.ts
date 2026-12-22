import { Controller, Get, Header, Inject, Param, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { LocalFileStore, type Providers } from '@smartschool/providers';
import type { Response } from 'express';
import { Public } from '../../common/auth/access.decorators';
import { Db } from '../../common/db/db.service';
import { AppError } from '../../common/errors/app-error';
import { PROVIDERS } from '../providers/providers.module';

/**
 * Serves local-storage files behind HMAC-signed, expiring URLs (stage 0/1). With S3 the
 * adapter returns pre-signed S3 URLs and this route is unused.
 */
@ApiExcludeController()
@Controller('files')
export class FilesController {
  constructor(@Inject(PROVIDERS) private readonly providers: Providers, private readonly db: Db) {}

  @Get(':key')
  @Public()
  @Header('Cache-Control', 'private, max-age=300')
  @Header('X-Content-Type-Options', 'nosniff')
  async get(@Param('key') key: string, @Query('exp') exp: string, @Query('sig') sig: string, @Res({ passthrough: true }) res: Response) {
    const store = this.providers.files;
    if (!(store instanceof LocalFileStore) || !store.verify(key, Number(exp), String(sig ?? ''))) throw new AppError('NOT_FOUND');
    const file = await this.db.run({ kind: 'platform' }, (tx) => tx.file.findUnique({ where: { bucketKey: key } }));
    if (!file || file.scanStatus === 'infected') throw new AppError('NOT_FOUND');
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `inline; filename="${(file.originalName ?? 'file').replace(/[^\w.-]/g, '_')}"`);
    return new StreamableFile(await store.get(key));
  }
}

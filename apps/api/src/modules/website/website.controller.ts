import { Controller, Delete, Get, Inject, Param, Patch, Post, Put, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { MAX_UPLOAD_BYTES, type UploadedFile as UploadedFileT } from '../../common/files/uploads';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { zEnquiry, zWebsiteUpdate } from '@smartschool/contracts';
import { z } from 'zod';
import { Public, RequirePermission } from '../../common/auth/access.decorators';
import { CurrentPrincipal } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Id } from '../../common/validation/uuid.pipe';
import { ApiZodBody, ZBody } from '../../common/validation/zod';
import { ENV, type Env } from '../../config/env';
import { AppError } from '../../common/errors/app-error';
import { WebsiteService } from './website.service';

const ENQUIRY_THROTTLE = { default: { limit: process.env.NODE_ENV === 'test' ? 1000 : 5, ttl: 60_000 } };

@ApiTags('website')
@Controller()
export class WebsiteController {
  constructor(
    private readonly svc: WebsiteService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get('public/tls-check')
  @Public()
  async tlsCheck(@Query('domain') domain?: string) {
    if (!domain || !(await this.svc.tlsAllowed(domain, this.env.ROOT_DOMAIN))) throw new AppError('NOT_FOUND');
    return { ok: true };
  }

  @Get('public/sites/:slug')
  @Public()
  site(@Param('slug') slug: string) {
    return this.svc.publicSite(slug.toLowerCase());
  }

  @Get('public/domains/:host')
  @Public()
  domain(@Param('host') host: string) {
    return this.svc.slugForDomain(host);
  }

  @Post('public/sites/:slug/enquiries')
  @Public()
  @Throttle(ENQUIRY_THROTTLE)
  @ApiZodBody(zEnquiry)
  enquiry(@Param('slug') slug: string, @ZBody(zEnquiry) body: z.infer<typeof zEnquiry>) {
    return this.svc.publicEnquiry(slug.toLowerCase(), body);
  }

  @Get('website')
  @RequirePermission('website.manage')
  mine(@CurrentPrincipal() p: Principal) {
    return this.svc.mySite(p);
  }

  @Put('website')
  @RequirePermission('website.manage')
  @ApiZodBody(zWebsiteUpdate)
  update(@CurrentPrincipal() p: Principal, @ZBody(zWebsiteUpdate) body: z.infer<typeof zWebsiteUpdate>) {
    return this.svc.update(p, body);
  }

  @Get('website/gallery')
  @RequirePermission('website.manage')
  gallery(@CurrentPrincipal() p: Principal) {
    return this.svc.gallery(p);
  }

  @Post('website/gallery')
  @RequirePermission('website.manage')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES + 1, files: 1 } }))
  addPhoto(@CurrentPrincipal() p: Principal, @UploadedFile() file?: UploadedFileT) {
    return this.svc.addPhoto(p, file);
  }

  @Delete('website/gallery/:fileId')
  @RequirePermission('website.manage')
  removePhoto(@CurrentPrincipal() p: Principal, @Param('fileId', Id) fileId: string) {
    return this.svc.removePhoto(p, fileId);
  }

  @Get('enquiries')
  @RequirePermission('website.manage')
  enquiries(@CurrentPrincipal() p: Principal, @Query('stage') stage?: string) {
    return this.svc.enquiries(p, stage);
  }

  @Post('enquiries')
  @RequirePermission('website.manage')
  @ApiZodBody(zEnquiry)
  add(@CurrentPrincipal() p: Principal, @ZBody(zEnquiry) body: z.infer<typeof zEnquiry>) {
    return this.svc.addEnquiry(p, body);
  }

  @Patch('enquiries/:id')
  @RequirePermission('website.manage')
  stage(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(z.object({ stage: z.enum(['enquiry', 'visit_scheduled', 'application', 'test', 'offer', 'admitted', 'lost']) })) body: { stage: string }) {
    return this.svc.setStage(p, id, body.stage);
  }
}

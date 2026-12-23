import { Module } from '@nestjs/common';
import { WebsiteController } from './website.controller';
import { CampaignsService } from './campaigns.service';
import { WebsiteService } from './website.service';

@Module({ controllers: [WebsiteController], providers: [WebsiteService, CampaignsService] })
export class WebsiteModule {}

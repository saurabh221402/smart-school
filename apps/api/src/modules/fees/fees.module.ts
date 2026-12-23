import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { ConcessionsService } from './concessions.service';
import { FeesCollectionService } from './fees-collection.service';
import { FeesController } from './fees.controller';
import { FeesReportsService } from './fees-reports.service';
import { FeesSetupService } from './fees-setup.service';
import { WebhooksController } from './webhooks.controller';

@Module({ imports: [BillingModule], controllers: [FeesController, WebhooksController], providers: [FeesSetupService, FeesCollectionService, ConcessionsService, FeesReportsService], exports: [FeesSetupService] })
export class FeesModule {}

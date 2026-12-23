import { Module } from '@nestjs/common';
import { CertificateRequestsController, ChatController, ComplaintsController, IdCardsController, PreferencesController } from './engagement.controller';
import { EngagementService } from './engagement.service';

@Module({ controllers: [ChatController, ComplaintsController, CertificateRequestsController, IdCardsController, PreferencesController], providers: [EngagementService] })
export class EngagementModule {}

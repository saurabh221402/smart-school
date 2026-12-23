import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ComplianceController, PlatformComplianceController } from './compliance.controller';
import { ComplianceService } from './compliance.service';

@Module({ imports: [AuthModule], controllers: [ComplianceController, PlatformComplianceController], providers: [ComplianceService] })
export class ComplianceModule {}

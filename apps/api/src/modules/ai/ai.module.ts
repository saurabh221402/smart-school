import { Module } from '@nestjs/common';
import { AdmissionsModule } from '../admissions/admissions.module';
import { AnalyticsModule } from '../analytics/analytics.module';
import { AttendanceModule } from '../attendance/attendance.module';
import { FeesModule } from '../fees/fees.module';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { AiTools } from './ai-tools';
import { FeeRiskService } from './fee-risk.service';

@Module({ imports: [FeesModule, AttendanceModule, AdmissionsModule, AnalyticsModule], controllers: [AiController], providers: [AiService, AiTools, FeeRiskService] })
export class AiModule {}

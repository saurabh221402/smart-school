import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { AccessGuard } from './common/auth/access.guard';
import { CommonModule } from './common/common.module';
import { CorrelationMiddleware } from './common/context/correlation.middleware';
import { TenantTransactionInterceptor } from './common/db/tenant-transaction.interceptor';
import { AllExceptionsFilter } from './common/errors/exception.filter';
import { loggerOptions } from './common/logging';
import { ENV, type Env } from './config/env';
import { AcademicsModule } from './modules/academics/academics.module';
import { AuditModule } from './modules/audit/audit.module';
import { AttendanceModule } from './modules/attendance/attendance.module';
import { ExamsModule } from './modules/exams/exams.module';
import { HomeworkModule } from './modules/homework/homework.module';
import { TimetableModule } from './modules/timetable/timetable.module';
import { StaffOpsModule } from './modules/staff-ops/staff-ops.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { BillingModule } from './modules/billing/billing.module';
import { ComplianceModule } from './modules/compliance/compliance.module';
import { EngagementModule } from './modules/engagement/engagement.module';
import { TransportModule } from './modules/transport/transport.module';
import { PayrollModule } from './modules/payroll/payroll.module';
import { LibraryModule } from './modules/library/library.module';
import { AdmissionsModule } from './modules/admissions/admissions.module';
import { TallyModule } from './modules/tally/tally.module';
import { AiModule } from './modules/ai/ai.module';
import { CommunicationModule } from './modules/communication/communication.module';
import { CertificatesModule } from './modules/certificates/certificates.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { FeesModule } from './modules/fees/fees.module';
import { WebsiteModule } from './modules/website/website.module';
import { PushModule } from './modules/push/push.module';
import { ImportsModule } from './modules/imports/imports.module';
import { PeopleModule } from './modules/people/people.module';
import { AuthModule } from './modules/auth/auth.module';
import { HealthController } from './modules/health/health.controller';
import { PlatformModule } from './modules/platform/platform.module';
import { ProvidersModule } from './modules/providers/providers.module';
import { SettingsModule } from './modules/settings/settings.module';
import { TenancyModule } from './modules/tenancy/tenancy.module';

export function buildAppModule(env: Env) {
  @Module({
    imports: [
      LoggerModule.forRoot(loggerOptions(env)),
      ThrottlerModule.forRoot({ throttlers: [{ name: 'default', ttl: 60_000, limit: env.NODE_ENV === 'test' ? 10_000 : 300 }] }),
      { module: class EnvModule {}, global: true, providers: [{ provide: ENV, useValue: env }], exports: [ENV] },
      CommonModule,
      ProvidersModule,
      SettingsModule,
      AuthModule,
      TenancyModule,
      AuditModule,
      PlatformModule,
      AcademicsModule,
      PeopleModule,
      ImportsModule,
      AttendanceModule,
      ExamsModule,
      TimetableModule,
      HomeworkModule,
      StaffOpsModule,
      AnalyticsModule,
      BillingModule,
      ComplianceModule,
      EngagementModule,
      TransportModule,
      PayrollModule,
      LibraryModule,
      AdmissionsModule,
      TallyModule,
      AiModule,
      CommunicationModule,
      FeesModule,
      CertificatesModule,
      DashboardModule,
      WebsiteModule,
      PushModule,
    ],
    controllers: [HealthController],
    providers: [
      { provide: APP_FILTER, useClass: AllExceptionsFilter },
      { provide: APP_GUARD, useClass: ThrottlerGuard },
      { provide: APP_GUARD, useExisting: AccessGuard },
      { provide: APP_INTERCEPTOR, useClass: TenantTransactionInterceptor },
    ],
  })
  class AppModule implements NestModule {
    configure(consumer: MiddlewareConsumer): void {
      consumer.apply(CorrelationMiddleware).forRoutes('*path');
    }
  }
  return AppModule;
}

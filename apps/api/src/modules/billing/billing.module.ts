import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BillingController, PlatformBillingController, SignupController } from './billing.controller';
import { BillingService } from './billing.service';
import { SignupService } from './signup.service';

@Module({ imports: [AuthModule], controllers: [BillingController, SignupController, PlatformBillingController], providers: [BillingService, SignupService], exports: [BillingService] })
export class BillingModule {}

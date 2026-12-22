import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit/audit.service';
import { AccessGuard } from './auth/access.guard';
import { IamService } from './auth/iam.service';
import { TokenService } from './auth/token.service';
import { Db } from './db/db.service';

@Global()
@Module({
  providers: [Db, TokenService, IamService, AuditService, AccessGuard],
  exports: [Db, TokenService, IamService, AuditService, AccessGuard],
})
export class CommonModule {}

import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit/audit.service';
import { ScopeService } from './auth/scope.service';
import { FieldCrypto } from './crypto/field-crypto';
import { AccessGuard } from './auth/access.guard';
import { IamService } from './auth/iam.service';
import { TokenService } from './auth/token.service';
import { Db } from './db/db.service';

@Global()
@Module({
  providers: [Db, TokenService, IamService, AuditService, AccessGuard, ScopeService, FieldCrypto],
  exports: [Db, TokenService, IamService, AuditService, AccessGuard, ScopeService, FieldCrypto],
})
export class CommonModule {}

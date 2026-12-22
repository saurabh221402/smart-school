import { Controller, Delete, Get, HttpCode, Param, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { RequirePermission } from '../../common/auth/access.decorators';
import { CurrentPrincipal } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { ZBody } from '../../common/validation/zod';
import { SettingsService, zFieldConfig } from './settings.service';

const zValue = z.object({ value: z.unknown() });

@ApiTags('settings')
@Controller('settings')
export class SettingsController {
  constructor(private readonly svc: SettingsService) {}

  @Get()
  @RequirePermission('dashboard.view')
  list(@CurrentPrincipal() p: Principal) {
    return this.svc.list(p);
  }

  @Put('organization/:key')
  @RequirePermission('org.settings.manage')
  setOrg(@CurrentPrincipal() p: Principal, @Param('key') key: string, @ZBody(zValue) body: { value: unknown }) {
    return this.svc.set(p, 'organization', key, body.value);
  }

  @Put('branch/:key')
  @RequirePermission('branch.settings.manage')
  setBranch(@CurrentPrincipal() p: Principal, @Param('key') key: string, @ZBody(zValue) body: { value: unknown }) {
    return this.svc.set(p, 'branch', key, body.value);
  }

  @Delete('organization/:key')
  @RequirePermission('org.settings.manage')
  @HttpCode(204)
  resetOrg(@CurrentPrincipal() p: Principal, @Param('key') key: string) {
    return this.svc.reset(p, 'organization', key);
  }

  @Delete('branch/:key')
  @RequirePermission('branch.settings.manage')
  @HttpCode(204)
  resetBranch(@CurrentPrincipal() p: Principal, @Param('key') key: string) {
    return this.svc.reset(p, 'branch', key);
  }

  @Get('onboarding')
  @RequirePermission('branch.settings.manage')
  onboarding(@CurrentPrincipal() p: Principal) {
    return this.svc.getInternal(p, 'onboarding.skippedSteps');
  }

  @Get('fields')
  @RequirePermission('dashboard.view')
  fields(@CurrentPrincipal() p: Principal) {
    return this.svc.fieldConfig(p);
  }

  @Put('fields')
  @RequirePermission('branch.settings.manage')
  setField(@CurrentPrincipal() p: Principal, @ZBody(zFieldConfig) body: z.infer<typeof zFieldConfig>) {
    return this.svc.setFieldConfig(p, body);
  }
}

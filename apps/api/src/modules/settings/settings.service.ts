import { IamService } from '../../common/auth/iam.service';
import { Injectable } from '@nestjs/common';
import {
  resolveSetting,
  SETTING_KEYS,
  SETTINGS,
  type SettingKey,
  type SettingLayers,
  type SettingScope,
  validateSetting,
} from '@smartschool/contracts';
import type { Prisma, Tx } from '@smartschool/db';
import { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError } from '../../common/errors/app-error';

export const FORMS = {
  student: ['middleName', 'photo', 'bloodGroup', 'category', 'religion', 'aadhaarLast4', 'apaarId', 'pen', 'previousSchool', 'address'],
  guardian: ['email', 'occupation', 'alternateMobile'],
  staff: ['email', 'qualification', 'department', 'bankDetails'],
  enquiry: ['email', 'previousSchool', 'source'],
} as const;
export const zFieldConfig = z.object({
  form: z.enum(['student', 'guardian', 'staff', 'enquiry']),
  field: z.string(),
  mode: z.enum(['required', 'optional', 'hidden']),
});

/** Settings framework service (FR-TEN-06) and field configuration (FR-TEN-07). */
@Injectable()
export class SettingsService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly iam: IamService) {}

  async layers(tx: Tx, organizationId: string, branchId: string | null): Promise<SettingLayers> {
    const rows = await tx.setting.findMany({
      where: {
        OR: [
          { scope: 'platform', organizationId: null },
          { scope: 'organization', organizationId, branchId: null },
          ...(branchId ? [{ scope: 'branch' as const, organizationId, branchId }] : []),
        ],
      },
    });
    const layers: Required<SettingLayers> = { platform: {}, organization: {}, branch: {} };
    for (const r of rows) layers[r.scope][r.key] = r.value;
    return layers;
  }

  /** Internal settings (e.g. onboarding progress) that the settings screen does not list. */
  async getInternal(p: Principal, key: SettingKey) {
    return resolveSetting(key, await this.layers(this.db.tx, p.organizationId, p.branchId));
  }

  async get<K extends SettingKey>(key: K, p: Pick<Principal, 'organizationId' | 'branchId'>, tx: Tx = this.db.tx) {
    return resolveSetting(key, await this.layers(tx, p.organizationId, p.branchId));
  }

  /** All settings with effective value and where it came from, for the settings screen. */
  async list(p: Principal) {
    const layers = await this.layers(this.db.tx, p.organizationId, p.branchId);
    return SETTING_KEYS.filter((key) => !(SETTINGS[key] as { internal?: boolean }).internal).map((key) => {
      const d = SETTINGS[key];
      const source = (['branch', 'organization', 'platform'] as const).find(
        (l) => (d.scopes as readonly string[]).includes(l) && layers[l]?.[key] !== undefined,
      );
      return {
        key,
        group: d.group,
        control: d.control,
        options: 'options' in d ? d.options : undefined,
        scopes: d.scopes,
        i18nKey: d.i18nKey,
        default: d.default,
        value: resolveSetting(key, layers),
        source: source ?? 'default',
      };
    });
  }

  async set(p: Principal | null, scope: SettingScope, key: string, value: unknown, tx: Tx = this.db.tx) {
    const result = validateSetting(key, value, scope);
    if (!result.ok) throw new AppError('VALIDATION_FAILED', { reason: result.reason });
    const organizationId = scope === 'platform' ? null : (p?.organizationId ?? null);
    const branchId = scope === 'branch' && p ? requireBranch(p) : null;
    const existing = await tx.setting.findFirst({ where: { scope, organizationId, branchId, key } });
    const json = result.value as Prisma.InputJsonValue;
    const saved = existing
      ? await tx.setting.update({ where: { id: existing.id }, data: { value: json, version: existing.version + 1, updatedBy: p?.userId ?? null } })
      : await tx.setting.create({ data: { scope, organizationId, branchId, key, value: json, updatedBy: p?.userId ?? null } });
    await this.audit.record(
      { action: 'setting.update', entityType: 'setting', entityId: saved.id, before: existing?.value ?? null, after: { key, scope, value: saved.value, version: saved.version }, organizationId, branchId },
      tx,
    );
    if (key.startsWith('students.login')) this.iam.invalidate(); // FR-AUTH-08 takes effect at once
    return saved;
  }

  async reset(p: Principal, scope: 'organization' | 'branch', key: string) {
    const organizationId = p.organizationId;
    const branchId = scope === 'branch' ? requireBranch(p) : null;
    const existing = await this.db.tx.setting.findFirst({ where: { scope, organizationId, branchId, key } });
    if (!existing) return;
    await this.db.tx.setting.delete({ where: { id: existing.id } });
    await this.audit.record({ action: 'setting.reset', entityType: 'setting', entityId: existing.id, before: existing.value });
    if (key.startsWith('students.login')) this.iam.invalidate();
  }

  // ─────────── Field configuration (FR-TEN-07) ───────────

  async fieldConfig(p: Principal) {
    const branchId = requireBranch(p);
    const rows = await this.db.tx.fieldConfig.findMany({ where: { branchId } });
    const mode = new Map(rows.map((r) => [`${r.form}.${r.field}`, r.mode]));
    return Object.fromEntries(
      Object.entries(FORMS).map(([form, fields]) => [form, Object.fromEntries(fields.map((f) => [f, mode.get(`${form}.${f}`) ?? 'optional']))]),
    );
  }

  async setFieldConfig(p: Principal, input: z.infer<typeof zFieldConfig>) {
    const branchId = requireBranch(p);
    if (!(FORMS[input.form] as readonly string[]).includes(input.field)) throw new AppError('VALIDATION_FAILED', { reason: 'unknown_field' });
    const saved = await this.db.tx.fieldConfig.upsert({
      where: { branchId_form_field: { branchId, form: input.form, field: input.field } },
      create: { organizationId: p.organizationId, branchId, ...input },
      update: { mode: input.mode },
    });
    await this.audit.record({ action: 'field_config.update', entityType: 'field_config', entityId: saved.id, after: input });
    return saved;
  }
}

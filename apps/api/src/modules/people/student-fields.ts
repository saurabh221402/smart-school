import type { Tx } from '@smartschool/db';
import { AppError } from '../../common/errors/app-error';

/** Fields that are always required regardless of branch configuration (FR-TEN-07). */
export const SYSTEM_REQUIRED = ['firstName', 'sectionId', 'guardians'] as const;

type Modes = Record<string, 'required' | 'optional' | 'hidden'>;

export async function fieldModes(tx: Tx, branchId: string, form: 'student' | 'guardian' | 'staff' | 'enquiry'): Promise<Modes> {
  const rows = await tx.fieldConfig.findMany({ where: { branchId, form } });
  return Object.fromEntries(rows.map((r) => [r.field, r.mode]));
}

/**
 * Applies the branch's field configuration: hidden fields are dropped, required ones must be
 * present. Same rule on web and API because the web reads the same configuration.
 */
export function applyFieldModes<T extends Record<string, unknown>>(input: T, modes: Modes, isUpdate = false): T {
  const out: Record<string, unknown> = { ...input };
  const missing: Array<{ path: string; message: string }> = [];
  for (const [field, mode] of Object.entries(modes)) {
    const key = field === 'photo' ? 'photoFileId' : field;
    if (mode === 'hidden') delete out[key];
    if (mode === 'required' && !isUpdate) {
      const v = field === 'address' ? (out.address as Record<string, unknown> | undefined)?.line1 : out[key];
      if (field !== 'photo' && (v === undefined || v === null || v === '')) missing.push({ path: field, message: 'errors.fieldRequired' });
    }
  }
  if (missing.length) throw new AppError('VALIDATION_FAILED', { fields: missing });
  return out as T;
}

export function searchText(s: { firstName: string; middleName?: string | null; lastName?: string | null; admissionNo: string }, mobiles: string[]): string {
  return [s.firstName, s.middleName, s.lastName, s.admissionNo, ...mobiles.map((m) => m.replace(/\D/g, '').slice(-10))]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

const COMPLETENESS = ['dob', 'gender', 'photoFileId', 'bloodGroup', 'category', 'apaarId', 'pen', 'aadhaarLast4'] as const;

/** FR-STU-01 profile completeness as a percentage. */
export function completeness(s: Record<string, unknown>, guardianCount: number): number {
  const address = s.address as { line1?: string; city?: string } | undefined;
  const checks = [...COMPLETENESS.map((k) => !!s[k]), !!address?.line1, !!address?.city, guardianCount > 0];
  return Math.round((checks.filter(Boolean).length / checks.length) * 100);
}

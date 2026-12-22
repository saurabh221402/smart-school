import type { Tx } from './context';

/**
 * Next value of a gap-free per-branch sequence (PRD 12 "Sequence numbers").
 * The upsert takes a row lock held until the surrounding transaction ends, so concurrent
 * callers serialize and a rolled-back transaction gives its number back.
 */
export async function nextSequence(
  tx: Tx,
  args: { organizationId: string; branchId: string; key: string; period?: string },
): Promise<number> {
  const period = args.period ?? '';
  const rows = await tx.$queryRaw<Array<{ value: number }>>`
    INSERT INTO sequences (id, organization_id, branch_id, key, period, next_value, updated_at)
    VALUES (gen_random_uuid(), ${args.organizationId}::uuid, ${args.branchId}::uuid, ${args.key}, ${period}, 2, now())
    ON CONFLICT (branch_id, key, period)
    DO UPDATE SET next_value = sequences.next_value + 1, updated_at = now()
    RETURNING next_value - 1 AS value`;
  const value = rows[0]?.value;
  if (value === undefined) throw new Error('sequence upsert returned no row');
  return Number(value);
}

/** Reserves `count` consecutive numbers in one locked update; returns the first (bulk invoicing). */
export async function nextSequenceBlock(
  tx: Tx,
  args: { organizationId: string; branchId: string; key: string; period?: string; count: number },
): Promise<number> {
  const period = args.period ?? '';
  const rows = await tx.$queryRaw<Array<{ first: number }>>`
    INSERT INTO sequences (id, organization_id, branch_id, key, period, next_value, updated_at)
    VALUES (gen_random_uuid(), ${args.organizationId}::uuid, ${args.branchId}::uuid, ${args.key}, ${period}, ${1 + args.count}, now())
    ON CONFLICT (branch_id, key, period)
    DO UPDATE SET next_value = sequences.next_value + ${args.count}, updated_at = now()
    RETURNING next_value - ${args.count} AS first`;
  return Number(rows[0]!.first);
}

/** Formats a number pattern such as `{BRANCH}/{YEAR}/{SEQ}` (FR-ADM-04). */
export function formatSequence(
  pattern: string,
  vars: { branch: string; year: string; seq: number; pad?: number },
): string {
  return pattern
    .replaceAll('{BRANCH}', vars.branch)
    .replaceAll('{YEAR}', vars.year)
    .replaceAll('{SEQ}', String(vars.seq).padStart(vars.pad ?? 4, '0'));
}

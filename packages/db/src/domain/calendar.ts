import type { Tx } from '../context';

/** Working-day rules (FR-TEN-04): holidays and weekly offs, with working Saturdays overriding. */
export async function isWorkingDay(tx: Tx, branchId: string, date: Date, weeklyOffDays: number[]): Promise<boolean> {
  const entries = await tx.holiday.findMany({ where: { branchId, date } });
  if (entries.some((h) => h.type === 'holiday')) return false;
  if (entries.some((h) => h.type === 'working_saturday')) return true;
  return !weeklyOffDays.includes(date.getUTCDay());
}

import { Injectable } from '@nestjs/common';
import { isoDate, parseIsoDate, resolveSetting, splitToLedgers, type TallySettings, tallyMastersXml, tallyVouchersXml, todayIn, zTallySettings } from '@smartschool/contracts';
import { settingLayers } from '@smartschool/db';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError } from '../../common/errors/app-error';
import { SettingsService } from '../settings/settings.service';

const n = (v: bigint | number | null | undefined) => Number(v ?? 0);
const MAX_DAYS = 93;

/** FR-FEE-13 daily collections as Tally Prime receipt vouchers, plus a one-time ledger masters file. */
@Injectable()
export class TallyService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly settings: SettingsService) {}

  async config(p: Principal): Promise<TallySettings & { heads: Array<{ code: string; name: string; ledger: string }> }> {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const cfg = zTallySettings.parse(resolveSetting('fees.tally', await settingLayers(tx, p.organizationId, branchId)));
    const heads = await tx.feeHead.findMany({ where: { branchId }, orderBy: { code: 'asc' } });
    return { ...cfg, heads: heads.map((h) => ({ code: h.code, name: h.name, ledger: cfg.headLedgers[h.code] ?? h.name })) };
  }

  async saveConfig(p: Principal, input: TallySettings) {
    await this.settings.set(p, 'branch', 'fees.tally', input);
    return this.config(p);
  }

  private range(from?: string, to?: string) {
    const end = to && /^\d{4}-\d{2}-\d{2}$/.test(to) ? parseIsoDate(to) : todayIn();
    const start = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? parseIsoDate(from) : end;
    if (start > end) throw new AppError('VALIDATION_FAILED', { reason: 'from_after_to' });
    if ((end.getTime() - start.getTime()) / 86_400_000 > MAX_DAYS) throw new AppError('VALIDATION_FAILED', { reason: 'range_too_long' });
    return { start, end };
  }

  /** Successful payments received in the range (by received date); cancelled receipts are left out. */
  async vouchers(p: Principal, from?: string, to?: string) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const { start, end } = this.range(from, to);
    const cfg = await this.config(p);
    const payments = await tx.payment.findMany({
      where: { branchId, status: 'success', receivedOn: { gte: start, lte: end }, receipt: { cancelledAt: null } },
      include: { receipt: true, allocations: { where: { reversedAt: null }, include: { invoice: { include: { lines: true } } } } },
      orderBy: [{ receivedOn: 'asc' }, { createdAt: 'asc' }],
    });
    const heads = await tx.feeHead.findMany({ where: { branchId } });
    const ledgerOf = (headId: string | null, name: string) => {
      const h = heads.find((x) => x.id === headId);
      return h ? (cfg.headLedgers[h.code] ?? h.name) : name;
    };
    const students = await tx.student.findMany({ where: { id: { in: payments.map((x) => x.studentId) } }, select: { id: true, firstName: true, lastName: true, admissionNo: true } });
    const vouchers = payments.map((pay) => {
      const credits = splitToLedgers(pay.allocations.map((a) => ({ amount: n(a.amount), lines: a.invoice.lines.map((l) => ({ ledger: ledgerOf(l.headId, l.name), net: n(l.amount) - n(l.concession) })) })));
      const allocated = credits.reduce((t, c) => t + c.amount, 0);
      // Unallocated money (advance) stays visible as its own ledger line so the voucher balances.
      if (n(pay.amount) > allocated) credits.push({ ledger: 'Advance Fees', amount: n(pay.amount) - allocated });
      const st = students.find((x) => x.id === pay.studentId);
      const debitLedger = pay.mode === 'cash' ? cfg.cashLedger : pay.mode === 'online' ? cfg.gatewayLedger : cfg.bankLedger;
      return {
        date: isoDate(pay.receivedOn!), number: pay.receipt?.number ?? pay.id.slice(0, 8), debitLedger, credits,
        narration: `Fee receipt ${pay.receipt?.number ?? ''} · ${st ? [st.firstName, st.lastName].filter(Boolean).join(' ') : ''} (${st?.admissionNo ?? ''}) · ${pay.mode}${pay.reference ? ` ${pay.reference}` : ''}`,
      };
    });
    const total = vouchers.reduce((t, v) => t + v.credits.reduce((a, c) => a + c.amount, 0), 0);
    await this.audit.record({ action: 'tally.export', entityType: 'branch', entityId: branchId, after: { from: isoDate(start), to: isoDate(end), vouchers: vouchers.length, total } });
    return { xml: tallyVouchersXml(cfg.company, vouchers), count: vouchers.length, total, from: isoDate(start), to: isoDate(end) };
  }

  async masters(p: Principal) {
    const cfg = await this.config(p);
    const ledgers = [...new Set([...cfg.heads.map((h) => h.ledger), 'Advance Fees'])].map((name) => ({ name, parent: cfg.incomeGroup }));
    ledgers.push({ name: cfg.gatewayLedger, parent: 'Bank Accounts' });
    return tallyMastersXml(cfg.company, ledgers);
  }

  /** Preview of what an export would contain, for the page. */
  async summary(p: Principal, from?: string, to?: string) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const { start, end } = this.range(from, to);
    const rows = await tx.payment.groupBy({ by: ['mode'], where: { branchId, status: 'success', receivedOn: { gte: start, lte: end }, receipt: { cancelledAt: null } }, _sum: { amount: true }, _count: true });
    return { from: isoDate(start), to: isoDate(end), byMode: rows.map((r) => ({ mode: r.mode, count: r._count, amount: n(r._sum.amount) })), total: rows.reduce((t, r) => t + n(r._sum.amount), 0) };
  }
}

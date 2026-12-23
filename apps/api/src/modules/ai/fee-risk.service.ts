import { Injectable } from '@nestjs/common';
import { feeRisk, type FeeHistory, isoDate, todayIn } from '@smartschool/contracts';
import { requireBranch } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';

const n = (v: bigint | number | null | undefined) => Number(v ?? 0);
const DAY = 86_400_000;

/** FR-AI-03 who is likely to miss the next instalment, with the reasons. Suggests a reminder or a call; never acts. */
@Injectable()
export class FeeRiskService {
  constructor(private readonly db: Db) {}

  async list(p: Principal, minLevel: 'medium' | 'high' = 'medium') {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId } });
    const today = todayIn(branch.timezone);
    const year = await tx.academicYear.findFirst({ where: { branchId, isCurrent: true } });
    if (!year) return { asOf: isoDate(today), students: [] };
    const invoices = await tx.invoice.findMany({
      where: { branchId, academicYearId: year.id, status: { not: 'cancelled' }, dueOn: { lte: new Date(today.getTime() + 45 * DAY) } },
      select: { id: true, studentId: true, dueOn: true, balance: true, total: true, allocations: { where: { reversedAt: null }, select: { payment: { select: { receivedOn: true } } } } },
    });
    const bounced = await tx.payment.groupBy({ by: ['studentId'], where: { branchId, status: 'bounced' }, _count: { _all: true } });
    const by = new Map<string, FeeHistory>();
    for (const inv of invoices) {
      const h = by.get(inv.studentId) ?? { pastDue: 0, paidLate: 0, avgDaysLate: 0, overdueAmount: 0, oldestOverdueDays: 0, bouncedCheques: 0, upcomingAmount: 0 };
      if (inv.dueOn < today) {
        h.pastDue++;
        const paidOn = inv.allocations.map((a) => a.payment.receivedOn).filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0];
        const settled = n(inv.balance) === 0;
        const late = !settled || (paidOn && paidOn > inv.dueOn);
        if (late) {
          h.paidLate++;
          const days = Math.round(((settled && paidOn ? paidOn : today).getTime() - inv.dueOn.getTime()) / DAY);
          h.avgDaysLate = Math.round((h.avgDaysLate * (h.paidLate - 1) + days) / h.paidLate);
        }
        if (!settled) {
          h.overdueAmount += n(inv.balance);
          h.oldestOverdueDays = Math.max(h.oldestOverdueDays, Math.round((today.getTime() - inv.dueOn.getTime()) / DAY));
        }
      } else if (n(inv.balance) > 0) h.upcomingAmount += n(inv.balance);
      by.set(inv.studentId, h);
    }
    for (const b of bounced) {
      const h = by.get(b.studentId);
      if (h) h.bouncedCheques = b._count._all;
    }
    const scored = [...by].map(([studentId, h]) => ({ studentId, history: h, risk: feeRisk(h) })).filter((x) => (minLevel === 'high' ? x.risk.level === 'high' : x.risk.level !== 'low') && (x.history.upcomingAmount > 0 || x.history.overdueAmount > 0));
    const students = await tx.student.findMany({
      where: { id: { in: scored.map((x) => x.studentId) }, status: 'active' },
      select: { id: true, firstName: true, lastName: true, admissionNo: true, enrolments: { where: { status: 'active', academicYearId: year.id }, select: { section: { select: { name: true, class: { select: { name: true } } } } }, take: 1 } },
    });
    return {
      asOf: isoDate(today),
      students: scored
        .flatMap((x) => {
          const s = students.find((y) => y.id === x.studentId);
          if (!s) return [];
          const sec = s.enrolments[0]?.section;
          return [{ studentId: s.id, name: [s.firstName, s.lastName].filter(Boolean).join(' '), admissionNo: s.admissionNo, section: sec ? `${sec.class.name}-${sec.name}` : null, ...x.risk, overdue: x.history.overdueAmount, upcoming: x.history.upcomingAmount }];
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, 300),
    };
  }
}

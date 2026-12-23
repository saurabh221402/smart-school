'use client';

import { Badge, Button, Card, Skeleton } from '@smartschool/ui';
import { Printer } from 'lucide-react';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { QueryState } from '@/components/query-state';
import { inr } from '@/lib/fees';
import { useScopedQuery } from '@/lib/query';

interface Slip {
  id: string; number: string | null; month: string; status: 'draft' | 'locked'; school: string; branch: string;
  staff: { name: string; employeeCode: string; designation: string | null; department: string | null; bankLast4: string | null };
  daysInMonth: number; lopDays: number; lines: Array<{ code: string; name: string; kind: 'earning' | 'deduction'; amount: number }>;
  gross: number; deductions: number; net: number; note: string | null;
}

const month = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** FR-PAY-03 printable payslip (print → save as PDF). */
export default function PayslipPage() {
  const t = useTranslations();
  const { id } = useParams<{ id: string }>();
  const q = useScopedQuery<Slip>(['payslip', id], `/payroll/payslips/${id}`);
  const s = q.data;
  const rows = (kind: 'earning' | 'deduction') => s?.lines.filter((l) => l.kind === kind) ?? [];
  return (
    <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-96" />}>
      <div className="mb-4 flex justify-end print:hidden"><Button variant="secondary" onClick={() => window.print()}><Printer />{t('attendance.print')}</Button></div>
      {s ? (
        <Card className="mx-auto max-w-3xl p-5 print:border-0 print:shadow-none sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
            <div>
              <p className="text-lg font-semibold">{s.school}</p>
              <p className="text-sm text-muted">{s.branch}</p>
            </div>
            <div className="text-right">
              <p className="font-semibold">{t('payslips.slipFor', { month: month(s.month) })}</p>
              <p className="text-xs text-muted">{s.number ?? t('payslips.draft')}</p>
              {s.status === 'draft' ? <Badge tone="warn" className="mt-1">{t('payslips.draft')}</Badge> : null}
            </div>
          </div>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 py-4 text-sm sm:grid-cols-3">
            <div><dt className="text-xs text-muted">{t('payslips.name')}</dt><dd className="font-medium">{s.staff.name}</dd></div>
            <div><dt className="text-xs text-muted">{t('payslips.code')}</dt><dd>{s.staff.employeeCode}</dd></div>
            <div><dt className="text-xs text-muted">{t('payslips.designation')}</dt><dd>{s.staff.designation ?? '–'}</dd></div>
            <div><dt className="text-xs text-muted">{t('payslips.paidDays')}</dt><dd>{`${s.daysInMonth - s.lopDays} / ${s.daysInMonth}`}</dd></div>
            <div><dt className="text-xs text-muted">{t('payslips.lop')}</dt><dd>{s.lopDays}</dd></div>
            <div><dt className="text-xs text-muted">{t('payslips.bank')}</dt><dd>{s.staff.bankLast4 ? `•••• ${s.staff.bankLast4}` : '–'}</dd></div>
          </dl>
          <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
            {(['earning', 'deduction'] as const).map((kind) => (
              <table key={kind} className="w-full self-start text-sm">
                <thead><tr><th className="pb-2 text-left font-medium">{t(`payslips.${kind}s`)}</th><th className="pb-2 text-right font-medium">{t('payslips.amount')}</th></tr></thead>
                <tbody>
                  {rows(kind).map((l) => <tr key={l.code}><td className="py-1">{l.name}</td><td className="py-1 text-right tabular-nums">{inr(l.amount)}</td></tr>)}
                  <tr className="border-t border-border font-medium"><td className="pt-2">{t(kind === 'earning' ? 'payslips.totalEarnings' : 'payslips.totalDeductions')}</td><td className="pt-2 text-right tabular-nums">{inr(kind === 'earning' ? s.gross : s.deductions)}</td></tr>
                </tbody>
              </table>
            ))}
          </div>
          <div className="mt-5 flex items-center justify-between rounded-md bg-surface-2 p-4">
            <span className="font-medium">{t('payslips.netPay')}</span>
            <span className="text-xl font-semibold tabular-nums">{inr(s.net)}</span>
          </div>
          {s.note ? <p className="mt-3 text-xs text-muted">{s.note}</p> : null}
          <p className="mt-6 text-center text-xs text-muted">{t('payslips.computerGenerated')}</p>
        </Card>
      ) : null}
    </QueryState>
  );
}

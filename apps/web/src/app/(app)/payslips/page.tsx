'use client';

import { Card, EmptyState, PageHeader, Skeleton } from '@smartschool/ui';
import { FileText } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { QueryState } from '@/components/query-state';
import { inr } from '@/lib/fees';
import { useScopedQuery } from '@/lib/query';

interface Mine { id: string; month: string; number: string | null; net: number; gross: number; deductions: number }

const monthLabel = (m: string, locale = 'en-IN') => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** FR-PAY-03 my payslips. */
export default function PayslipsPage() {
  const t = useTranslations();
  const q = useScopedQuery<Mine[]>(['payslips-mine'], '/payroll/payslips/mine');
  return (
    <>
      <PageHeader title={t('payslips.title')} description={t('payslips.description')} />
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-40" />}>
        {q.data?.length === 0 ? <EmptyState icon={<FileText />} title={t('payslips.none')} /> : null}
        <ul className="grid gap-2">
          {q.data?.map((s) => (
            <li key={s.id}>
              <Link href={`/payslips/${s.id}`}>
                <Card className="flex items-center gap-3 p-4 hover:bg-surface-2">
                  <FileText className="size-5 text-muted" />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{monthLabel(s.month)}</p>
                    <p className="text-xs text-muted">{s.number}</p>
                  </div>
                  <p className="font-semibold tabular-nums">{inr(s.net)}</p>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      </QueryState>
    </>
  );
}

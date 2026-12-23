'use client';

import { Badge, Button, EmptyState, Input, PageHeader, Skeleton } from '@smartschool/ui';
import { BarChart3, CheckCircle2, ChevronRight, ClipboardCheck, Clock } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { QueryState } from '@/components/query-state';
import { can } from '@/lib/nav';
import { todayIso } from '@/lib/people-types';
import { useScopedQuery } from '@/lib/query';
import type { SectionStatus } from '@/lib/attendance-types';
import { useShellContext } from '@/lib/use-context';


/** FR-ATT-01 entry: the sections this person marks (teacher) or oversees (principal/office). */
export default function AttendancePage() {
  const t = useTranslations();
  const ctx = useShellContext();
  const [date, setDate] = useState(todayIso());
  const q = useScopedQuery<{ date: string; mode?: string; sections: SectionStatus[] }>(['attendance-sections', date], ctx.data?.branchId ? `/attendance/sections?date=${date}` : null);
  // FR-ATT-00 period-wise: a teacher's own periods for the day come first.
  const mine = useScopedQuery<{ periods: Array<{ sectionId: string; section: string; slot: string; period: string; time: string; subject: string | null; cover: boolean; marked: boolean }> }>(['my-periods', date], q.data?.mode === 'period_wise' && can(ctx.data, 'attendance.mark') ? `/attendance/my-periods?date=${date}` : null);
  const sections = q.data?.sections ?? [];
  const pending = sections.filter((s) => !s.marked).length;

  return (
    <>
      <PageHeader
        title={t('nav.attendance')}
        description={sections.length ? t('attendance.summary', { marked: sections.length - pending, total: sections.length }) : undefined}
        actions={
          <>
            <Input type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value || todayIso())} aria-label={t('school.date')} className="w-40" />
            {can(ctx.data, 'reports.view') ? <Button asChild variant="secondary"><Link href="/attendance/reports"><BarChart3 />{t('attendance.reports')}</Link></Button> : null}
          </>
        }
      />
      {!ctx.data?.branchId && !ctx.isLoading ? <EmptyState title={t('school.pickBranch')} /> : null}
      {mine.data?.periods.length ? (
        <section className="mb-5">
          <h2 className="mb-2 text-sm font-semibold">{t('attendance.myPeriods')}</h2>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {mine.data.periods.map((x) => (
              <li key={`${x.sectionId}${x.slot}`}>
                <Link href={`/attendance/${x.sectionId}?date=${date}&slot=${x.slot}`} className={`flex items-center gap-3 rounded-lg border bg-surface p-3 hover:border-brand/50 ${x.marked ? 'border-border' : 'border-warning/50'}`}>
                  <span className={`grid size-10 place-items-center rounded-xl text-xs font-semibold ${x.marked ? 'bg-success-soft text-success' : 'bg-warning-soft text-warning'}`}>{x.period}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{`${x.section}${x.subject ? ` · ${x.subject}` : ''}`}</span>
                    <span className="block text-xs text-muted">{`${x.time}${x.cover ? ` · ${t('attendance.cover')}` : ''}`}</span>
                  </span>
                  {x.marked ? <CheckCircle2 className="size-4 text-success" /> : <ChevronRight className="size-4 text-muted" />}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <QueryState isLoading={q.isLoading} error={q.error} retry={() => void q.refetch()} skeleton={<Skeleton className="h-64" />}>
        {ctx.data?.branchId && sections.length === 0 ? <EmptyState icon={<ClipboardCheck />} title={t('attendance.noSections')} /> : null}
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {sections.map((s) => (
            <li key={s.sectionId}>
              <Link
                href={`/attendance/${s.sectionId}?date=${date}`}
                className={`flex items-center gap-3 rounded-lg border bg-surface p-4 transition-colors hover:border-brand/50 ${s.marked ? 'border-border' : 'border-warning/50'}`}
              >
                <span className={`grid size-11 place-items-center rounded-xl text-sm font-semibold ${s.marked ? 'bg-success-soft text-success' : 'bg-warning-soft text-warning'}`}>
                  {s.marked ? <CheckCircle2 className="size-5" /> : <Clock className="size-5" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-semibold">{s.marked ? s.label : t('attendance.markSection', { section: s.label })}</span>
                  <span className="block text-xs text-muted">
                    {s.marked ? t('attendance.markedCounts', { absent: s.counts.absent, present: s.counts.present + s.counts.late, total: s.students }) : t('attendance.studentsCount', { n: s.students })}
                  </span>
                </span>
                {s.marked && s.pct !== null ? <Badge tone={s.pct >= 90 ? 'good' : s.pct >= 75 ? 'warn' : 'bad'}>{`${s.pct}%`}</Badge> : <ChevronRight className="size-4 text-muted" />}
              </Link>
            </li>
          ))}
        </ul>
      </QueryState>
    </>
  );
}

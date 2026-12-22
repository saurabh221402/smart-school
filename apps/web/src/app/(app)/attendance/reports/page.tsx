'use client';

import { Badge, Button, Card, CardBody, CardHeader, DataList, EmptyState, Input, PageHeader, Select, Skeleton } from '@smartschool/ui';
import { ArrowLeft, Printer } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { QueryState } from '@/components/query-state';
import { todayIso } from '@/lib/people-types';
import { useScopedQuery } from '@/lib/query';
import type { SectionStatus } from '@/lib/attendance-types';

interface Daily { date: string; sections: SectionStatus[]; totals: SectionStatus['counts']; pct: number | null; marked: number; total: number }
interface Register { section: string; month: string; days: string[]; holidays: Array<{ date: string; name: string }>; students: Array<{ id: string; rollNo: number | null; name: string; cells: Array<string | null>; pct: number | null }> }
interface Chronic { threshold: number; students: Array<{ id: string; name: string; section: string | null; pct: number; days: number }> }

const CODE: Record<string, string> = { present: 'P', absent: 'A', late: 'L', half_day: 'H', on_leave: 'LV' };

/** FR-ATT-06 reports: daily summary, monthly register (printable), chronic absentees. */
export default function AttendanceReportsPage() {
  const t = useTranslations();
  const [tab, setTab] = useState<'daily' | 'register' | 'chronic'>('daily');
  return (
    <>
      <Link href="/attendance" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-foreground print:hidden"><ArrowLeft className="size-4" />{t('nav.attendance')}</Link>
      <PageHeader title={t('attendance.reports')} />
      <div role="tablist" className="mb-4 inline-flex rounded-lg border border-border bg-surface p-1 print:hidden">
        {(['daily', 'register', 'chronic'] as const).map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`rounded-md px-4 py-1.5 text-sm font-medium ${tab === k ? 'bg-brand-soft text-brand' : 'text-muted'}`}>{t(`attendance.tabs.${k}`)}</button>
        ))}
      </div>
      {tab === 'daily' ? <DailyReport /> : tab === 'register' ? <RegisterReport /> : <ChronicReport />}
    </>
  );
}

function DailyReport() {
  const t = useTranslations();
  const [date, setDate] = useState(todayIso());
  const q = useScopedQuery<Daily>(['att-daily', date], `/attendance/reports/daily?date=${date}`);
  return (
    <div className="grid gap-4">
      <Input type="date" className="w-44" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value || todayIso())} aria-label={t('school.date')} />
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
        {q.data ? (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Card className="p-4"><p className="text-sm text-muted">{t('dashboard.tiles.attendanceToday')}</p><p className="mt-1 text-2xl font-semibold">{q.data.pct === null ? '–' : `${q.data.pct}%`}</p></Card>
              <Card className="p-4"><p className="text-sm text-muted">{t('attendance.sectionsMarked')}</p><p className="mt-1 text-2xl font-semibold">{`${q.data.marked}/${q.data.total}`}</p></Card>
              <Card className="p-4"><p className="text-sm text-muted">{t('attendance.status.absent')}</p><p className="mt-1 text-2xl font-semibold text-danger">{q.data.totals.absent}</p></Card>
              <Card className="p-4"><p className="text-sm text-muted">{t('attendance.status.on_leave')}</p><p className="mt-1 text-2xl font-semibold">{q.data.totals.on_leave}</p></Card>
            </div>
            <DataList
              rows={q.data.sections}
              rowKey={(s) => s.sectionId}
              columns={[
                { key: 's', header: t('students.classSection'), cell: (s) => s.label },
                { key: 'm', header: t('students.status'), cell: (s) => (s.marked ? <Badge tone="good">{t('attendance.marked')}</Badge> : <Badge tone="warn">{t('attendance.notMarked')}</Badge>) },
                { key: 'a', header: t('attendance.status.absent'), align: 'right', cell: (s) => (s.marked ? s.counts.absent : '–') },
                { key: 'p', header: '%', align: 'right', cell: (s) => (s.pct === null ? '–' : `${s.pct}%`) },
              ]}
            />
          </>
        ) : null}
      </QueryState>
    </div>
  );
}

function RegisterReport() {
  const t = useTranslations();
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const sections = useScopedQuery<{ sections: SectionStatus[] }>(['attendance-sections', 'all'], '/attendance/sections');
  const [sectionId, setSectionId] = useState('');
  const q = useScopedQuery<Register>(['att-register', sectionId, month], sectionId ? `/attendance/reports/register?sectionId=${sectionId}&month=${month}` : null);
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap gap-2 print:hidden">
        <Select className="w-48" value={sectionId} onChange={(e) => setSectionId(e.target.value)} aria-label={t('students.section')}>
          <option value="">{t('students.chooseSection')}</option>
          {(sections.data?.sections ?? []).map((s) => <option key={s.sectionId} value={s.sectionId}>{s.label}</option>)}
        </Select>
        <Input type="month" className="w-44" value={month} onChange={(e) => setMonth(e.target.value)} aria-label={t('attendance.month')} />
        {q.data ? <Button variant="secondary" onClick={() => window.print()}><Printer />{t('attendance.print')}</Button> : null}
      </div>
      {!sectionId ? <EmptyState title={t('attendance.pickSection')} /> : null}
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
        {q.data ? (
          <Card className="overflow-x-auto">
            <CardHeader title={`${q.data.section} · ${q.data.month}`} />
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-surface-2">
                  <th className="sticky left-0 bg-surface-2 px-2 py-1 text-left">{t('students.name')}</th>
                  {q.data.days.map((d) => <th key={d} className="px-1 py-1 font-mono">{d.slice(8)}</th>)}
                  <th className="px-2 py-1 text-right">%</th>
                </tr>
              </thead>
              <tbody>
                {q.data.students.map((s) => (
                  <tr key={s.id} className="border-t border-border">
                    <td className="sticky left-0 whitespace-nowrap bg-surface px-2 py-1">{`${s.rollNo ?? ''} ${s.name}`}</td>
                    {s.cells.map((c, i) => <td key={i} className={`px-1 py-1 text-center font-mono ${c === 'absent' ? 'font-semibold text-danger' : c && c !== 'present' ? 'text-warning' : 'text-muted'}`}>{c ? CODE[c] : ''}</td>)}
                    <td className="px-2 py-1 text-right tabular-nums">{s.pct ?? '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <CardBody><p className="text-xs text-muted">{t('attendance.legend')}</p></CardBody>
          </Card>
        ) : null}
      </QueryState>
    </div>
  );
}

function ChronicReport() {
  const t = useTranslations();
  const q = useScopedQuery<Chronic>(['att-chronic'], '/attendance/reports/chronic');
  return (
    <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
      {q.data ? (
        <Card>
          <CardHeader title={t('attendance.chronicTitle', { pct: q.data.threshold })} />
          <CardBody>
            <DataList
              rows={q.data.students}
              rowKey={(s) => s.id}
              empty={<EmptyState title={t('attendance.noChronic')} />}
              columns={[
                { key: 'n', header: t('students.name'), cell: (s) => <Link className="font-medium text-brand hover:underline" href={`/students/${s.id}`}>{s.name}</Link> },
                { key: 's', header: t('students.classSection'), cell: (s) => s.section ?? '–' },
                { key: 'd', header: t('attendance.days'), align: 'right', cell: (s) => s.days },
                { key: 'p', header: '%', align: 'right', cell: (s) => <Badge tone="bad">{`${s.pct}%`}</Badge> },
              ]}
            />
          </CardBody>
        </Card>
      ) : null}
    </QueryState>
  );
}

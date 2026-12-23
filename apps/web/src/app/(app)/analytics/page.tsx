'use client';

import { Badge, Button, Card, CardBody, CardHeader, EmptyState, Field, Input, PageHeader, Select, Skeleton, StatTile, toast } from '@smartschool/ui';
import { AlertTriangle, ArrowDownUp, Download } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { apiDownload } from '@/lib/api';
import { inr, inrCompact } from '@/lib/fees';
import { AiInsights } from '@/components/ai-insights';
import { aiOn, scopeOf } from '@/lib/nav';
import type { ClassesResponse } from '@/lib/people-types';
import { todayIso } from '@/lib/people-types';
import { useScopedQuery } from '@/lib/query';
import { useShellContext } from '@/lib/use-context';

type Tab = 'trends' | 'branches' | 'risk';
const RANK = { S: 0, A: 1, B: 2, O: 3 } as const;

export default function AnalyticsPage() {
  const t = useTranslations();
  const ctx = useShellContext().data;
  const reports = scopeOf(ctx, 'reports.view');
  const tabs: Tab[] = [
    ...(reports && RANK[reports] >= RANK.B ? (['trends'] as const) : []),
    ...(reports === 'O' && ctx?.entitlements.includes('branch_comparison') ? (['branches'] as const) : []),
    'risk',
  ];
  const [tab, setTab] = useState<Tab | null>(null);
  const active = tab ?? tabs[0]!;
  if (!ctx) return <Skeleton className="h-64" />;
  return (
    <>
      <PageHeader title={t('analytics.title')} description={t('analytics.description')} />
      {tabs.length > 1 ? (
        <div role="tablist" className="mb-4 flex gap-1 rounded-lg bg-surface-2 p-1 text-sm">
          {tabs.map((k) => <button key={k} role="tab" type="button" aria-selected={active === k} onClick={() => setTab(k)} className={`flex-1 rounded-md px-3 py-2 ${active === k ? 'bg-surface font-medium shadow-sm' : 'text-muted'}`}>{t(`analytics.tabs.${k}`)}</button>)}
        </div>
      ) : null}
      {active === 'trends' ? <Trends /> : active === 'branches' ? <Branches /> : <Risk />}
    </>
  );
}

// ───────────── FR-DSH-07 ─────────────

interface Chairman {
  series: Array<{ key: string; attendance: number | null; collection: number | null; admissions: number; overdue: number | null }>;
  ageing: Record<'0_30' | '31_60' | '61_90' | '90_plus', number> | null;
  funnel: Array<{ stage: string; count: number }>;
  results: { byClass: Array<{ className: string; term: string; average: number | null; students: number }>; bySubject: Array<{ name: string; average: number | null }> } | null;
  teachers: Array<{ membershipId: string; name: string; attendanceMarked: number; onTimePct: number | null; homework: number; marksSubmitted: number }> | null;
}

function Bars({ data, label, format, href, fixedMax }: { data: Array<{ key: string; value: number | null }>; label: string; format: (n: number) => string; href?: string; fixedMax?: number }) {
  const max = fixedMax ?? Math.max(1, ...data.map((d) => d.value ?? 0));
  const body = (
    <div className="flex h-32 items-end gap-1" role="img" aria-label={label}>
      {data.map((d) => (
        <div key={d.key} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={`${d.key}: ${d.value === null ? '–' : format(d.value)}`}>
          <span className="w-full rounded-t bg-brand/80" style={{ height: `${((d.value ?? 0) / max) * 100}%`, minHeight: d.value ? 2 : 0 }} />
          <span className="text-[9px] text-muted">{d.key.length === 7 ? d.key.slice(5) : d.key.slice(8)}</span>
        </div>
      ))}
    </div>
  );
  return (
    <Card>
      <CardHeader title={label} action={href ? <Link href={href} className="text-xs text-brand hover:underline">{'→'}</Link> : undefined} />
      <CardBody>{body}</CardBody>
    </Card>
  );
}

function Trends() {
  const t = useTranslations();
  const ctx = useShellContext().data;
  const [period, setPeriod] = useState<'weeks' | 'months'>('months');
  const q = useScopedQuery<Chairman>(['analytics-chairman', period], `/analytics/chairman?period=${period}`);
  const d = q.data;
  return (
    <div className="grid gap-4">
      {aiOn(ctx, 'ai.ask') ? <AiInsights /> : null}
      <div className="flex gap-2">{(['weeks', 'months'] as const).map((k) => <Button key={k} size="sm" variant={period === k ? 'primary' : 'secondary'} onClick={() => setPeriod(k)}>{t(`analytics.period.${k}`)}</Button>)}</div>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-96" />}>
        {d ? (
          <>
            <div className="grid gap-4 lg:grid-cols-2">
              {d.series.some((x) => x.collection !== null) ? <Bars label={t('analytics.collection')} href="/fees/reports" format={inr} data={d.series.map((x) => ({ key: x.key, value: x.collection }))} /> : null}
              <Bars label={t('analytics.attendance')} fixedMax={100} href="/attendance/reports" format={(n) => `${n.toFixed(1)}%`} data={d.series.map((x) => ({ key: x.key, value: x.attendance }))} />
              <Bars label={t('analytics.admissions')} href="/students" format={(n) => String(n)} data={d.series.map((x) => ({ key: x.key, value: x.admissions }))} />
              {d.series.some((x) => x.overdue !== null) ? <Bars label={t('analytics.overdue')} href="/fees/reports" format={inr} data={d.series.map((x) => ({ key: x.key, value: x.overdue }))} /> : null}
            </div>
            {d.ageing ? (
              <Card>
                <CardHeader title={t('analytics.ageing')} action={<Link href="/fees/reports" className="text-xs text-brand hover:underline">{t('analytics.seeList')}</Link>} />
                <CardBody className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {(['0_30', '31_60', '61_90', '90_plus'] as const).map((k) => <StatTile key={k} label={t(`analytics.buckets.${k}`)} value={inrCompact(d.ageing![k])} tone={k === '90_plus' && d.ageing![k] ? 'bad' : 'neutral'} />)}
                </CardBody>
              </Card>
            ) : null}
            <Card>
              <CardHeader title={t('analytics.funnel')} action={<Link href="/enquiries" className="text-xs text-brand hover:underline">{t('analytics.seeList')}</Link>} />
              <CardBody className="grid gap-2">
                {d.funnel.map((f) => {
                  const max = Math.max(1, ...d.funnel.map((x) => x.count));
                  return (
                    <div key={f.stage} className="grid grid-cols-[8rem_1fr_3rem] items-center gap-2 text-sm">
                      <span className="text-muted">{t(`enquiries.stages.${f.stage as 'enquiry'}`)}</span>
                      <span className="h-3 rounded-full bg-surface-2"><span className="block h-full rounded-full bg-brand" style={{ width: `${(f.count / max) * 100}%` }} /></span>
                      <span className="text-right tabular-nums">{f.count}</span>
                    </div>
                  );
                })}
              </CardBody>
            </Card>
            {d.results ? (
              <div className="grid gap-4 lg:grid-cols-2">
                <Card>
                  <CardHeader title={t('analytics.resultsByClass')} action={<Link href="/results" className="text-xs text-brand hover:underline">{t('analytics.seeList')}</Link>} />
                  <CardBody>{d.results.byClass.length ? <ul className="grid gap-1 text-sm">{d.results.byClass.map((c) => <li key={c.className} className="flex justify-between"><span>{`${t('exams.class')} ${c.className} · ${c.term}`}</span><span className="tabular-nums">{c.average === null ? '–' : `${c.average}%`}</span></li>)}</ul> : <p className="text-sm text-muted">{t('results.noneYet')}</p>}</CardBody>
                </Card>
                <Card>
                  <CardHeader title={t('analytics.resultsBySubject')} />
                  <CardBody>{d.results.bySubject.length ? <ul className="grid gap-1 text-sm">{d.results.bySubject.map((c) => <li key={c.name} className="flex justify-between"><span>{c.name}</span><span className="tabular-nums">{c.average === null ? '–' : `${c.average}%`}</span></li>)}</ul> : <p className="text-sm text-muted">{t('results.noneYet')}</p>}</CardBody>
                </Card>
              </div>
            ) : null}
            {d.teachers ? (
              <Card>
                <CardHeader title={t('analytics.teachers')} description={t('analytics.teachersHint')} />
                <CardBody className="overflow-x-auto">
                  <table className="w-full min-w-[520px] text-sm">
                    <thead className="text-left text-xs text-muted"><tr><th className="py-1">{t('timetable.teacher')}</th><th className="py-1 text-right">{t('analytics.marked')}</th><th className="py-1 text-right">{t('analytics.onTime')}</th><th className="py-1 text-right">{t('nav.homework')}</th><th className="py-1 text-right">{t('analytics.sheets')}</th></tr></thead>
                    <tbody>
                      {d.teachers.map((x) => (
                        <tr key={x.membershipId} className="border-t border-border">
                          <td className="py-1.5">{x.name}</td>
                          <td className="py-1.5 text-right tabular-nums">{x.attendanceMarked}</td>
                          <td className={`py-1.5 text-right tabular-nums ${(x.onTimePct ?? 100) < 80 ? 'text-danger' : ''}`}>{x.onTimePct === null ? '–' : `${x.onTimePct}%`}</td>
                          <td className="py-1.5 text-right tabular-nums">{x.homework}</td>
                          <td className="py-1.5 text-right tabular-nums">{x.marksSubmitted}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </CardBody>
              </Card>
            ) : null}
          </>
        ) : null}
      </QueryState>
    </div>
  );
}

// ───────────── FR-DSH-05 ─────────────

interface Compare { branches: Array<{ branchId: string; name: string; collected: number; collectionRate: number | null; attendance: number | null; admissions: number; results: number | null; staffAbsence: number | null }> }
type SortKey = 'collected' | 'collectionRate' | 'attendance' | 'admissions' | 'results' | 'staffAbsence';

function Branches() {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const [from, setFrom] = useState(() => new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10));
  const [to, setTo] = useState(todayIso());
  const [sort, setSort] = useState<SortKey>('collectionRate');
  const q = useScopedQuery<Compare>(['analytics-branches', from, to], `/analytics/branches?from=${from}&to=${to}`);
  const rows = [...(q.data?.branches ?? [])].sort((a, b) => (b[sort] ?? -1) - (a[sort] ?? -1));
  const cols: Array<{ key: SortKey; label: string; fmt: (v: number | null) => string }> = [
    { key: 'collected', label: t('analytics.cols.collected'), fmt: (v) => inrCompact(v ?? 0) },
    { key: 'collectionRate', label: t('analytics.cols.collectionRate'), fmt: (v) => (v === null ? '–' : `${v}%`) },
    { key: 'attendance', label: t('analytics.cols.attendance'), fmt: (v) => (v === null ? '–' : `${v}%`) },
    { key: 'admissions', label: t('analytics.cols.admissions'), fmt: (v) => String(v ?? 0) },
    { key: 'results', label: t('analytics.cols.results'), fmt: (v) => (v === null ? '–' : `${v}%`) },
    { key: 'staffAbsence', label: t('analytics.cols.staffAbsence'), fmt: (v) => (v === null ? '–' : `${v}%`) },
  ];
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t('settingsPage.from')}><Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label={t('settingsPage.to')}><Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Field>
        <Button variant="secondary" onClick={() => void apiDownload(`/analytics/branches/xlsx?from=${from}&to=${to}`, 'branches.xlsx').catch((e: unknown) => toast.error(errorMessage(e)))}><Download />{t('results.excel')}</Button>
      </div>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-surface-2 text-left text-xs text-muted">
              <tr>
                <th className="px-3 py-2">{t('nav.branches')}</th>
                {cols.map((c) => <th key={c.key} className="px-3 py-2 text-right"><button type="button" onClick={() => setSort(c.key)} className={`inline-flex items-center gap-1 ${sort === c.key ? 'text-brand' : ''}`}>{c.label}<ArrowDownUp className="size-3" /></button></th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((b) => (
                <tr key={b.branchId} className="border-t border-border">
                  <td className="px-3 py-2 font-medium">{b.name}</td>
                  {cols.map((c) => <td key={c.key} className="px-3 py-2 text-right tabular-nums">{c.fmt(b[c.key])}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </QueryState>
    </div>
  );
}

// ───────────── FR-DSH-06 section risk ─────────────

interface RiskRows { section: string; students: Array<{ id: string; name: string; admissionNo: string; attendancePct: number | null; overdue: number | null; flags: string[]; risk: number }> }

function Risk() {
  const t = useTranslations();
  const classes = useScopedQuery<ClassesResponse>(['classes'], '/academics/classes', { retry: false });
  const sections = useScopedQuery<{ sections: Array<{ sectionId: string; label: string }> }>(['attendance-sections-for-risk'], '/attendance/sections');
  const options = classes.data
    ? classes.data.classes.flatMap((c) => c.sections.map((s) => ({ id: s.id, label: `${c.name}-${s.name}` })))
    : (sections.data?.sections ?? []).map((s) => ({ id: s.sectionId, label: s.label }));
  const [picked, setPicked] = useState<string | null>(null);
  const sectionId = picked ?? options[0]?.id ?? null;
  const q = useScopedQuery<RiskRows>(['section-risk', sectionId], sectionId ? `/analytics/sections/${sectionId}/risk` : null);
  return (
    <div className="grid gap-4">
      <div className="max-w-xs"><Field label={t('timetable.section')}><Select value={sectionId ?? ''} onChange={(e) => setPicked(e.target.value)}>{options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</Select></Field></div>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
        {q.data && q.data.students.every((s) => !s.risk) ? <EmptyState title={t('analytics.noRisk')} /> : null}
        <Card className="divide-y divide-border">
          {q.data?.students.filter((s) => s.risk > 0).map((s) => (
            <Link key={s.id} href={`/students/${s.id}`} className="flex flex-wrap items-center gap-2 p-3 hover:bg-surface-2">
              <AlertTriangle className={`size-4 ${s.risk >= 3 ? 'text-danger' : 'text-warning'}`} />
              <span className="min-w-0 flex-1 font-medium">{s.name}<span className="ml-2 text-xs text-muted">{s.admissionNo}</span></span>
              {s.flags.map((f) => <Badge key={f} tone="warn">{t(`analytics.flagShort.${f as 'attendance_low'}`)}</Badge>)}
              {s.attendancePct !== null ? <span className="w-14 text-right text-xs tabular-nums text-muted">{`${Math.round(s.attendancePct)}%`}</span> : null}
            </Link>
          ))}
        </Card>
      </QueryState>
    </div>
  );
}

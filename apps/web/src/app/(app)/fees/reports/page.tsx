'use client';

import { Badge, Button, Card, CardBody, CardHeader, DataList, EmptyState, Input, PageHeader, Skeleton } from '@smartschool/ui';
import { ArrowLeft, Download, Send } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { QueryState } from '@/components/query-state';
import { apiDownload } from '@/lib/api';
import { inr } from '@/lib/fees';
import { ddmmyyyy, todayIso } from '@/lib/people-types';
import { can } from '@/lib/nav';
import { useAction, useScopedQuery } from '@/lib/query';
import { useShellContext } from '@/lib/use-context';

interface Collection { total: number; count: number; byDay: Array<{ key: string; amount: number }>; byMode: Array<{ key: string; amount: number }>; byHead: Array<{ key: string; amount: number }> }
interface Outstanding { className: string; students: number; due: number; overdue: number }
interface Defaulters { summary: Array<{ bucket: string; students: number; amount: number }>; students: Array<{ id: string; name: string; admissionNo: string; section: string | null; guardian: string | null; mobile: string | null; overdue: number; oldestDueOn: string; daysOverdue: number; bucket: string }> }

/** FR-FEE-12 reports with Excel export; manual bulk reminder (FR-FEE-09). */
export default function FeeReportsPage() {
  const t = useTranslations();
  const [tab, setTab] = useState<'defaulters' | 'collection' | 'outstanding' | 'settlement' | 'risk'>('defaulters');
  const ctx = useShellContext().data;
  return (
    <>
      <Link href="/fees" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-foreground"><ArrowLeft className="size-4" />{t('fees.counter')}</Link>
      <PageHeader title={t('fees.reportsTitle')} />
      <div role="tablist" className="mb-4 inline-flex rounded-lg border border-border bg-surface p-1">
        {(['defaulters', 'collection', 'outstanding', ...(can(ctx, 'fees.configure') ? (['settlement'] as const) : []), ...(can(ctx, 'ai.fee_risk') && ctx?.entitlements.includes('ai') && !ctx.disabledModules.includes('ai') ? (['risk'] as const) : [])] as const).map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`rounded-md px-4 py-1.5 text-sm font-medium ${tab === k ? 'bg-brand-soft text-brand' : 'text-muted'}`}>{t(`fees.reportTabs.${k}`)}</button>
        ))}
      </div>
      {tab === 'defaulters' ? <DefaultersReport /> : tab === 'collection' ? <CollectionReport /> : tab === 'settlement' ? <SettlementReport /> : tab === 'risk' ? <RiskReport /> : <OutstandingReport />}
    </>
  );
}

function DefaultersReport() {
  const t = useTranslations();
  const [bucket, setBucket] = useState<string | null>(null);
  const q = useScopedQuery<Defaulters>(['fee-defaulters', bucket], `/fees/reports/defaulters${bucket ? `?bucket=${bucket}` : ''}`);
  const remind = useAction(() => ({ path: '/fees/reminders', method: 'POST', body: { scope: 'overdue' } }), { onSuccess: () => undefined, success: t('fees.remindersQueued') });
  return (
    <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-96" />}>
      {q.data ? (
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {q.data.summary.map((b) => (
              <button key={b.bucket} type="button" onClick={() => setBucket(bucket === b.bucket ? null : b.bucket)} className={`rounded-lg border p-4 text-left ${bucket === b.bucket ? 'border-brand bg-brand-soft' : 'border-border bg-surface'}`}>
                <p className="text-sm text-muted">{t(`fees.buckets.${b.bucket as '0_30'}`)}</p>
                <p className="mt-1 text-xl font-semibold tabular-nums">{inr(b.amount)}</p>
                <p className="text-xs text-muted">{t('attendance.studentsCount', { n: b.students })}</p>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => remind.mutate()} loading={remind.isPending}><Send />{t('fees.remindAll')}</Button>
            <Button variant="secondary" onClick={() => void apiDownload(`/fees/reports/defaulters/xlsx${bucket ? `?bucket=${bucket}` : ''}`, 'defaulters.xlsx')}><Download />{t('fees.exportExcel')}</Button>
          </div>
          <DataList
            rows={q.data.students}
            rowKey={(r) => r.id}
            empty={<EmptyState title={t('fees.noDefaulters')} />}
            columns={[
              { key: 'n', header: t('students.name'), cell: (r) => <Link href={`/fees?student=${r.id}`} className="font-medium text-brand hover:underline">{r.name}</Link> },
              { key: 'c', header: t('students.classSection'), cell: (r) => r.section ?? '–' },
              { key: 'g', header: t('students.guardian'), className: 'hidden lg:table-cell', cell: (r) => [r.guardian, r.mobile].filter(Boolean).join(' · ') },
              { key: 'd', header: t('fees.oldestDue'), cell: (r) => <span>{ddmmyyyy(r.oldestDueOn)} <Badge tone={r.daysOverdue > 60 ? 'bad' : 'warn'}>{t('fees.daysN', { n: r.daysOverdue })}</Badge></span> },
              { key: 'a', header: t('fees.overdue'), align: 'right', cell: (r) => <span className="font-semibold">{inr(r.overdue)}</span> },
            ]}
          />
        </div>
      ) : null}
    </QueryState>
  );
}

function CollectionReport() {
  const t = useTranslations();
  const [range, setRange] = useState({ from: `${todayIso().slice(0, 7)}-01`, to: todayIso() });
  const q = useScopedQuery<Collection>(['fee-collection', range.from, range.to], `/fees/reports/collection?from=${range.from}&to=${range.to}`);
  const max = Math.max(1, ...(q.data?.byDay ?? []).map((d) => d.amount));
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input type="date" className="w-40" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} aria-label={t('settingsPage.from')} />
        <Input type="date" className="w-40" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} aria-label={t('settingsPage.to')} />
        <Button variant="secondary" onClick={() => void apiDownload(`/fees/reports/collection/xlsx?from=${range.from}&to=${range.to}`, 'collection.xlsx')}><Download />{t('fees.exportExcel')}</Button>
      </div>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
        {q.data ? (
          <>
            <Card className="p-4"><p className="text-sm text-muted">{t('fees.collectedN', { n: q.data.count })}</p><p className="text-3xl font-semibold tabular-nums">{inr(q.data.total)}</p></Card>
            <Card>
              <CardHeader title={t('fees.byDay')} />
              <CardBody>
                <div className="flex h-40 items-end gap-1">
                  {q.data.byDay.map((d) => <div key={d.key} title={`${ddmmyyyy(d.key)}: ${inr(d.amount)}`} className="flex-1 rounded-t bg-brand/70" style={{ height: `${Math.max(3, (d.amount / max) * 100)}%` }} />)}
                </div>
              </CardBody>
            </Card>
            <div className="grid gap-4 md:grid-cols-2">
              {(['byMode', 'byHead'] as const).map((k) => (
                <Card key={k}>
                  <CardHeader title={t(`fees.${k}`)} />
                  <CardBody>
                    <ul className="grid gap-1 text-sm">
                      {q.data[k].map((r) => <li key={r.key} className="flex justify-between"><span>{k === 'byMode' ? t(`fees.modes.${r.key as 'cash'}`) : r.key}</span><span className="font-medium tabular-nums">{inr(r.amount)}</span></li>)}
                    </ul>
                  </CardBody>
                </Card>
              ))}
            </div>
          </>
        ) : null}
      </QueryState>
    </div>
  );
}

function OutstandingReport() {
  const t = useTranslations();
  const q = useScopedQuery<Outstanding[]>(['fee-outstanding'], '/fees/reports/outstanding');
  return (
    <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
      <DataList
        rows={q.data ?? []}
        rowKey={(r) => r.className}
        empty={<EmptyState title={t('fees.noDues')} />}
        columns={[
          { key: 'c', header: t('students.classSection'), cell: (r) => r.className },
          { key: 's', header: t('nav.students'), align: 'right', cell: (r) => r.students },
          { key: 'd', header: t('fees.dueTotal'), align: 'right', cell: (r) => inr(r.due) },
          { key: 'o', header: t('fees.overdue'), align: 'right', cell: (r) => <span className="text-danger">{inr(r.overdue)}</span> },
        ]}
      />
    </QueryState>
  );
}

interface Settlement { total: number; branches: Array<{ branchId: string; branch: string; code: string; settlesTo: string | null; payments: number; gross: number; gatewayFees: number; net: number }> }

/** FR-FEE-14 online collections per branch and the account each settles to. */
function SettlementReport() {
  const t = useTranslations();
  const [range, setRange] = useState({ from: `${todayIso().slice(0, 7)}-01`, to: todayIso() });
  const q = useScopedQuery<Settlement>(['fee-settlement', range.from, range.to], `/fees/reports/settlement?from=${range.from}&to=${range.to}`);
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input type="date" className="w-40" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} aria-label={t('settingsPage.from')} />
        <Input type="date" className="w-40" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} aria-label={t('settingsPage.to')} />
      </div>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-48" />}>
        <Card>
          <CardBody className="pt-4">
            <DataList
              rows={q.data?.branches ?? []}
              rowKey={(b) => b.branchId}
              columns={[
                { key: 'branch', header: t('school.branchName'), cell: (b) => b.branch },
                { key: 'to', header: t('school.settlesTo'), cell: (b) => <span className="font-mono text-xs">{b.settlesTo ?? t('school.mainAccount')}</span> },
                { key: 'n', header: t('fees.settlement.payments'), cell: (b) => String(b.payments) },
                { key: 'gross', header: t('fees.settlement.gross'), cell: (b) => inr(b.gross) },
                { key: 'fees', header: t('fees.settlement.gatewayFees'), cell: (b) => inr(b.gatewayFees) },
                { key: 'net', header: t('fees.settlement.net'), cell: (b) => inr(b.net) },
              ]}
            />
          </CardBody>
        </Card>
      </QueryState>
    </div>
  );
}

interface Risk { asOf: string; students: Array<{ studentId: string; name: string; admissionNo: string; section: string | null; score: number; level: 'high' | 'medium'; reasons: Array<{ key: string; value: number }>; suggestion: 'call' | 'reminder'; overdue: number; upcoming: number }> }

/** FR-AI-03 students likely to miss the next instalment, with the reasons; a suggestion only, never a penalty. */
function RiskReport() {
  const t = useTranslations();
  const q = useScopedQuery<Risk>(['fee-risk'], '/ai/fee-risk');
  const reason = (r: { key: string; value: number }) => (r.key === 'currently_overdue' ? t('feeRisk.reasons.currently_overdue', { amount: inr(r.value) }) : t(`feeRisk.reasons.${r.key as 'late_history'}`, { value: r.value }));
  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted">{t('feeRisk.help')}</p>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-48" />}>
        {q.data?.students.length === 0 ? <EmptyState title={t('feeRisk.none')} /> : null}
        <Card className="divide-y divide-border">
          {q.data?.students.map((s) => (
            <div key={s.studentId} className="flex flex-wrap items-center gap-2 p-3 text-sm">
              <div className="min-w-0 flex-1">
                <Link href={`/students/${s.studentId}`} className="font-medium hover:underline">{s.name}</Link>
                <p className="text-xs text-muted">{[s.admissionNo, s.section, ...s.reasons.map(reason)].filter(Boolean).join(' · ')}</p>
              </div>
              <Badge tone={s.level === 'high' ? 'bad' : 'warn'}>{t(`feeRisk.level.${s.level}`, { score: s.score })}</Badge>
              <Badge>{t(`feeRisk.suggest.${s.suggestion}`)}</Badge>
            </div>
          ))}
        </Card>
      </QueryState>
    </div>
  );
}

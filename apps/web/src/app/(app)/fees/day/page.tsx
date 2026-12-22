'use client';

import { Badge, Button, Card, CardBody, CardHeader, DataList, EmptyState, Field, Input, PageHeader, Skeleton } from '@smartschool/ui';
import { ArrowLeft, Lock } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { QueryState } from '@/components/query-state';
import { inr, toPaise } from '@/lib/fees';
import { ddmmyyyy, todayIso } from '@/lib/people-types';
import { useAction, useScopedQuery } from '@/lib/query';

interface PaymentRow { id: string; amount: number; mode: string; status: string; chequeStatus: string | null; chequeNo: string | null; receivedOn: string | null; student: { id: string; name: string; admissionNo?: string }; receipt: { id: string; number: string; cancelled: boolean } | null }
interface DayTotals { date: string; byMode: Record<string, { amount: number; count: number }>; total: number; cashExpected: number; closed: { cashCounted: number; difference: number; note: string | null } | null }

/** FR-FEE-11 day close and the day's receipts; cheque deposit/clear/bounce (FR-FEE-06). */
export default function FeeDayPage() {
  const t = useTranslations();
  const [date, setDate] = useState(todayIso());
  const [tab, setTab] = useState<'receipts' | 'cheques'>('receipts');
  const totals = useScopedQuery<DayTotals>(['fee-day', 'totals', date], `/fees/day-close?date=${date}`);
  const payments = useScopedQuery<PaymentRow[]>(['fee-day', 'payments', date], `/fees/payments?date=${date}`);
  const cheques = useScopedQuery<PaymentRow[]>(['fee-day', 'cheques'], '/fees/payments?chequeStatus=received');
  const deposited = useScopedQuery<PaymentRow[]>(['fee-day', 'cheques-dep'], '/fees/payments?chequeStatus=deposited');
  const [cash, setCash] = useState('');
  const [note, setNote] = useState('');
  const close = useAction(() => ({ path: '/fees/day-close', method: 'POST', body: { date, cashCounted: toPaise(cash || '0'), note: note || undefined } }), { invalidate: ['fee-day'], success: t('fees.dayClosed') });
  const cancel = useAction((v: { id: string; reason: string }) => ({ path: `/fees/receipts/${v.id}/cancel`, method: 'POST', body: { reason: v.reason } }), { invalidate: ['fee-day', 'student-fees'], success: t('fees.receiptCancelled') });
  const chequeAct = useAction((v: { id: string; status: string }) => ({ path: `/fees/payments/${v.id}/cheque`, method: 'PUT', body: { status: v.status } }), { invalidate: ['fee-day', 'student-fees'], success: t('settingsPage.saved') });

  return (
    <>
      <Link href="/fees" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-foreground"><ArrowLeft className="size-4" />{t('fees.counter')}</Link>
      <PageHeader title={t('fees.today')} actions={<Input type="date" className="w-44" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value || todayIso())} aria-label={t('school.date')} />} />
      <div className="grid gap-5 lg:grid-cols-[1fr_22rem]">
        <div className="grid h-fit gap-3">
          <div role="tablist" className="inline-flex w-fit rounded-lg border border-border bg-surface p-1">
            {(['receipts', 'cheques'] as const).map((k) => (
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`rounded-md px-4 py-1.5 text-sm font-medium ${tab === k ? 'bg-brand-soft text-brand' : 'text-muted'}`}>{t(`fees.dayTabs.${k}`)}</button>
            ))}
          </div>
          {tab === 'receipts' ? (
            <QueryState isLoading={payments.isLoading} error={payments.error} skeleton={<Skeleton className="h-64" />}>
              <DataList
                rows={payments.data ?? []}
                rowKey={(r) => r.id}
                empty={<EmptyState title={t('fees.noPayments')} />}
                columns={[
                  { key: 'r', header: t('fees.receipt'), cell: (r) => (r.receipt ? <Link className="font-mono text-xs text-brand hover:underline" href={`/fees/receipts/${r.receipt.id}`}>{r.receipt.number}</Link> : '–') },
                  { key: 's', header: t('students.name'), cell: (r) => <Link href={`/students/${r.student.id}`} className="hover:underline">{r.student.name}</Link> },
                  { key: 'm', header: t('fees.mode'), cell: (r) => <span className="flex items-center gap-1">{t(`fees.modes.${r.mode as 'cash'}`)}{r.status !== 'success' ? <Badge tone="bad">{t(`fees.paymentStatus.${r.status as 'bounced'}`)}</Badge> : null}</span> },
                  { key: 'a', header: t('fees.amount'), align: 'right', cell: (r) => inr(r.amount) },
                  { key: 'x', header: '', align: 'right', cell: (r) => (r.receipt && !r.receipt.cancelled && r.mode !== 'online' ? <Button size="sm" variant="ghost" onClick={() => { const reason = window.prompt(t('fees.cancelReason')); if (reason && reason.trim().length >= 3) cancel.mutate({ id: r.receipt!.id, reason }); }}>{t('common.cancel')}</Button> : null) },
                ]}
              />
            </QueryState>
          ) : (
            <QueryState isLoading={cheques.isLoading || deposited.isLoading} error={cheques.error ?? deposited.error} skeleton={<Skeleton className="h-64" />}>
              <DataList
                rows={[...(cheques.data ?? []), ...(deposited.data ?? [])]}
                rowKey={(r) => r.id}
                empty={<EmptyState title={t('fees.noCheques')} />}
                columns={[
                  { key: 'n', header: t('fees.chequeNo'), cell: (r) => <span className="font-mono text-xs">{r.chequeNo}</span> },
                  { key: 's', header: t('students.name'), cell: (r) => r.student.name },
                  { key: 'd', header: t('school.date'), cell: (r) => ddmmyyyy(r.receivedOn) },
                  { key: 'a', header: t('fees.amount'), align: 'right', cell: (r) => inr(r.amount) },
                  { key: 'st', header: t('students.status'), cell: (r) => <Badge>{t(`fees.chequeStatus.${r.chequeStatus as 'received'}`)}</Badge> },
                  {
                    key: 'x', header: '', align: 'right',
                    cell: (r) => (
                      <span className="inline-flex gap-1">
                        {r.chequeStatus === 'received' ? <Button size="sm" variant="ghost" onClick={() => chequeAct.mutate({ id: r.id, status: 'deposited' })}>{t('fees.deposit')}</Button> : null}
                        <Button size="sm" variant="ghost" onClick={() => chequeAct.mutate({ id: r.id, status: 'cleared' })}>{t('fees.clear')}</Button>
                        <Button size="sm" variant="ghost" className="text-danger" onClick={() => { if (window.confirm(t('fees.bounceConfirm'))) chequeAct.mutate({ id: r.id, status: 'bounced' }); }}>{t('fees.bounce')}</Button>
                      </span>
                    ),
                  },
                ]}
              />
            </QueryState>
          )}
        </div>
        <QueryState isLoading={totals.isLoading} error={totals.error} skeleton={<Skeleton className="h-64" />}>
          {totals.data ? (
            <Card className="h-fit">
              <CardHeader title={t('fees.dayClose')} description={ddmmyyyy(totals.data.date)} />
              <CardBody className="grid gap-3">
                <dl className="divide-y divide-border text-sm">
                  {Object.entries(totals.data.byMode).map(([m, v]) => (
                    <div key={m} className="flex justify-between py-1.5"><dt>{`${t(`fees.modes.${m as 'cash'}`)} (${v.count})`}</dt><dd className="font-medium tabular-nums">{inr(v.amount)}</dd></div>
                  ))}
                  <div className="flex justify-between py-1.5 font-semibold"><dt>{t('fees.total')}</dt><dd className="tabular-nums">{inr(totals.data.total)}</dd></div>
                </dl>
                {totals.data.closed ? (
                  <div className="rounded-md bg-surface-2 p-3 text-sm">
                    <p className="flex items-center gap-2 font-medium"><Lock className="size-4" />{t('fees.closedSummary', { counted: inr(totals.data.closed.cashCounted) })}</p>
                    <p className={totals.data.closed.difference === 0 ? 'text-success' : 'text-danger'}>{t('fees.difference', { amount: inr(totals.data.closed.difference) })}</p>
                    {totals.data.closed.note ? <p className="text-muted">{totals.data.closed.note}</p> : null}
                  </div>
                ) : (
                  <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); if (window.confirm(t('fees.closeConfirm'))) close.mutate(); }}>
                    <p className="text-sm">{t('fees.cashExpected', { amount: inr(totals.data.cashExpected) })}</p>
                    <Field label={t('fees.cashCounted')}><Input inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} required /></Field>
                    <Field label={t('fees.note')} optionalLabel={t('common.optional')}><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
                    <Button type="submit" loading={close.isPending}><Lock />{t('fees.closeDay')}</Button>
                  </form>
                )}
              </CardBody>
            </Card>
          ) : null}
        </QueryState>
      </div>
    </>
  );
}

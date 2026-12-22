'use client';

import { Badge, Button, Card, CardBody, CardHeader, EmptyState, Field, Input, PageHeader, Skeleton, toast } from '@smartschool/ui';
import { useQueryClient } from '@tanstack/react-query';
import { BarChart3, CalendarCheck, CheckCircle2, Printer, Search, Settings2, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useDeferredValue, useMemo, useRef, useState } from 'react';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { api } from '@/lib/api';
import { inr, isOpen, newKey, type StudentFees, toPaise } from '@/lib/fees';
import { can } from '@/lib/nav';
import { ddmmyyyy, type StudentSummary } from '@/lib/people-types';
import { useScopedQuery } from '@/lib/query';
import { useShellContext } from '@/lib/use-context';

const MODES = ['cash', 'upi', 'card', 'cheque', 'bank_transfer', 'dd'] as const;
type Mode = (typeof MODES)[number];

export default function FeesPage() {
  return (
    <Suspense>
      <Counter />
    </Suspense>
  );
}

/** FR-FEE-06 counter: search → dues (oldest first) → mode → collect → receipt. Built for 20 seconds. */
function Counter() {
  const t = useTranslations();
  const ctx = useShellContext();
  const params = useSearchParams();
  const [q, setQ] = useState('');
  const [studentId, setStudentId] = useState<string | null>(params.get('student'));
  const search = useDeferredValue(q.trim());
  const searchRef = useRef<HTMLInputElement>(null);
  const results = useScopedQuery<{ data: StudentSummary[] }>(['students', 'fee-search', search], search.length >= 2 ? `/students?q=${encodeURIComponent(search)}&limit=8` : null);

  return (
    <>
      <PageHeader
        title={t('fees.counter')}
        actions={
          <>
            <Button asChild variant="secondary"><Link href="/fees/day"><CalendarCheck />{t('fees.today')}</Link></Button>
            {can(ctx.data, 'reports.view') ? <Button asChild variant="secondary"><Link href="/fees/reports"><BarChart3 />{t('attendance.reports')}</Link></Button> : null}
            {can(ctx.data, 'fees.configure') ? <Button asChild variant="secondary"><Link href="/fees/setup"><Settings2 />{t('fees.setup')}</Link></Button> : null}
          </>
        }
      />
      <div className="grid gap-5 lg:grid-cols-[22rem_1fr]">
        <Card className="h-fit">
          <CardBody className="grid gap-3 pt-4">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-3 size-4 text-muted" />
              <Input
                ref={searchRef}
                autoFocus
                className="pl-9"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  const first = results.data?.data[0];
                  if (e.key === 'Enter' && first) setStudentId(first.id);
                }}
                placeholder={t('students.searchPlaceholder')}
                aria-label={t('common.search')}
              />
            </div>
            <ul className="grid gap-1">
              {(results.data?.data ?? []).map((s) => (
                <li key={s.id}>
                  <button type="button" onClick={() => setStudentId(s.id)} className={`w-full rounded-md px-3 py-2 text-left text-sm hover:bg-surface-2 ${studentId === s.id ? 'bg-brand-soft' : ''}`}>
                    <span className="block font-medium">{s.name}</span>
                    <span className="block text-xs text-muted">{[s.admissionNo, s.className ? `${s.className}-${s.sectionName}` : null, s.guardianName].filter(Boolean).join(' · ')}</span>
                  </button>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
        {studentId ? <Collect key={studentId} studentId={studentId} onDone={() => { setQ(''); setStudentId(null); searchRef.current?.focus(); }} /> : <EmptyState icon={<Wallet />} title={t('fees.pickStudent')} />}
      </div>
    </>
  );
}

function Collect({ studentId, onDone }: { studentId: string; onDone: () => void }) {
  const t = useTranslations();
  const q = useScopedQuery<StudentFees>(['student-fees', studentId], `/fees/students/${studentId}`);
  const [done, setDone] = useState<{ receiptId: string; receiptNumber: string; amount: number } | null>(null);
  if (done) {
    return (
      <Card>
        <CardBody className="grid justify-items-center gap-3 py-10 text-center">
          <CheckCircle2 className="size-12 text-success" />
          <p className="text-2xl font-semibold">{inr(done.amount)}</p>
          <p className="text-sm text-muted">{t('fees.collectedReceipt', { number: done.receiptNumber })}</p>
          <p className="text-xs text-muted">{t('fees.receiptSent')}</p>
          <div className="flex gap-2">
            <Button asChild variant="secondary"><Link href={`/fees/receipts/${done.receiptId}?print=1`} target="_blank"><Printer />{t('attendance.print')}</Link></Button>
            <Button autoFocus onClick={onDone}>{t('fees.nextStudent')}</Button>
          </div>
        </CardBody>
      </Card>
    );
  }
  return (
    <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-96" />}>
      {q.data ? <CollectForm key={q.dataUpdatedAt} studentId={studentId} data={q.data} onCollected={setDone} /> : null}
    </QueryState>
  );
}

function CollectForm({ studentId, data, onCollected }: { studentId: string; data: StudentFees; onCollected: (d: { receiptId: string; receiptNumber: string; amount: number }) => void }) {
  const t = useTranslations();
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  const open = useMemo(() => data.invoices.filter(isOpen), [data]);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(open.map((i) => i.id)));
  const [amount, setAmount] = useState(() => String(open.reduce((s, i) => s + i.balance, 0) / 100));
  const [mode, setMode] = useState<Mode>('cash');
  const [cheque, setCheque] = useState({ number: '', bank: '', date: '' });
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [idemKey, setIdemKey] = useState(newKey);

  const selectedDue = open.filter((i) => selected.has(i.id)).reduce((s, i) => s + i.balance, 0);
  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
    setAmount(String(open.filter((i) => next.has(i.id)).reduce((s, i) => s + i.balance, 0) / 100));
  };

  const collect = async () => {
    const paise = toPaise(amount);
    if (!(paise > 0) || paise > selectedDue) return toast.error(t('errors.AMOUNT_EXCEEDS_DUE'));
    setBusy(true);
    try {
      const res = await api<{ receiptId: string; receiptNumber: string }>('/fees/collect', {
        method: 'POST',
        idempotencyKey: idemKey,
        body: { studentId, amount: paise, mode, invoiceIds: [...selected], ...(reference ? { reference } : {}), ...(mode === 'cheque' ? { cheque } : {}) },
      });
      setIdemKey(newKey());
      onCollected({ ...res, amount: paise });
      void qc.invalidateQueries({ queryKey: ['student-fees'] });
      void qc.invalidateQueries({ queryKey: ['fee-day'] });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader
        title={data.student.name}
        description={[data.student.admissionNo, data.student.section, data.student.guardian ? `${data.student.guardian.name} ${data.student.guardian.mobile ?? ''}` : null].filter(Boolean).join(' · ')}
        action={<Link href={`/students/${studentId}`} className="text-sm text-brand hover:underline">{t('fees.profile')}</Link>}
      />
      <CardBody className="grid gap-4">
        {open.length === 0 ? <EmptyState icon={<CheckCircle2 />} title={t('fees.noDues')} /> : null}
        <ul className="grid gap-2">
          {open.map((i) => (
            <li key={i.id}>
              <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-border p-3 hover:bg-surface-2">
                <input type="checkbox" className="size-5 accent-[var(--brand)]" checked={selected.has(i.id)} onChange={() => toggle(i.id)} />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{i.title}</span>
                  <span className="block text-xs text-muted">{`${t('fees.dueOn', { date: ddmmyyyy(i.dueOn) })}${i.fine ? ` · ${t('fees.fineN', { amount: inr(i.fine) })}` : ''}${i.paid ? ` · ${t('fees.paidN', { amount: inr(i.paid) })}` : ''}`}</span>
                </span>
                {i.status === 'overdue' ? <Badge tone="bad">{t('fees.statuses.overdue')}</Badge> : null}
                <span className="font-semibold tabular-nums">{inr(i.balance)}</span>
              </label>
            </li>
          ))}
        </ul>
        {open.length ? (
          <form className="grid gap-4 border-t border-border pt-4" onSubmit={(e) => { e.preventDefault(); void collect(); }}>
            <div role="radiogroup" aria-label={t('fees.mode')} className="flex flex-wrap gap-2">
              {MODES.map((m) => (
                <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)} className={`rounded-full border px-4 py-1.5 text-sm font-medium ${mode === m ? 'border-brand bg-brand text-brand-foreground' : 'border-border'}`}>
                  {t(`fees.modes.${m}`)}
                </button>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('fees.amount')} hint={t('fees.selectedDue', { amount: inr(selectedDue) })}>
                <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="text-lg font-semibold" />
              </Field>
              {mode !== 'cash' && mode !== 'cheque' ? <Field label={t('fees.reference')} optionalLabel={t('common.optional')}><Input value={reference} onChange={(e) => setReference(e.target.value)} /></Field> : null}
            </div>
            {mode === 'cheque' ? (
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label={t('fees.chequeNo')}><Input value={cheque.number} onChange={(e) => setCheque({ ...cheque, number: e.target.value })} required /></Field>
                <Field label={t('fees.bank')}><Input value={cheque.bank} onChange={(e) => setCheque({ ...cheque, bank: e.target.value })} required /></Field>
                <Field label={t('school.date')}><Input type="date" value={cheque.date} onChange={(e) => setCheque({ ...cheque, date: e.target.value })} required /></Field>
              </div>
            ) : null}
            <Button type="submit" size="lg" loading={busy} disabled={selected.size === 0}>{t('fees.collectN', { amount: inr(toPaise(amount) || 0) })}</Button>
          </form>
        ) : null}
      </CardBody>
    </Card>
  );
}

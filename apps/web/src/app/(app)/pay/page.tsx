'use client';

import { Button, Card, CardBody, CardHeader, EmptyState, Skeleton, toast } from '@smartschool/ui';
import { CheckCircle2, CreditCard } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useState } from 'react';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { api } from '@/lib/api';
import { inr, isOpen, newKey, type StudentFees } from '@/lib/fees';
import { ddmmyyyy, type StudentSummary } from '@/lib/people-types';
import { useScopedQuery } from '@/lib/query';

export default function PayPage() {
  return <Suspense><Pay /></Suspense>;
}

/** FR-FEE-07 parent payment page (the WhatsApp reminder link lands here). */
function Pay() {
  const t = useTranslations();
  const param = useSearchParams().get('student');
  const children = useScopedQuery<{ data: StudentSummary[] }>(['students', 'mine'], '/students?limit=20');
  const ids = param ? [param] : (children.data?.data ?? []).map((c) => c.id);
  return (
    <div className="mx-auto grid max-w-2xl gap-4">
      <h1 className="text-xl font-semibold">{t('fees.payFees')}</h1>
      <QueryState isLoading={children.isLoading} error={children.error} skeleton={<Skeleton className="h-64" />}>
        {ids.length === 0 ? <EmptyState title={t('students.empty')} /> : ids.map((id) => <ChildDues key={id} studentId={id} />)}
      </QueryState>
    </div>
  );
}

function ChildDues({ studentId }: { studentId: string }) {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const q = useScopedQuery<StudentFees>(['student-fees', studentId], `/fees/students/${studentId}`);
  const [busy, setBusy] = useState(false);
  const [key] = useState(newKey);
  const open = (q.data?.invoices ?? []).filter(isOpen);
  const pay = async () => {
    setBusy(true);
    try {
      const res = await api<{ paymentId: string; checkoutUrl: string }>('/fees/pay', { method: 'POST', idempotencyKey: key, body: { studentId, invoiceIds: open.map((i) => i.id) } });
      sessionStorage.setItem('ss.lastPayment', res.paymentId);
      sessionStorage.setItem('ss.payReturn', '/pay/return');
      window.location.assign(res.checkoutUrl);
    } catch (e) {
      toast.error(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-40" />}>
      {q.data ? (
        <Card>
          <CardHeader title={q.data.student.name} description={q.data.student.section ?? undefined} />
          <CardBody className="grid gap-3">
            {open.length === 0 ? <p className="flex items-center gap-2 text-success"><CheckCircle2 className="size-5" />{t('fees.noDues')}</p> : null}
            <ul className="grid gap-1">
              {open.map((i) => (
                <li key={i.id} className="flex justify-between text-sm">
                  <span>{`${i.title} · ${t('fees.dueOn', { date: ddmmyyyy(i.dueOn) })}`}{i.fine ? ` · ${t('fees.fineN', { amount: inr(i.fine) })}` : ''}</span>
                  <span className={`font-medium tabular-nums ${i.status === 'overdue' ? 'text-danger' : ''}`}>{inr(i.balance)}</span>
                </li>
              ))}
            </ul>
            {open.length ? <Button size="lg" onClick={() => void pay()} loading={busy}><CreditCard />{t('fees.payNow', { amount: inr(q.data.totals.due) })}</Button> : null}
            <p className="text-xs text-muted">{t('fees.secureNote')}</p>
          </CardBody>
        </Card>
      ) : null}
    </QueryState>
  );
}

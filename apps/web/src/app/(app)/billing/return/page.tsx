'use client';

import { Button, Card, CardBody, Spinner } from '@smartschool/ui';
import { CheckCircle2, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { inr } from '@/lib/fees';
import { useScopedQuery } from '@/lib/query';

/** After the gateway: waits for the verified webhook to mark the invoice paid (FR-BIL-05). */
export default function BillingReturnPage() {
  const t = useTranslations();
  const [id] = useState(() => (typeof window === 'undefined' ? null : sessionStorage.getItem('ss.lastInvoice')));
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setTimedOut(true), 120_000);
    return () => clearTimeout(timer);
  }, []);
  const q = useScopedQuery<{ number: string; status: string; total: number }>(['invoice-status', id], id ? `/billing/invoices/${id}` : null, {
    refetchInterval: (query) => (query.state.data?.status === 'issued' && query.state.dataUpdateCount < 60 ? 2000 : false),
  });
  const s = q.data;
  return (
    <Card className="mx-auto max-w-md">
      <CardBody className="grid justify-items-center gap-3 py-10 text-center">
        {!s || (s.status === 'issued' && !timedOut) ? <><Spinner className="size-8" /><p>{t('fees.confirming')}</p></> : null}
        {s?.status === 'paid' ? (
          <>
            <CheckCircle2 className="size-12 text-success" />
            <p className="text-xl font-semibold">{t('billing.paidThanks', { amount: inr(s.total) })}</p>
            <p className="text-sm text-muted">{t('billing.invoiceNo', { number: s.number })}</p>
            <Button asChild><Link href="/billing">{t('billing.title')}</Link></Button>
          </>
        ) : null}
        {s && s.status === 'issued' && timedOut ? (
          <>
            <XCircle className="size-12 text-danger" />
            <p className="font-semibold">{t('fees.paymentFailed')}</p>
            <Button asChild><Link href="/billing">{t('common.retry')}</Link></Button>
          </>
        ) : null}
      </CardBody>
    </Card>
  );
}

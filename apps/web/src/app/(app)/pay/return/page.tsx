'use client';

import { Button, Card, CardBody, Spinner } from '@smartschool/ui';
import { CheckCircle2, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { inr } from '@/lib/fees';
import { useScopedQuery } from '@/lib/query';

/**
 * After the gateway: shows the result once the verified webhook has marked the payment
 * (FR-FEE-07: never trusts the redirect itself). Polls the server.
 */
export default function PayReturnPage() {
  const t = useTranslations();
  const [id] = useState(() => (typeof window === 'undefined' ? null : sessionStorage.getItem('ss.lastPayment')));
  const q = useScopedQuery<{ status: string; amount: number; receipt: { number: string; verifyToken: string } | null }>(['payment-status', id], id ? `/fees/payments/${id}/status` : null, {
    refetchInterval: (query) => (query.state.data?.status === 'pending' ? 2000 : false),
  });
  const s = q.data;
  return (
    <Card className="mx-auto max-w-md">
      <CardBody className="grid justify-items-center gap-3 py-10 text-center">
        {!s || s.status === 'pending' ? <><Spinner className="size-8" /><p>{t('fees.confirming')}</p></> : null}
        {s?.status === 'success' ? (
          <>
            <CheckCircle2 className="size-12 text-success" />
            <p className="text-xl font-semibold">{t('fees.paidSuccess', { amount: inr(s.amount) })}</p>
            {s.receipt ? <Button asChild variant="secondary"><Link href={`/r/${s.receipt.verifyToken}`}>{t('fees.viewReceipt', { number: s.receipt.number })}</Link></Button> : null}
            <p className="text-xs text-muted">{t('fees.receiptSent')}</p>
          </>
        ) : null}
        {s && s.status !== 'pending' && s.status !== 'success' ? (
          <>
            <XCircle className="size-12 text-danger" />
            <p className="font-semibold">{t('fees.paymentFailed')}</p>
            <Button asChild><Link href="/pay">{t('common.retry')}</Link></Button>
          </>
        ) : null}
      </CardBody>
    </Card>
  );
}

'use client';

import { Button, Card, CardBody, toast } from '@smartschool/ui';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useState } from 'react';
import { api } from '@/lib/api';
import { inr } from '@/lib/fees';

export default function MockCheckoutPage() {
  return <Suspense><Checkout /></Suspense>;
}

/** Development stand-in for the payment gateway's hosted checkout. Real adapters redirect to the gateway. */
function Checkout() {
  const t = useTranslations();
  const router = useRouter();
  const params = useSearchParams();
  const order = params.get('order') ?? '';
  const amount = Number(params.get('amount') ?? 0);
  const [busy, setBusy] = useState(false);
  const go = async (outcome: 'success' | 'failure') => {
    setBusy(true);
    try {
      await api('/webhooks/mock-gateway/simulate', { method: 'POST', body: { orderId: order, outcome } });
      router.replace(returnTo(params.get('return')));
    } catch {
      toast.error(t('errors.INTERNAL_ERROR'));
      setBusy(false);
    }
  };
  return (
    <main className="grid min-h-dvh place-items-center bg-surface-2 p-4">
      <Card className="w-full max-w-sm">
        <CardBody className="grid gap-4 py-8 text-center">
          <p className="text-xs uppercase tracking-wide text-muted">{t('fees.testGateway')}</p>
          <p className="text-3xl font-semibold">{inr(amount)}</p>
          <Button size="lg" onClick={() => void go('success')} loading={busy}>{t('fees.payWithUpi')}</Button>
          <Button variant="ghost" onClick={() => void go('failure')} disabled={busy}>{t('fees.simulateFailure')}</Button>
        </CardBody>
      </Card>
    </main>
  );
}

/** Where to go after paying: a public application status page (from the URL), else what the app stored. */
function returnTo(ret: string | null): string {
  if (ret && /^\/apply\/[A-Za-z0-9_-]{20,64}$/.test(ret)) return ret;
  return sessionStorage.getItem('ss.payReturn') ?? '/pay/return';
}

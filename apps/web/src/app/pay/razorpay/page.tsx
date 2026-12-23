'use client';

import { Button, Card, CardBody, Spinner } from '@smartschool/ui';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import Script from 'next/script';
import { useTranslations } from 'next-intl';
import { Suspense, useCallback, useState } from 'react';
import { inr } from '@/lib/fees';

interface RazorpayCheckout {
  open(): void;
}
declare global {
  interface Window {
    Razorpay?: new (opts: Record<string, unknown>) => RazorpayCheckout;
  }
}

export default function RazorpayPage() {
  return <Suspense><Checkout /></Suspense>;
}

/**
 * Razorpay Standard Checkout for an order created on the server. The result shown afterwards comes
 * from the verified webhook (/pay/return polls), never from this page (FR-FEE-07).
 */
function Checkout() {
  const t = useTranslations();
  const router = useRouter();
  const params = useSearchParams();
  const order = params.get('order') ?? '';
  const amount = Number(params.get('amount') ?? 0);
  const key = params.get('key') ?? '';
  const [state, setState] = useState<'loading' | 'open' | 'closed' | 'error'>('loading');

  const open = useCallback(() => {
    if (!window.Razorpay || !/^order_\w+$/.test(order) || !/^rzp_(live|test)_\w+$/.test(key)) {
      setState('error');
      return;
    }
    const rzp = new window.Razorpay({
      key,
      order_id: order,
      amount,
      currency: 'INR',
      name: t('app.name'),
      description: t('fees.schoolFees'),
      theme: { color: '#1f5fd1' },
      handler: () => router.replace(returnTo(params.get('return'))),
      modal: { ondismiss: () => setState('closed'), confirm_close: true },
    });
    rzp.open();
    setState('open');
  }, [amount, key, order, params, router, t]);

  return (
    <main className="grid min-h-dvh place-items-center bg-surface-2 p-4">
      <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="afterInteractive" onLoad={open} onError={() => setState('error')} />
      <Card className="w-full max-w-sm">
        <CardBody className="grid justify-items-center gap-4 py-8 text-center">
          <p className="text-3xl font-semibold">{inr(amount)}</p>
          {state === 'loading' || state === 'open' ? (
            <>
              <Spinner className="size-6" />
              <p className="text-sm text-muted">{t('fees.openingCheckout')}</p>
            </>
          ) : null}
          {state === 'closed' ? (
            <>
              <p className="text-sm text-muted">{t('fees.checkoutClosed')}</p>
              <Button size="lg" onClick={open}>{t('fees.reopenCheckout')}</Button>
              <Button asChild variant="ghost"><Link href="/pay">{t('common.back')}</Link></Button>
            </>
          ) : null}
          {state === 'error' ? (
            <>
              <p className="text-sm text-danger">{t('fees.checkoutError')}</p>
              <Button asChild variant="secondary"><Link href="/pay">{t('common.back')}</Link></Button>
            </>
          ) : null}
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

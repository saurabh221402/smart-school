'use client';

import { Button, Skeleton } from '@smartschool/ui';
import { Printer } from 'lucide-react';
import { useParams, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useEffect } from 'react';
import { QueryState } from '@/components/query-state';
import { type ReceiptData, ReceiptView } from '@/components/receipt-view';
import { useScopedQuery } from '@/lib/query';

export default function ReceiptPage() {
  return <Suspense><Receipt /></Suspense>;
}

function Receipt() {
  const t = useTranslations();
  const { id } = useParams<{ id: string }>();
  const autoPrint = useSearchParams().get('print') === '1';
  const q = useScopedQuery<ReceiptData>(['receipt', id], `/fees/receipts/${id}`);
  useEffect(() => {
    if (autoPrint && q.data) setTimeout(() => window.print(), 300);
  }, [autoPrint, q.data]);
  return (
    <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-96" />}>
      <div className="mb-4 flex justify-end print:hidden"><Button variant="secondary" onClick={() => window.print()}><Printer />{t('attendance.print')}</Button></div>
      {q.data ? <ReceiptView r={q.data} /> : null}
    </QueryState>
  );
}

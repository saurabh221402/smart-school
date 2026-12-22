'use client';

import { Badge, Button, Skeleton } from '@smartschool/ui';
import { useQuery } from '@tanstack/react-query';
import { BadgeCheck, Printer } from 'lucide-react';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { QueryState } from '@/components/query-state';
import { type ReceiptData, ReceiptView } from '@/components/receipt-view';
import { api } from '@/lib/api';

/** Public receipt verification behind the QR code (FR-FEE-08). */
export default function VerifyReceiptPage() {
  const t = useTranslations();
  const { token } = useParams<{ token: string }>();
  const q = useQuery({ queryKey: ['verify-receipt', token], queryFn: () => api<ReceiptData>(`/receipts/verify/${token}`), retry: false });
  return (
    <main className="mx-auto max-w-2xl px-4 py-6">
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-96" />}>
        {q.data ? (
          <>
            <div className="mb-4 flex items-center justify-between print:hidden">
              <Badge tone={q.data.cancelled ? 'bad' : 'good'} className="text-sm"><BadgeCheck className="size-4" />{q.data.cancelled ? t('fees.cancelled') : t('fees.genuine')}</Badge>
              <Button variant="secondary" onClick={() => window.print()}><Printer />{t('attendance.print')}</Button>
            </div>
            <ReceiptView r={q.data} />
          </>
        ) : null}
      </QueryState>
    </main>
  );
}

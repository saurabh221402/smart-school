'use client';

import { Badge, Button, Card, EmptyState, PageHeader, Skeleton } from '@smartschool/ui';
import { Bus, Play } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { QueryState } from '@/components/query-state';
import { useAction, useScopedQuery } from '@/lib/query';

interface Today { date: string; routes: Array<{ id: string; name: string; vehicle: string | null; trips: Array<{ id: string; kind: 'pickup' | 'drop'; startedAt: string; endedAt: string | null }> }> }

/** FR-TRN-02 attendant start screen: today's routes with pickup and drop trips. */
export default function BusPage() {
  const t = useTranslations();
  const router = useRouter();
  const q = useScopedQuery<Today>(['bus-today'], '/transport/today');
  const start = useAction((v: { routeId: string; kind: 'pickup' | 'drop' }) => ({ path: '/transport/trips', method: 'POST', body: v }), {
    invalidate: ['bus-today'],
    onSuccess: (r) => router.push(`/bus/${(r as { id: string }).id}`),
  });
  return (
    <>
      <PageHeader title={t('bus.title')} description={t('bus.description')} />
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-48" />}>
        {q.data?.routes.length === 0 ? <EmptyState icon={<Bus />} title={t('transport.noRoutes')} /> : null}
        <ul className="grid gap-3 sm:grid-cols-2">
          {q.data?.routes.map((r) => (
            <li key={r.id}>
              <Card className="grid gap-3 p-4">
                <div>
                  <p className="font-semibold">{r.name}</p>
                  {r.vehicle ? <p className="text-sm text-muted">{r.vehicle}</p> : null}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {(['pickup', 'drop'] as const).map((kind) => {
                    const trip = r.trips.find((x) => x.kind === kind);
                    if (trip?.endedAt) return <Badge key={kind} className="justify-center py-2">{t('bus.done', { kind: t(`transport.kind.${kind}`) })}</Badge>;
                    if (trip) return <Button key={kind} size="lg" onClick={() => router.push(`/bus/${trip.id}`)}>{t('bus.continue', { kind: t(`transport.kind.${kind}`) })}</Button>;
                    return <Button key={kind} size="lg" variant="secondary" loading={start.isPending && start.variables?.routeId === r.id && start.variables.kind === kind} onClick={() => start.mutate({ routeId: r.id, kind })}><Play />{t('bus.start', { kind: t(`transport.kind.${kind}`) })}</Button>;
                  })}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      </QueryState>
    </>
  );
}

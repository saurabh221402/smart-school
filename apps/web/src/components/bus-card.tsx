'use client';

import { Badge, Button, Card, CardBody, CardHeader, Skeleton } from '@smartschool/ui';
import { Bus, ExternalLink, Phone } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useScopedQuery } from '@/lib/query';
import { QueryState } from './query-state';

interface BusView {
  mapped: boolean;
  route?: string;
  vehicle?: { registration: string; driverName: string | null; driverMobile: string | null; attendantName: string | null; attendantMobile: string | null } | null;
  pickup?: { name: string; time: string | null };
  drop?: { name: string; time: string | null };
  live?: { kind: 'pickup' | 'drop'; stop: string; lastSeenAt: string | null; mapUrl: string | null; etaMinutes: number | null } | null;
  today?: Array<{ kind: 'boarded' | 'dropped' | 'absent'; at: string; trip: 'pickup' | 'drop' | null }>;
}

const clock = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '–');

/** FR-TRN-02/03 for families: the child's bus, stops, live ETA while a trip runs, and today's boarding. */
export function BusCard({ studentId }: { studentId: string }) {
  const t = useTranslations();
  const q = useScopedQuery<BusView>(['bus-student', studentId], `/transport/students/${studentId}`, { refetchInterval: (query) => ((query.state.data as BusView | undefined)?.live ? 30_000 : false), retry: false });
  if (q.data && !q.data.mapped) return null;
  const d = q.data;
  return (
    <Card>
      <CardHeader title={t('busCard.title')} description={d?.route} />
      <CardBody className="grid gap-3 text-sm">
        <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-24" />}>
          {d?.live ? (
            <div className="flex flex-wrap items-center gap-2 rounded-md bg-success-soft p-3 text-success">
              <Bus className="size-5" />
              <span className="flex-1 font-medium">{d.live.etaMinutes !== null ? t('busCard.eta', { minutes: Math.max(1, d.live.etaMinutes), stop: d.live.stop }) : t('busCard.running')}</span>
              {d.live.mapUrl ? <Button size="sm" variant="secondary" asChild><a href={d.live.mapUrl} target="_blank" rel="noreferrer"><ExternalLink />{t('transport.openMap')}</a></Button> : null}
              <span className="w-full text-xs">{t('busCard.lastSeen', { time: clock(d.live.lastSeenAt) })}</span>
            </div>
          ) : null}
          <dl className="grid grid-cols-2 gap-2">
            <div><dt className="text-xs text-muted">{t('transport.pickupStop')}</dt><dd>{[d?.pickup?.name, d?.pickup?.time].filter(Boolean).join(' · ')}</dd></div>
            <div><dt className="text-xs text-muted">{t('transport.dropStop')}</dt><dd>{[d?.drop?.name, d?.drop?.time].filter(Boolean).join(' · ')}</dd></div>
          </dl>
          {d?.vehicle ? (
            <div className="grid gap-1">
              <p className="text-xs text-muted">{d.vehicle.registration}</p>
              {d.vehicle.driverName ? <ContactLine label={t('transport.driverLine', { name: d.vehicle.driverName })} mobile={d.vehicle.driverMobile} /> : null}
              {d.vehicle.attendantName ? <ContactLine label={t('transport.attendantLine', { name: d.vehicle.attendantName })} mobile={d.vehicle.attendantMobile} /> : null}
            </div>
          ) : null}
          {d?.today?.length ? (
            <div className="flex flex-wrap gap-2">
              {d.today.map((e) => <Badge key={`${e.kind}-${e.at}`} tone={e.kind === 'absent' ? 'warn' : 'good'}>{t(`busCard.event.${e.kind}`, { time: clock(e.at) })}</Badge>)}
            </div>
          ) : null}
        </QueryState>
      </CardBody>
    </Card>
  );
}

function ContactLine({ label, mobile }: { label: string; mobile: string | null }) {
  const t = useTranslations();
  return (
    <p className="flex items-center gap-2">
      <span className="flex-1">{label}</span>
      {mobile ? <a href={`tel:+91${mobile}`} className="inline-flex min-h-9 items-center gap-1 rounded-md border border-border px-2 text-xs" aria-label={t('busCard.call')}><Phone className="size-3" />{t('busCard.call')}</a> : null}
    </p>
  );
}

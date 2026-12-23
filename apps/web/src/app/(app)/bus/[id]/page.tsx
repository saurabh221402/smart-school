'use client';

import { Badge, Button, Card, CardHeader, Dialog, ErrorState, PageHeader, Skeleton, toast } from '@smartschool/ui';
import { CloudOff, MapPin, Square } from 'lucide-react';
import { useParams, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useErrorMessage } from '@/components/query-state';
import { api } from '@/lib/api';
import { type BoardingMark, cacheTrip, cachedTrip, flushTrip, pendingMarks, queueMark, queuePoint } from '@/lib/bus-offline';
import { useScopedQuery } from '@/lib/query';

interface TripView {
  id: string; kind: 'pickup' | 'drop'; date: string; route: { id: string; name: string }; startedAt: string; endedAt: string | null;
  stops: Array<{ id: string; name: string; time: string | null; students: Array<{ id: string; name: string; admissionNo: string; events: Partial<Record<BoardingMark['kind'], string>> }> }>;
}

const SEND_EVERY_MS = 20_000;

/**
 * FR-TRN-02/03 attendant trip screen. Location is shared only while this trip runs; boarding marks
 * work without a network and sync later.
 */
export default function TripPage() {
  const t = useTranslations();
  const router = useRouter();
  const errorMessage = useErrorMessage();
  const { id } = useParams<{ id: string }>();
  const q = useScopedQuery<TripView>(['bus-trip', id], `/transport/trips/${id}`, { retry: false });
  const [endedHere, setEndedHere] = useState(false);
  const [local, setLocal] = useState<Record<string, Partial<Record<BoardingMark['kind'], string>>>>(() => Object.fromEntries(pendingMarks(id).map((m) => [m.studentId, { [m.kind]: m.at }])));
  const [pending, setPending] = useState(() => pendingMarks(id).length);
  const [gps, setGps] = useState<'off' | 'on' | 'denied'>('off');
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [ending, setEnding] = useState(false);
  const lastPoint = useRef(0);

  // Offline: the last roster seen on this phone stands in when the server cannot be reached.
  useEffect(() => {
    if (q.data) cacheTrip(id, q.data);
  }, [q.data, id]);
  const loaded = q.data ?? (q.error ? cachedTrip<TripView>(id) : null);
  const trip = loaded && endedHere && !loaded.endedAt ? { ...loaded, endedAt: new Date().toISOString() } : loaded;

  const sync = useCallback(async () => {
    try {
      const r = await flushTrip(id);
      setPending(r.pending);
      if (r.ended) setEndedHere(true);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }, [id, errorMessage]);

  // Connectivity and periodic send.
  useEffect(() => {
    const up = () => { setOnline(true); void sync(); };
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    const timer = window.setInterval(() => void sync(), SEND_EVERY_MS);
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); window.clearInterval(timer); };
  }, [sync]);

  // GPS only while the trip runs (DPDP condition, PRD 2.3); screen kept awake where supported.
  const running = !!trip && !trip.endedAt;
  useEffect(() => {
    if (!running || !('geolocation' in navigator)) return;
    let lock: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request: (k: 'screen') => Promise<{ release: () => Promise<void> }> } };
    void nav.wakeLock?.request('screen').then((l) => { lock = l; }).catch(() => undefined);
    const watch = navigator.geolocation.watchPosition(
      (pos) => {
        setGps('on');
        if (pos.timestamp - lastPoint.current < 10_000) return;
        lastPoint.current = pos.timestamp;
        const speed = pos.coords.speed;
        queuePoint(id, { latitude: Number(pos.coords.latitude.toFixed(6)), longitude: Number(pos.coords.longitude.toFixed(6)), speedKmh: speed != null && speed >= 0 ? Math.min(150, Math.round(speed * 3.6)) : undefined, at: new Date(pos.timestamp).toISOString() });
      },
      (err) => setGps(err.code === err.PERMISSION_DENIED ? 'denied' : 'off'),
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 30_000 },
    );
    return () => { navigator.geolocation.clearWatch(watch); void lock?.release().catch(() => undefined); };
  }, [running, id]);

  const mark = (studentId: string, kind: BoardingMark['kind']) => {
    const at = new Date().toISOString();
    queueMark(id, { studentId, kind, at });
    setLocal((l) => ({ ...l, [studentId]: kind === 'absent' ? { absent: at } : { ...(l[studentId]?.absent ? {} : l[studentId]), [kind]: at } }));
    setPending(pendingMarks(id).length);
    void sync();
  };

  const end = async () => {
    setEnding(true);
    try {
      await sync();
      await api(`/transport/trips/${id}/end`, { method: 'POST' });
      toast.success(t('bus.ended'));
      router.push('/bus');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setEnding(false);
      setConfirmEnd(false);
    }
  };

  if (!trip) return q.error ? <ErrorState title={errorMessage(q.error)} /> : <Skeleton className="h-64" />;
  const state = (s: TripView['stops'][number]['students'][number]) => {
    const merged = { ...s.events, ...local[s.id] };
    if (local[s.id]?.absent) return { absent: merged.absent };
    if (local[s.id]?.boarded || local[s.id]?.dropped) delete merged.absent;
    return merged;
  };
  const all = trip.stops.flatMap((s) => s.students);
  const boarded = all.filter((s) => state(s).boarded).length;
  return (
    <>
      <PageHeader title={`${trip.route.name} · ${t(`transport.kind.${trip.kind}`)}`} description={t('bus.summary', { boarded, total: all.length })} />
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        {running ? <Badge tone={gps === 'on' ? 'good' : gps === 'denied' ? 'bad' : 'warn'}><MapPin className="mr-1 size-3" />{t(`bus.gps.${gps}`)}</Badge> : <Badge>{t('transport.ended')}</Badge>}
        {!online ? <Badge tone="warn"><CloudOff className="mr-1 size-3" />{t('bus.offline')}</Badge> : null}
        {pending ? <Badge tone="warn">{t('bus.pending', { count: pending })}</Badge> : null}
      </div>
      <div className="grid gap-3">
        {trip.stops.map((stop) => (
          <Card key={stop.id}>
            <CardHeader title={stop.name} description={stop.time ?? undefined} />
            <ul className="divide-y divide-border">
              {stop.students.length === 0 ? <li className="px-5 py-3 text-sm text-muted">{t('bus.nobody')}</li> : null}
              {stop.students.map((s) => {
                const st = state(s);
                return (
                  <li key={s.id} className="flex flex-wrap items-center gap-2 px-5 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{s.name}</p>
                      <p className="text-xs text-muted">{s.admissionNo}</p>
                    </div>
                    {(['boarded', 'dropped', 'absent'] as const).map((k) => (
                      <button key={k} type="button" aria-pressed={!!st[k]} onClick={() => mark(s.id, k)} disabled={(k === 'dropped' && !st.boarded) || (k === 'boarded' && !!st.boarded)}
                        className={`min-h-11 rounded-full border px-3 text-sm disabled:opacity-40 ${st[k] ? (k === 'absent' ? 'border-danger bg-danger-soft text-danger' : 'border-success bg-success-soft text-success') : 'border-border'}`}>
                        {t(`bus.marks.${k}`)}
                      </button>
                    ))}
                  </li>
                );
              })}
            </ul>
          </Card>
        ))}
      </div>
      {running ? (
        <div className="sticky bottom-20 mt-3 rounded-lg border border-border bg-surface p-3 pr-20 shadow-sm md:bottom-4">
          <Button variant="secondary" className="w-full" onClick={() => setConfirmEnd(true)}><Square />{t('bus.end')}</Button>
        </div>
      ) : null}
      {confirmEnd ? (
        <Dialog open onOpenChange={(o) => !o && setConfirmEnd(false)} title={t('bus.end')} description={t('bus.endHelp')} closeLabel={t('common.close')}
          footer={<Button onClick={() => void end()} loading={ending}>{t('bus.endConfirm')}</Button>}>
          <p className="text-sm">{t('bus.summary', { boarded, total: all.length })}</p>
        </Dialog>
      ) : null}
    </>
  );
}

'use client';

import { Badge, Button, Card, CardBody, CardHeader, Dialog, EmptyState, Field, Input, PageHeader, Select, Skeleton, StatTile } from '@smartschool/ui';
import { Bus, ExternalLink, MapPin, Pencil, Plus, Trash2, UserPlus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { QueryState } from '@/components/query-state';
import { inr, toPaise } from '@/lib/fees';
import { can } from '@/lib/nav';
import type { StudentSummary } from '@/lib/people-types';
import { todayIso } from '@/lib/people-types';
import { useAction, useScopedQuery } from '@/lib/query';
import { useShellContext } from '@/lib/use-context';

type Tab = 'routes' | 'vehicles' | 'slabs' | 'live';

interface Stop { id?: string; name: string; pickupTime?: string | null; dropTime?: string | null; latitude?: number | null; longitude?: number | null; distanceKm?: number | null }
interface RouteRow { id: string; name: string; vehicle: { id: string; registration: string; capacity: number } | null; students: number; capacityWarning: 'near' | 'over' | null; stops: Array<Required<Pick<Stop, 'id'>> & Stop> }
interface Vehicle { id: string; registration: string; capacity: number; driverName: string | null; driverMobile: string | null; attendantName: string | null; attendantMobile: string | null }
interface Slab { id: string; name: string; maxKm: number; installments: number; yearlyTotal: number }
interface LiveTrip { id: string; route: string; kind: 'pickup' | 'drop'; running: boolean; startedAt: string; endedAt: string | null; lastSeenAt: string | null; mapUrl: string | null; boarded: number; dropped: number; absent: number }
interface Mapped { studentId: string; name: string; admissionNo: string; section: string | null; pickupStop: string | null; pickupStopId: string; dropStop: string | null; dropStopId: string; slab: string | null }

const clock = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '–');

/** FR-TRN-01/02 transport desk: routes and stops, vehicles, distance-slab fees and today's trips. */
export default function TransportPage() {
  const t = useTranslations();
  const ctx = useShellContext().data;
  const tabs: Tab[] = ctx ? ([can(ctx, 'transport.manage') ? 'routes' : null, can(ctx, 'transport.manage') ? 'vehicles' : null, can(ctx, 'transport.manage') ? 'slabs' : null, can(ctx, 'transport.track') ? 'live' : null].filter(Boolean) as Tab[]) : [];
  const [tab, setTab] = useState<Tab | null>(null);
  const active = tab && tabs.includes(tab) ? tab : tabs[0];
  if (!ctx) return <Skeleton className="h-64" />;
  return (
    <>
      <PageHeader title={t('transport.title')} description={t('transport.description')} />
      {tabs.length > 1 ? (
        <div role="tablist" className="mb-4 flex gap-1 overflow-x-auto rounded-lg bg-surface-2 p-1 text-sm">
          {tabs.map((k) => <button key={k} role="tab" type="button" aria-selected={active === k} onClick={() => setTab(k)} className={`flex-1 whitespace-nowrap rounded-md px-3 py-2 ${active === k ? 'bg-surface font-medium shadow-sm' : 'text-muted'}`}>{t(`transport.tabs.${k}`)}</button>)}
        </div>
      ) : null}
      {active === 'routes' ? <Routes /> : active === 'vehicles' ? <Vehicles /> : active === 'slabs' ? <Slabs /> : active === 'live' ? <Live /> : null}
    </>
  );
}

// ───────────── routes ─────────────

function Routes() {
  const t = useTranslations();
  const q = useScopedQuery<RouteRow[]>(['transport-routes'], '/transport/routes');
  const [editing, setEditing] = useState<RouteRow | 'new' | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const archive = useAction((id: string) => ({ path: `/transport/routes/${id}`, method: 'DELETE' }), { invalidate: ['transport-routes'], success: t('common.saved') });
  return (
    <div className="grid gap-3">
      <div className="flex justify-end"><Button onClick={() => setEditing('new')}><Plus />{t('transport.newRoute')}</Button></div>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-48" />}>
        {q.data?.length === 0 ? <EmptyState icon={<Bus />} title={t('transport.noRoutes')} body={t('transport.noRoutesHelp')} /> : null}
        <ul className="grid gap-3">
          {q.data?.map((r) => (
            <li key={r.id}>
              <Card>
                <CardHeader
                  title={r.name}
                  description={[r.vehicle ? t('transport.vehicleLine', { registration: r.vehicle.registration, capacity: r.vehicle.capacity }) : t('transport.noVehicle'), t('transport.studentCount', { count: r.students })].join(' · ')}
                  action={
                    <div className="flex gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setEditing(r)} aria-label={t('common.edit')}><Pencil /></Button>
                      <Button size="sm" variant="ghost" onClick={() => archive.mutate(r.id)} aria-label={t('transport.archive')}><Trash2 /></Button>
                    </div>
                  }
                />
                <CardBody className="grid gap-3">
                  {r.capacityWarning ? <Badge tone={r.capacityWarning === 'over' ? 'bad' : 'warn'}>{t(`transport.capacity.${r.capacityWarning}`)}</Badge> : null}
                  <ol className="grid gap-1 text-sm">
                    {r.stops.map((s) => (
                      <li key={s.id} className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex size-6 items-center justify-center rounded-full bg-surface-2 text-xs">{s.id ? r.stops.indexOf(s) + 1 : ''}</span>
                        <span className="font-medium">{s.name}</span>
                        <span className="text-muted">{[s.pickupTime, s.dropTime].filter(Boolean).join(' / ')}</span>
                        {s.distanceKm ? <span className="text-xs text-muted">{t('transport.km', { km: s.distanceKm })}</span> : null}
                        {s.latitude != null ? <MapPin className="size-3 text-success" aria-label={t('transport.hasLocation')} /> : null}
                      </li>
                    ))}
                  </ol>
                  <div><Button size="sm" variant="secondary" onClick={() => setOpen(open === r.id ? null : r.id)}><UserPlus />{t('transport.students')}</Button></div>
                  {open === r.id ? <RouteStudents route={r} /> : null}
                </CardBody>
              </Card>
            </li>
          ))}
        </ul>
      </QueryState>
      {editing ? <RouteDialog route={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

function RouteDialog({ route, onClose }: { route: RouteRow | null; onClose: () => void }) {
  const t = useTranslations();
  const vehicles = useScopedQuery<Vehicle[]>(['transport-vehicles'], '/transport/vehicles');
  const [name, setName] = useState(route?.name ?? '');
  const [vehicleId, setVehicleId] = useState(route?.vehicle?.id ?? '');
  const [stops, setStops] = useState<Stop[]>(route?.stops.map((s) => ({ ...s })) ?? [{ name: '' }]);
  const set = (i: number, patch: Partial<Stop>) => setStops(stops.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const here = (i: number) => navigator.geolocation?.getCurrentPosition((p) => set(i, { latitude: Number(p.coords.latitude.toFixed(6)), longitude: Number(p.coords.longitude.toFixed(6)) }), undefined, { enableHighAccuracy: true, timeout: 10_000 });
  const body = () => ({
    name, vehicleId: vehicleId || null,
    stops: stops.map((s) => ({ name: s.name, pickupTime: s.pickupTime || undefined, dropTime: s.dropTime || undefined, latitude: s.latitude ?? undefined, longitude: s.longitude ?? undefined, distanceKm: Number(s.distanceKm ?? 0) })),
  });
  const save = useAction(() => (route ? { path: `/transport/routes/${route.id}`, method: 'PUT', body: body() } : { path: '/transport/routes', method: 'POST', body: body() }), { invalidate: ['transport-routes'], success: t('common.saved'), onSuccess: onClose });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={route ? t('transport.editRoute') : t('transport.newRoute')} closeLabel={t('common.close')} className="max-w-2xl"
      footer={<Button onClick={() => save.mutate()} loading={save.isPending} disabled={name.trim().length < 2 || stops.some((s) => s.name.trim().length < 2)}>{t('common.save')}</Button>}>
      <div className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('transport.routeName')}><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} /></Field>
          <Field label={t('transport.vehicle')}>
            <Select value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
              <option value="">{t('transport.noVehicle')}</option>
              {vehicles.data?.map((v) => <option key={v.id} value={v.id}>{v.registration}</option>)}
            </Select>
          </Field>
        </div>
        <p className="text-sm font-medium">{t('transport.stops')}</p>
        <p className="text-xs text-muted">{t('transport.stopsHelp')}</p>
        <ol className="grid gap-3">
          {stops.map((s, i) => (
            <li key={i} className="grid gap-2 rounded-md border border-border p-3">
              <div className="flex items-end gap-2">
                <Field label={t('transport.stopName', { n: i + 1 })} className="flex-1"><Input value={s.name} onChange={(e) => set(i, { name: e.target.value })} maxLength={80} /></Field>
                {stops.length > 1 ? <Button size="sm" variant="ghost" onClick={() => setStops(stops.filter((_, j) => j !== i))} aria-label={t('common.delete')}><X /></Button> : null}
              </div>
              <div className="grid grid-cols-3 gap-2">
                <Field label={t('transport.pickupTime')}><Input type="time" value={s.pickupTime ?? ''} onChange={(e) => set(i, { pickupTime: e.target.value })} /></Field>
                <Field label={t('transport.dropTime')}><Input type="time" value={s.dropTime ?? ''} onChange={(e) => set(i, { dropTime: e.target.value })} /></Field>
                <Field label={t('transport.distance')}><Input type="number" inputMode="decimal" min={0} step="0.1" value={s.distanceKm ?? ''} onChange={(e) => set(i, { distanceKm: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                <MapPin className="size-3" />
                <span>{s.latitude != null ? `${s.latitude}, ${s.longitude}` : t('transport.noLocation')}</span>
                <Button size="sm" variant="ghost" onClick={() => here(i)}>{t('transport.useHere')}</Button>
              </div>
            </li>
          ))}
        </ol>
        <div><Button size="sm" variant="secondary" onClick={() => setStops([...stops, { name: '' }])} disabled={stops.length >= 60}><Plus />{t('transport.addStop')}</Button></div>
      </div>
    </Dialog>
  );
}

function RouteStudents({ route }: { route: RouteRow }) {
  const t = useTranslations();
  const q = useScopedQuery<Mapped[]>(['transport-route-students', route.id], `/transport/routes/${route.id}/students`);
  const [adding, setAdding] = useState(false);
  const remove = useAction((id: string) => ({ path: `/transport/students/${id}`, method: 'DELETE' }), { invalidate: ['transport-route-students', 'transport-routes'] });
  return (
    <div className="grid gap-2">
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-24" />}>
        {q.data?.length === 0 ? <p className="text-sm text-muted">{t('transport.noStudents')}</p> : null}
        <ul className="divide-y divide-border rounded-md border border-border text-sm">
          {q.data?.map((m) => (
            <li key={m.studentId} className="flex flex-wrap items-center gap-2 p-2">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{m.name}</p>
                <p className="text-xs text-muted">{[m.admissionNo, m.section, t('transport.stopsLine', { pickup: m.pickupStop ?? '–', drop: m.dropStop ?? '–' })].filter(Boolean).join(' · ')}</p>
              </div>
              {m.slab ? <Badge>{m.slab}</Badge> : <Badge tone="warn">{t('transport.noSlab')}</Badge>}
              <Button size="sm" variant="ghost" onClick={() => remove.mutate(m.studentId)} aria-label={t('common.delete')}><X /></Button>
            </li>
          ))}
        </ul>
      </QueryState>
      <div><Button size="sm" onClick={() => setAdding(true)}><UserPlus />{t('transport.addStudent')}</Button></div>
      {adding ? <MapDialog route={route} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

function MapDialog({ route, onClose }: { route: RouteRow; onClose: () => void }) {
  const t = useTranslations();
  const [search, setSearch] = useState('');
  const [student, setStudent] = useState<StudentSummary | null>(null);
  const [pickup, setPickup] = useState(route.stops[0]?.id ?? '');
  const [drop, setDrop] = useState(route.stops[0]?.id ?? '');
  const [assignFee, setAssignFee] = useState(true);
  const results = useScopedQuery<{ data: StudentSummary[] }>(['students', 'transport-search', search], search.length >= 2 ? `/students?q=${encodeURIComponent(search)}&limit=8` : null);
  const save = useAction(
    () => ({ path: `/transport/students/${student!.id}`, method: 'PUT', body: { routeId: route.id, pickupStopId: pickup, dropStopId: drop, assignFee } }),
    { invalidate: ['transport-route-students', 'transport-routes'], success: t('common.saved'), onSuccess: onClose },
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('transport.addStudent')} closeLabel={t('common.close')}
      footer={<Button onClick={() => save.mutate()} loading={save.isPending} disabled={!student}>{t('common.save')}</Button>}>
      <div className="grid gap-3">
        {student ? (
          <div className="flex items-center gap-2 rounded-md border border-border p-2 text-sm">
            <span className="flex-1 font-medium">{`${student.name} · ${student.className ?? ''}-${student.sectionName ?? ''}`}</span>
            <Button size="sm" variant="ghost" onClick={() => setStudent(null)} aria-label={t('common.delete')}><X /></Button>
          </div>
        ) : (
          <Field label={t('transport.findStudent')}>
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('common.searchPlaceholder')} autoFocus />
          </Field>
        )}
        {!student && results.data?.data.length ? (
          <ul className="divide-y divide-border rounded-md border border-border text-sm">
            {results.data.data.map((s) => <li key={s.id}><button type="button" className="w-full p-2 text-left hover:bg-surface-2" onClick={() => setStudent(s)}>{`${s.name} · ${s.admissionNo} · ${s.className ?? ''}-${s.sectionName ?? ''}`}</button></li>)}
          </ul>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('transport.pickupStop')}><Select value={pickup} onChange={(e) => setPickup(e.target.value)}>{route.stops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
          <Field label={t('transport.dropStop')}><Select value={drop} onChange={(e) => setDrop(e.target.value)}>{route.stops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={assignFee} onChange={(e) => setAssignFee(e.target.checked)} className="size-4" />{t('transport.assignFee')}</label>
      </div>
    </Dialog>
  );
}

// ───────────── vehicles ─────────────

function Vehicles() {
  const t = useTranslations();
  const q = useScopedQuery<Vehicle[]>(['transport-vehicles'], '/transport/vehicles');
  const [editing, setEditing] = useState<Vehicle | 'new' | null>(null);
  const archive = useAction((id: string) => ({ path: `/transport/vehicles/${id}`, method: 'DELETE' }), { invalidate: ['transport-vehicles', 'transport-routes'], success: t('common.saved') });
  return (
    <div className="grid gap-3">
      <div className="flex justify-end"><Button onClick={() => setEditing('new')}><Plus />{t('transport.newVehicle')}</Button></div>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-32" />}>
        {q.data?.length === 0 ? <EmptyState icon={<Bus />} title={t('transport.noVehicles')} /> : null}
        <ul className="grid gap-2 sm:grid-cols-2">
          {q.data?.map((v) => (
            <li key={v.id}>
              <Card className="flex items-start gap-3 p-4">
                <Bus className="mt-1 size-5 text-muted" />
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-semibold">{v.registration}</p>
                  <p className="text-muted">{t('transport.seats', { count: v.capacity })}</p>
                  {v.driverName ? <p>{t('transport.driverLine', { name: v.driverName })}</p> : null}
                  {v.attendantName ? <p>{t('transport.attendantLine', { name: v.attendantName })}</p> : null}
                </div>
                <Button size="sm" variant="ghost" onClick={() => setEditing(v)} aria-label={t('common.edit')}><Pencil /></Button>
                <Button size="sm" variant="ghost" onClick={() => archive.mutate(v.id)} aria-label={t('transport.archive')}><Trash2 /></Button>
              </Card>
            </li>
          ))}
        </ul>
      </QueryState>
      {editing ? <VehicleDialog vehicle={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

function VehicleDialog({ vehicle, onClose }: { vehicle: Vehicle | null; onClose: () => void }) {
  const t = useTranslations();
  const [f, setF] = useState({ registration: vehicle?.registration ?? '', capacity: String(vehicle?.capacity ?? 40), driverName: vehicle?.driverName ?? '', driverMobile: vehicle?.driverMobile ?? '', attendantName: vehicle?.attendantName ?? '', attendantMobile: vehicle?.attendantMobile ?? '' });
  const opt = (v: string) => (v.trim() ? v.trim() : undefined);
  const body = () => ({ registration: f.registration, capacity: Number(f.capacity), driverName: opt(f.driverName), driverMobile: opt(f.driverMobile), attendantName: opt(f.attendantName), attendantMobile: opt(f.attendantMobile) });
  const save = useAction(() => (vehicle ? { path: `/transport/vehicles/${vehicle.id}`, method: 'PUT', body: body() } : { path: '/transport/vehicles', method: 'POST', body: body() }), { invalidate: ['transport-vehicles', 'transport-routes'], success: t('common.saved'), onSuccess: onClose });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={vehicle ? t('transport.editVehicle') : t('transport.newVehicle')} closeLabel={t('common.close')}
      footer={<Button onClick={() => save.mutate()} loading={save.isPending} disabled={f.registration.trim().length < 4 || !(Number(f.capacity) > 0)}>{t('common.save')}</Button>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('transport.registration')}><Input value={f.registration} onChange={(e) => setF({ ...f, registration: e.target.value.toUpperCase() })} maxLength={20} /></Field>
        <Field label={t('transport.capacityLabel')}><Input type="number" inputMode="numeric" min={1} max={120} value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} /></Field>
        <Field label={t('transport.driver')}><Input value={f.driverName} onChange={(e) => setF({ ...f, driverName: e.target.value })} maxLength={80} /></Field>
        <Field label={t('transport.driverMobile')}><Input type="tel" inputMode="numeric" value={f.driverMobile} onChange={(e) => setF({ ...f, driverMobile: e.target.value.replace(/\D/g, '').slice(0, 10) })} /></Field>
        <Field label={t('transport.attendant')}><Input value={f.attendantName} onChange={(e) => setF({ ...f, attendantName: e.target.value })} maxLength={80} /></Field>
        <Field label={t('transport.attendantMobile')}><Input type="tel" inputMode="numeric" value={f.attendantMobile} onChange={(e) => setF({ ...f, attendantMobile: e.target.value.replace(/\D/g, '').slice(0, 10) })} /></Field>
      </div>
    </Dialog>
  );
}

// ───────────── fee slabs ─────────────

function Slabs() {
  const t = useTranslations();
  const q = useScopedQuery<Slab[]>(['transport-slabs'], '/transport/slabs');
  const [adding, setAdding] = useState(false);
  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted">{t('transport.slabsHelp')}</p>
      <div className="flex justify-end"><Button onClick={() => setAdding(true)}><Plus />{t('transport.newSlab')}</Button></div>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-32" />}>
        {q.data?.length === 0 ? <EmptyState title={t('transport.noSlabs')} /> : null}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {q.data?.map((s) => <StatTile key={s.id} label={`${s.name} · ${t('transport.upToKm', { km: s.maxKm })}`} value={inr(s.yearlyTotal)} sub={t('transport.installmentsCount', { count: s.installments })} />)}
        </div>
      </QueryState>
      {adding ? <SlabDialog onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

function SlabDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations();
  const heads = useScopedQuery<Array<{ id: string; code: string; name: string; kind: string }>>(['fee-heads'], '/fees/heads');
  const [name, setName] = useState('');
  const [maxKm, setMaxKm] = useState('');
  const [rows, setRows] = useState([{ name: 'Q1', dueOn: todayIso(), amount: '' }]);
  const head = heads.data?.find((h) => h.kind === 'transport') ?? heads.data?.[0];
  const save = useAction(
    () => ({ path: '/transport/slabs', method: 'POST', body: { name, maxKm: Number(maxKm), plan: rows.length === 1 ? 'annual' : rows.length === 12 ? 'monthly' : rows.length === 4 ? 'quarterly' : 'custom', installments: rows.map((r) => ({ name: r.name, dueOn: r.dueOn, lines: [{ headId: head!.id, amount: toPaise(r.amount) }] })) } }),
    { invalidate: ['transport-slabs'], success: t('common.saved'), onSuccess: onClose },
  );
  const valid = name.trim().length >= 2 && Number(maxKm) > 0 && !!head && rows.every((r) => r.name.trim() && r.dueOn && toPaise(r.amount) > 0);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('transport.newSlab')} closeLabel={t('common.close')}
      footer={<Button onClick={() => save.mutate()} loading={save.isPending} disabled={!valid}>{t('common.save')}</Button>}>
      <div className="grid gap-3">
        {heads.data && !head ? <p className="text-sm text-danger">{t('transport.noHead')}</p> : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('transport.slabName')}><Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('transport.slabPlaceholder')} maxLength={60} /></Field>
          <Field label={t('transport.maxKm')}><Input type="number" inputMode="decimal" min={0.1} step="0.1" value={maxKm} onChange={(e) => setMaxKm(e.target.value)} /></Field>
        </div>
        <p className="text-sm font-medium">{t('transport.installments')}</p>
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2">
            <Field label={t('transport.installmentName')}><Input value={r.name} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} /></Field>
            <Field label={t('transport.dueDate')}><Input type="date" value={r.dueOn} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, dueOn: e.target.value } : x)))} /></Field>
            <Field label={t('fees.amount')}><Input inputMode="decimal" value={r.amount} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} /></Field>
            <Button size="sm" variant="ghost" disabled={rows.length === 1} onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={t('common.delete')}><X /></Button>
          </div>
        ))}
        <div><Button size="sm" variant="secondary" disabled={rows.length >= 12} onClick={() => setRows([...rows, { name: `Q${rows.length + 1}`, dueOn: rows.at(-1)!.dueOn, amount: rows.at(-1)!.amount }])}><Plus />{t('transport.addInstallment')}</Button></div>
      </div>
    </Dialog>
  );
}

// ───────────── live ─────────────

function Live() {
  const t = useTranslations();
  const q = useScopedQuery<LiveTrip[]>(['transport-live'], '/transport/live', { refetchInterval: 30_000 });
  return (
    <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-32" />}>
      {q.data?.length === 0 ? <EmptyState icon={<Bus />} title={t('transport.noTrips')} /> : null}
      <ul className="grid gap-2">
        {q.data?.map((trip) => (
          <li key={trip.id}>
            <Card className="flex flex-wrap items-center gap-3 p-4">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{`${trip.route} · ${t(`transport.kind.${trip.kind}`)}`}</p>
                <p className="text-xs text-muted">{t('transport.tripLine', { start: clock(trip.startedAt), seen: clock(trip.lastSeenAt), boarded: trip.boarded, dropped: trip.dropped, absent: trip.absent })}</p>
              </div>
              <Badge tone={trip.running ? 'good' : undefined}>{trip.running ? t('transport.running') : t('transport.ended')}</Badge>
              {trip.mapUrl ? <Button size="sm" variant="secondary" asChild><a href={trip.mapUrl} target="_blank" rel="noreferrer"><ExternalLink />{t('transport.openMap')}</a></Button> : null}
            </Card>
          </li>
        ))}
      </ul>
    </QueryState>
  );
}

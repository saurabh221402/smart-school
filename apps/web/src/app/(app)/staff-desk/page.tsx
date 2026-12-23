'use client';

import { Badge, Button, Card, CardBody, CardHeader, Dialog, EmptyState, Field, Input, PageHeader, Select, Skeleton, StatTile, Textarea, toast } from '@smartschool/ui';
import { useQueryClient } from '@tanstack/react-query';
import { Check, LogIn, LogOut, MapPin, Plus, Upload, UserRoundCheck, X } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useState } from 'react';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { api, apiUpload } from '@/lib/api';
import { can } from '@/lib/nav';
import { ddmmyyyy, todayIso } from '@/lib/people-types';
import { useAction, useScopedQuery } from '@/lib/query';
import { useShellContext } from '@/lib/use-context';

type Tab = 'me' | 'register' | 'requests' | 'substitutes';

export default function StaffDeskPage() {
  return <Suspense><Desk /></Suspense>;
}

/** FR-STF-02..04 in one place: my check-in and leave, the staff register, leave approvals, substitutes. */
function Desk() {
  const t = useTranslations();
  const ctx = useShellContext().data;
  const sp = useSearchParams();
  const tabs: Tab[] = ctx ? ([
    can(ctx, 'staff.checkin') ? 'me' : null,
    can(ctx, 'staff.manage') ? 'register' : null,
    can(ctx, 'leave.staff.approve') ? 'requests' : null,
    can(ctx, 'timetable.manage') ? 'substitutes' : null,
  ].filter(Boolean) as Tab[]) : [];
  const [tab, setTab] = useState<Tab | null>((sp.get('tab') as Tab | null) ?? null);
  const active = tab && tabs.includes(tab) ? tab : tabs[0];
  if (!ctx) return <Skeleton className="h-64" />;
  return (
    <>
      <PageHeader title={t('staffDesk.title')} description={t('staffDesk.description')} />
      {tabs.length > 1 ? (
        <div role="tablist" className="mb-4 flex gap-1 overflow-x-auto rounded-lg bg-surface-2 p-1 text-sm">
          {tabs.map((k) => <button key={k} role="tab" type="button" aria-selected={active === k} onClick={() => setTab(k)} className={`flex-1 whitespace-nowrap rounded-md px-3 py-2 ${active === k ? 'bg-surface font-medium shadow-sm' : 'text-muted'}`}>{t(`staffDesk.tabs.${k}`)}</button>)}
        </div>
      ) : null}
      {active === 'me' ? <MyDesk /> : active === 'register' ? <Register /> : active === 'requests' ? <Requests /> : active === 'substitutes' ? <Substitutes initialDate={sp.get('date')} /> : null}
    </>
  );
}

const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '–');

function locate(): Promise<{ latitude?: number; longitude?: number }> {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) return resolve({});
    navigator.geolocation.getCurrentPosition((pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }), () => resolve({}), { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 });
  });
}

// ───────────── me ─────────────

interface MyDay { hasStaffRecord: boolean; today: { status: string; checkInAt: string | null; checkOutAt: string | null; outsideGeofence: boolean; distanceM: number | null } | null; month: Record<string, number> | null }
interface MyLeave { balances: Array<{ leaveTypeId: string; code: string; name: string; quota: number; used: number; pending: number; available: number | null }>; requests: Array<{ id: string; type: string; from: string; to: string; days: number; status: string; reason: string; comment: string | null }> }

function MyDesk() {
  const t = useTranslations();
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  const day = useScopedQuery<MyDay>(['staff-me'], '/staff-attendance/me');
  const leave = useScopedQuery<MyLeave>(['leave-me'], '/leave/me', { retry: false });
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState(false);
  const cancel = useAction((id: string) => ({ path: `/leave/requests/${id}/cancel`, method: 'POST' }), { invalidate: ['leave-me'] });
  const act = async (kind: 'check-in' | 'check-out') => {
    setBusy(true);
    try {
      const body = kind === 'check-in' ? await locate() : undefined;
      const r = await api<{ outsideGeofence: boolean }>(`/staff-attendance/${kind}`, { method: 'POST', body: body ?? {} });
      toast.success(kind === 'check-in' ? (r.outsideGeofence ? t('staffDesk.checkedInFlagged') : t('staffDesk.checkedIn')) : t('staffDesk.checkedOut'));
      await qc.invalidateQueries({ queryKey: ['staff-me'] });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const d = day.data;
  return (
    <div className="grid gap-4">
      <QueryState isLoading={day.isLoading} error={day.error} skeleton={<Skeleton className="h-40" />}>
        {d && !d.hasStaffRecord ? <EmptyState icon={<UserRoundCheck />} title={t('staffDesk.noRecord')} /> : null}
        {d?.hasStaffRecord ? (
          <Card>
            <CardBody className="grid gap-3 pt-4 sm:grid-cols-[1fr_auto] sm:items-center">
              <div>
                <p className="text-sm text-muted">{t('staffDesk.today')}</p>
                <p className="text-lg font-semibold">{d.today?.checkInAt ? t('staffDesk.inAt', { time: time(d.today.checkInAt) }) : t('staffDesk.notIn')}</p>
                {d.today?.checkOutAt ? <p className="text-sm text-muted">{t('staffDesk.outAt', { time: time(d.today.checkOutAt) })}</p> : null}
                {d.today?.outsideGeofence ? <Badge tone="warn" className="mt-1"><MapPin className="mr-1 size-3" />{t('staffDesk.outside')}</Badge> : null}
                {d.today && !d.today.checkInAt ? <Badge className="mt-1">{t(`staffDesk.status.${d.today.status as 'present'}`)}</Badge> : null}
              </div>
              {!d.today?.checkInAt ? <Button size="lg" onClick={() => void act('check-in')} loading={busy}><LogIn />{t('staffDesk.checkIn')}</Button>
                : !d.today.checkOutAt ? <Button size="lg" variant="secondary" onClick={() => void act('check-out')} loading={busy}><LogOut />{t('staffDesk.checkOut')}</Button> : null}
            </CardBody>
          </Card>
        ) : null}
        {d?.month ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {(['present', 'absent', 'half_day', 'on_leave'] as const).map((k) => <StatTile key={k} label={t(`staffDesk.status.${k}`)} value={String(d.month?.[k] ?? 0)} />)}
          </div>
        ) : null}
      </QueryState>
      {leave.data ? (
        <Card>
          <CardHeader title={t('staffDesk.myLeave')} action={<Button size="sm" onClick={() => setApplying(true)}><Plus />{t('staffDesk.apply')}</Button>} />
          <CardBody className="grid gap-4">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {leave.data.balances.map((b) => (
                <div key={b.leaveTypeId} className="rounded-md border border-border p-3">
                  <p className="text-xs text-muted">{b.name}</p>
                  <p className="text-lg font-semibold">{b.available === null ? '∞' : b.available}</p>
                  <p className="text-[11px] text-muted">{t('staffDesk.balanceLine', { used: b.used, pending: b.pending })}</p>
                </div>
              ))}
            </div>
            <ul className="divide-y divide-border text-sm">
              {leave.data.requests.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
                  <Badge>{r.type}</Badge>
                  <span>{`${ddmmyyyy(r.from)} → ${ddmmyyyy(r.to)} · ${t('staffDesk.days', { days: r.days })}`}</span>
                  <Badge tone={r.status === 'approved' ? 'good' : r.status === 'rejected' ? 'bad' : r.status === 'pending' ? 'warn' : undefined} className="ml-auto">{t(`staffDesk.leaveStatus.${r.status as 'pending'}`)}</Badge>
                  {r.status === 'pending' ? <Button size="sm" variant="ghost" onClick={() => cancel.mutate(r.id)}>{t('common.cancel')}</Button> : null}
                  {r.comment ? <p className="w-full text-xs text-muted">{r.comment}</p> : null}
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      ) : null}
      {applying && leave.data ? <ApplyDialog balances={leave.data.balances} onClose={() => setApplying(false)} /> : null}
    </div>
  );
}

function ApplyDialog({ balances, onClose }: { balances: MyLeave['balances']; onClose: () => void }) {
  const t = useTranslations();
  const [f, setF] = useState({ leaveTypeId: balances[0]?.leaveTypeId ?? '', fromDate: todayIso(), toDate: todayIso(), halfDay: false, reason: '' });
  const apply = useAction(() => ({ path: '/leave/requests', method: 'POST', body: f }), { invalidate: ['leave-me'], success: t('staffDesk.applied'), onSuccess: onClose });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('staffDesk.apply')} closeLabel={t('common.close')}
      footer={<Button onClick={() => apply.mutate()} loading={apply.isPending} disabled={f.reason.trim().length < 3}>{t('staffDesk.send')}</Button>}>
      <div className="grid gap-3">
        <Field label={t('staffDesk.type')}><Select value={f.leaveTypeId} onChange={(e) => setF({ ...f, leaveTypeId: e.target.value })}>{balances.map((b) => <option key={b.leaveTypeId} value={b.leaveTypeId}>{`${b.name}${b.available === null ? '' : ` (${b.available})`}`}</option>)}</Select></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('settingsPage.from')}><Input type="date" value={f.fromDate} onChange={(e) => setF({ ...f, fromDate: e.target.value, toDate: e.target.value > f.toDate ? e.target.value : f.toDate })} /></Field>
          <Field label={t('settingsPage.to')}><Input type="date" value={f.toDate} min={f.fromDate} onChange={(e) => setF({ ...f, toDate: e.target.value })} /></Field>
        </div>
        {f.fromDate === f.toDate ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.halfDay} onChange={(e) => setF({ ...f, halfDay: e.target.checked })} className="size-4" />{t('staffDesk.halfDay')}</label> : null}
        <Field label={t('staffDesk.reason')}><Textarea value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} maxLength={500} /></Field>
      </div>
    </Dialog>
  );
}

// ───────────── register (admin) ─────────────

interface DayRegister { date: string; staff: Array<{ staffId: string; name: string; employeeCode: string; designation: string | null; status: string | null; checkInAt: string | null; outsideGeofence: boolean; distanceM: number | null; source: string | null }> }
const STATUSES = ['present', 'absent', 'half_day', 'on_leave'] as const;

function Register() {
  const t = useTranslations();
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  const [date, setDate] = useState(todayIso());
  const q = useScopedQuery<DayRegister>(['staff-register', date], `/staff-attendance?date=${date}`);
  const [changes, setChanges] = useState<Record<string, string>>({});
  const save = useAction(() => ({ path: '/staff-attendance', method: 'PUT', body: { date, entries: Object.entries(changes).map(([staffId, status]) => ({ staffId, status })) } }), { invalidate: ['staff-register'], success: t('common.saved'), onSuccess: () => setChanges({}) });
  const setLocation = async () => {
    const pos = await locate();
    if (pos.latitude === undefined) return toast.error(t('staffDesk.noLocation'));
    try {
      await api('/staff-attendance/geofence', { method: 'PUT', body: pos });
      toast.success(t('staffDesk.locationSaved'));
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };
  const importCsv = async (file: File | undefined) => {
    if (!file) return;
    const form = new FormData();
    form.set('file', file);
    try {
      const r = await apiUpload<{ imported: number; errors: unknown[] }>('/staff-attendance/import', form);
      toast.success(t('staffDesk.imported', { imported: r.imported, errors: r.errors.length }));
      await qc.invalidateQueries({ queryKey: ['staff-register'] });
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t('exams.date')}><Input type="date" value={date} max={todayIso()} onChange={(e) => { setDate(e.target.value); setChanges({}); }} /></Field>
        <Button variant="secondary" onClick={() => setChanges(Object.fromEntries((q.data?.staff ?? []).filter((s) => !s.status).map((s) => [s.staffId, 'present'])))}><Check />{t('staffDesk.restPresent')}</Button>
        <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-border px-3 text-sm"><Upload className="size-4" />{t('staffDesk.importCsv')}<input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => void importCsv(e.target.files?.[0])} /></label>
        <Button variant="ghost" onClick={() => void setLocation()}><MapPin />{t('staffDesk.setLocation')}</Button>
      </div>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
        <Card className="divide-y divide-border">
          {q.data?.staff.map((s) => {
            const status = changes[s.staffId] ?? s.status;
            return (
              <div key={s.staffId} className="flex flex-wrap items-center gap-2 p-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{s.name}</p>
                  <p className="text-xs text-muted">{[s.employeeCode, s.designation, s.checkInAt ? t('staffDesk.inAt', { time: time(s.checkInAt) }) : null].filter(Boolean).join(' · ')}</p>
                  {s.outsideGeofence ? <Badge tone="warn" className="mt-1"><MapPin className="mr-1 size-3" />{s.distanceM !== null ? t('staffDesk.outsideBy', { m: s.distanceM }) : t('staffDesk.outside')}</Badge> : null}
                </div>
                <div className="flex flex-wrap gap-1">
                  {STATUSES.map((k) => (
                    <button key={k} type="button" aria-pressed={status === k} onClick={() => setChanges({ ...changes, [s.staffId]: k })}
                      className={`min-h-9 rounded-full border px-3 text-xs ${status === k ? (k === 'present' ? 'border-success bg-success-soft text-success' : k === 'absent' ? 'border-danger bg-danger-soft text-danger' : 'border-warning bg-warning-soft text-warning') : 'border-border text-muted'}`}>
                      {t(`staffDesk.status.${k}`)}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </Card>
      </QueryState>
      {Object.keys(changes).length ? (
        <div className="sticky bottom-20 flex justify-end rounded-lg border border-border bg-surface p-3 pr-20 shadow-sm md:bottom-4 md:pr-3">
          <Button onClick={() => save.mutate()} loading={save.isPending}>{t('staffDesk.saveCount', { count: Object.keys(changes).length })}</Button>
        </div>
      ) : null}
    </div>
  );
}

// ───────────── leave approvals ─────────────

interface LeaveRow { id: string; name: string; type: string; typeName: string; from: string; to: string; days: number; reason: string; status: string; comment: string | null }

function Requests() {
  const t = useTranslations();
  const [status, setStatus] = useState('pending');
  const q = useScopedQuery<LeaveRow[]>(['leave-requests', status], `/leave/requests?status=${status}`);
  const decide = useAction((v: { id: string; decision: 'approve' | 'reject' }) => ({ path: `/leave/requests/${v.id}/decision`, method: 'POST', body: { decision: v.decision } }), { invalidate: ['leave-requests', 'inbox'], success: t('common.saved') });
  return (
    <div className="grid gap-3">
      <div className="max-w-xs"><Field label={t('platformPage.status')}><Select value={status} onChange={(e) => setStatus(e.target.value)}>{(['pending', 'approved', 'rejected', 'cancelled'] as const).map((k) => <option key={k} value={k}>{t(`staffDesk.leaveStatus.${k}`)}</option>)}</Select></Field></div>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-48" />}>
        {q.data?.length === 0 ? <EmptyState title={t('inbox.empty')} /> : null}
        <ul className="grid gap-2">
          {q.data?.map((r) => (
            <li key={r.id}>
              <Card className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{`${r.name} · ${r.typeName}`}</p>
                  <p className="text-sm text-muted">{`${ddmmyyyy(r.from)} → ${ddmmyyyy(r.to)} · ${t('staffDesk.days', { days: r.days })} · ${r.reason}`}</p>
                </div>
                {r.status === 'pending' ? (
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => decide.mutate({ id: r.id, decision: 'approve' })}><Check />{t('common.approve')}</Button>
                    <Button size="sm" variant="secondary" onClick={() => decide.mutate({ id: r.id, decision: 'reject' })}><X />{t('common.reject')}</Button>
                  </div>
                ) : <Badge>{t(`staffDesk.leaveStatus.${r.status as 'pending'}`)}</Badge>}
              </Card>
            </li>
          ))}
        </ul>
      </QueryState>
    </div>
  );
}

// ───────────── substitutes ─────────────

interface Board { date: string; absent: Array<{ name: string }>; periods: Array<{ slotId: string; period: string; startTime: string; section: string; subject: string | null; absentTeacher: string; substitute: { id: string; name: string } | null; candidates: Array<{ membershipId: string; name: string; load: number }> }> }

function Substitutes({ initialDate }: { initialDate: string | null }) {
  const t = useTranslations();
  const [date, setDate] = useState(initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate) ? initialDate : todayIso());
  const q = useScopedQuery<Board>(['substitutions', date], `/substitutions?date=${date}`);
  const [pick, setPick] = useState<Record<string, string>>({});
  const assign = useAction((v: { slotId: string; membershipId: string }) => ({ path: '/substitutions', method: 'POST', body: { date, slotId: v.slotId, substituteMembershipId: v.membershipId } }), { invalidate: ['substitutions', 'inbox'], success: t('staffDesk.assigned') });
  const remove = useAction((id: string) => ({ path: `/substitutions/${id}`, method: 'DELETE' }), { invalidate: ['substitutions'] });
  return (
    <div className="grid gap-3">
      <div className="max-w-xs"><Field label={t('exams.date')}><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field></div>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-48" />}>
        {q.data && q.data.periods.length === 0 ? <EmptyState icon={<UserRoundCheck />} title={t('staffDesk.allCovered')} body={q.data.absent.length ? t('staffDesk.absentList', { names: q.data.absent.map((a) => a.name).join(', ') }) : undefined} /> : null}
        <ul className="grid gap-2">
          {q.data?.periods.map((p) => (
            <li key={p.slotId}>
              <Card className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{`${p.period} (${p.startTime}) · ${p.section}${p.subject ? ` · ${p.subject}` : ''}`}</p>
                  <p className="text-sm text-muted">{t('staffDesk.insteadOf', { name: p.absentTeacher })}</p>
                </div>
                {p.substitute ? (
                  <div className="flex items-center gap-2"><Badge tone="good">{p.substitute.name}</Badge><Button size="sm" variant="ghost" onClick={() => remove.mutate(p.substitute!.id)} aria-label={t('timetable.clear')}><X /></Button></div>
                ) : p.candidates.length ? (
                  <div className="flex gap-2">
                    <Select aria-label={t('timetable.teacher')} value={pick[p.slotId] ?? p.candidates[0]!.membershipId} onChange={(e) => setPick({ ...pick, [p.slotId]: e.target.value })} className="min-w-40">
                      {p.candidates.map((c) => <option key={c.membershipId} value={c.membershipId}>{t('staffDesk.candidate', { name: c.name, load: c.load })}</option>)}
                    </Select>
                    <Button size="sm" onClick={() => assign.mutate({ slotId: p.slotId, membershipId: pick[p.slotId] ?? p.candidates[0]!.membershipId })}>{t('staffDesk.assign')}</Button>
                  </div>
                ) : <Badge tone="bad">{t('staffDesk.noneFree')}</Badge>}
              </Card>
            </li>
          ))}
        </ul>
      </QueryState>
    </div>
  );
}

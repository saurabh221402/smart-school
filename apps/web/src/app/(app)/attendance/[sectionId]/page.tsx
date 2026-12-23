'use client';

import type { MarkAttendance } from '@smartschool/contracts';
import { Badge, Button, EmptyState, Skeleton, toast } from '@smartschool/ui';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CalendarOff, Lock } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { api, ApiError } from '@/lib/api';
import { cacheRoster, cachedRoster, queueMark } from '@/lib/offline';
import { ddmmyyyy, todayIso } from '@/lib/people-types';
import { useScopedQuery } from '@/lib/query';

type Status = 'present' | 'absent' | 'late' | 'half_day' | 'on_leave';
interface Roster {
  date: string;
  section: { id: string; label: string };
  workingDay: boolean;
  holiday: string | null;
  editable: boolean;
  session: { markedAt: string; markedBy: string | null } | null;
  /** FR-ATT-00: twice-daily / period-wise parts of the day (the day itself is derived). */
  mode?: 'daily' | 'twice_daily' | 'period_wise';
  parts?: Array<{ slot: string; label: string; time: string | null; subject: string | null; marked: boolean; canMark: boolean }>;
  slotLabel?: string;
  subject?: string | null;
  students: Array<{ id: string; rollNo: number | null; name: string; status: Status; approvedLeave: boolean }>;
}

const TONE: Record<Status, string> = {
  present: 'border-border bg-surface',
  absent: 'border-danger bg-danger-soft text-danger',
  late: 'border-warning bg-warning-soft text-warning',
  half_day: 'border-warning bg-warning-soft text-warning',
  on_leave: 'border-brand/40 bg-brand-soft text-brand',
};

export default function MarkPage() {
  return (
    <Suspense>
      <Mark />
    </Suspense>
  );
}

/**
 * FR-ATT-01 one-tap marking: everyone starts present; tap a child to apply the chosen mark,
 * tap again to make them present. Save sends only the exceptions (works on 2G).
 */
function Mark() {
  const t = useTranslations();
  const router = useRouter();
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  const { sectionId } = useParams<{ sectionId: string }>();
  const sp = useSearchParams();
  const date = sp.get('date') ?? todayIso();
  const slot = sp.get('slot') ?? 'day';
  const path = `/attendance/sections/${sectionId}?date=${date}${slot !== 'day' ? `&slot=${slot}` : ''}`;
  const q = useScopedQuery<Roster>(['roster', sectionId, date, slot], path);
  const [overrides, setOverrides] = useState<Record<string, Status>>({});
  const [mode, setMode] = useState<Exclude<Status, 'present'>>('absent');
  const [saving, setSaving] = useState(false);
  const offline = q.error instanceof ApiError && q.error.code === 'NETWORK';
  // FR-ATT-02: the last roster loaded on this phone works without a network.
  const [cached] = useState(() => (typeof window === 'undefined' ? null : cachedRoster<Roster>(sectionId, date, slot)));
  const r = q.data ?? (offline ? cached ?? undefined : undefined);
  useEffect(() => {
    if (q.data) cacheRoster(sectionId, date, q.data, slot);
  }, [q.data, sectionId, date, slot]);

  const partName = (label: string) => (label === 'am' || label === 'pm' ? t(`attendance.half.${label}`) : label);
  const status = (id: string, base: Status): Status => overrides[id] ?? base;
  const counts = useMemo(() => {
    const c: Record<Status, number> = { present: 0, absent: 0, late: 0, half_day: 0, on_leave: 0 };
    for (const s of r?.students ?? []) c[status(s.id, s.status)]++;
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- status reads overrides
  }, [r, overrides]);

  const toggle = (id: string, base: Status) => {
    if (!r?.editable) return;
    const cur = status(id, base);
    setOverrides((o) => ({ ...o, [id]: cur === 'present' ? mode : 'present' }));
  };

  const save = async () => {
    if (!r) return;
    const body: MarkAttendance = { absent: [], late: [], half_day: [], on_leave: [] };
    for (const s of r.students) {
      const st = status(s.id, s.status);
      if (st !== 'present') body[st].push(s.id);
    }
    setSaving(true);
    const queueIt = () => {
      queueMark({ sectionId, date, slot, body, clientMarkedAt: new Date().toISOString() });
      toast.success(t('attendance.savedOffline'));
      router.push('/attendance');
    };
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setSaving(false);
      queueIt();
      return;
    }
    try {
      const res = await api<{ notified: number }>(path, { method: 'PUT', body });
      toast.success(res.notified ? t('attendance.savedNotified', { n: res.notified }) : t('attendance.saved'));
      void qc.invalidateQueries({ queryKey: ['attendance-sections'] });
      void qc.invalidateQueries({ queryKey: ['roster'] });
      void qc.invalidateQueries({ queryKey: ['inbox-count'] });
      router.push('/attendance');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'NETWORK') queueIt();
      else toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="pb-24">
      <Link href="/attendance" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-foreground"><ArrowLeft className="size-4" />{t('nav.attendance')}</Link>
      {offline && r ? <p role="status" className="mb-3 rounded-md bg-warning-soft px-3 py-2 text-sm text-warning">{t('attendance.offlineRoster')}</p> : null}
      <QueryState isLoading={q.isLoading} error={offline && r ? null : q.error} retry={() => void q.refetch()} skeleton={<Skeleton className="h-96" />}>
        {r ? (
          <>
            <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
              <div>
                <h1 className="text-2xl font-semibold tracking-tight">{t('attendance.markSection', { section: r.section.label })}</h1>
                <p className="text-sm text-muted">
                  {ddmmyyyy(r.date)}
                  {r.slotLabel ? ` · ${partName(r.slotLabel)}${r.subject ? ` · ${r.subject}` : ''}` : ''}
                  {r.session ? ` · ${t('attendance.lastSaved', { name: r.session.markedBy ?? '' })}` : ''}
                </p>
              </div>
              {r.editable ? (
                <div role="radiogroup" aria-label={t('attendance.tapToMark')} className="flex flex-wrap gap-1 rounded-lg border border-border bg-surface p-1">
                  {(['absent', 'late', 'half_day', 'on_leave'] as const).map((m) => (
                    <button key={m} role="radio" aria-checked={mode === m} onClick={() => setMode(m)} className={`rounded-md px-3 py-1.5 text-sm font-medium ${mode === m ? 'bg-brand text-brand-foreground' : 'text-muted'}`}>
                      {t(`attendance.status.${m}`)}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            {r.parts?.length && slot === 'day' ? (
              <div className="mb-4 grid gap-2">
                <p className="text-sm text-muted">{t('attendance.partsHelp')}</p>
                <ul className="flex flex-wrap gap-2">
                  {r.parts.map((part) => (
                    <li key={part.slot}>
                      {part.canMark ? (
                        <Link href={`/attendance/${sectionId}?date=${date}&slot=${part.slot}`} className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm ${part.marked ? 'border-success bg-success-soft text-success' : 'border-warning bg-warning-soft text-warning'}`}>
                          <span className="font-medium">{partName(part.label)}</span>
                          {part.subject ? <span className="text-xs opacity-80">{part.subject}</span> : null}
                        </Link>
                      ) : (
                        <span className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm ${part.marked ? 'border-success text-success' : 'border-border text-muted'}`}>{`${partName(part.label)}${part.subject ? ` · ${part.subject}` : ''}`}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {!r.workingDay ? <EmptyState icon={<CalendarOff />} title={r.holiday ? t('attendance.holidayNamed', { name: r.holiday }) : t('attendance.notWorkingDay')} /> : null}
            {r.workingDay && !r.editable && !(r.parts?.length && slot === 'day') ? <p className="mb-3 flex items-center gap-2 rounded-md bg-surface-2 px-3 py-2 text-sm text-muted"><Lock className="size-4" />{t('attendance.readOnly')}</p> : null}

            {r.workingDay ? (
              <>
                <p className="mb-2 text-xs text-muted">{t('attendance.tapHelp', { mode: t(`attendance.status.${mode}`) })}</p>
                <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {r.students.map((s) => {
                    const st = status(s.id, s.status);
                    return (
                      <li key={s.id}>
                        <button
                          type="button"
                          onClick={() => toggle(s.id, s.status)}
                          aria-pressed={st !== 'present'}
                          disabled={!r.editable}
                          className={`flex min-h-14 w-full items-center gap-3 rounded-lg border px-3 py-2 text-left transition-colors duration-100 ${TONE[st]}`}
                        >
                          <span className="w-7 shrink-0 text-right font-mono text-sm tabular-nums opacity-70">{s.rollNo ?? '–'}</span>
                          <span className="min-w-0 flex-1 truncate font-medium text-foreground">{s.name}</span>
                          {st !== 'present' ? <Badge tone={st === 'absent' ? 'bad' : st === 'on_leave' ? 'brand' : 'warn'}>{t(`attendance.status.${st}`)}</Badge> : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            ) : null}

            {r.editable && r.workingDay ? (
              <div className="fixed inset-x-0 bottom-16 z-30 border-t border-border bg-surface/95 p-3 backdrop-blur md:bottom-0 md:left-60">
                <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
                  <p className="text-sm">
                    <span className="font-semibold text-success">{t('attendance.presentN', { n: counts.present + counts.late })}</span>
                    {' · '}
                    <span className="font-semibold text-danger">{t('attendance.absentN', { n: counts.absent })}</span>
                    {counts.on_leave ? ` · ${t('attendance.leaveN', { n: counts.on_leave })}` : ''}
                  </p>
                  <Button size="lg" onClick={() => void save()} loading={saving}>{r.session ? t('attendance.update') : t('common.save')}</Button>
                </div>
              </div>
            ) : null}
          </>
        ) : null}
      </QueryState>
    </div>
  );
}

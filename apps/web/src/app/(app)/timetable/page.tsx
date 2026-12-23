'use client';

import { Button, Card, CardBody, CardHeader, Dialog, EmptyState, Field, Input, PageHeader, Select, Skeleton, Switch, toast } from '@smartschool/ui';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type DragEvent, useState } from 'react';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { TimetableGenerate } from '@/components/timetable-generate';
import { api } from '@/lib/api';
import { can, scopeOf } from '@/lib/nav';
import type { ClassesResponse } from '@/lib/people-types';
import { useAction, useScopedQuery } from '@/lib/query';
import { useShellContext } from '@/lib/use-context';

interface Period { id: string; order?: number; name: string; startTime: string; endTime: string; isBreak: boolean }
interface Schedule { id?: string; name?: string; days: number[]; periods: Period[] }
interface Slot { id?: string; day: number; periodId: string; subjectId?: string | null; subject: string | null; teacherMembershipId?: string | null; teacher?: string | null; room: string | null; section?: string }
interface SectionGrid { section: { id: string; label: string; room: string | null }; schedule: Schedule | null; subjects: Array<{ id: string; name: string; code: string; teachers: Array<{ membershipId: string; name: string }> }>; slots: Slot[] }

const DAYS = [1, 2, 3, 4, 5, 6, 7] as const;

export default function TimetablePage() {
  const t = useTranslations();
  const ctx = useShellContext().data;
  if (!ctx) return <Skeleton className="h-64" />;
  if (can(ctx, 'timetable.manage')) return <Manage />;
  if (scopeOf(ctx, 'homework.view') === 'S') return <ChildTimetable />;
  return (
    <>
      <PageHeader title={t('timetable.myTitle')} />
      <MyWeek />
    </>
  );
}

/** Weekly grid shared by every view; cells come from `cell(day, period)`. */
function Grid({ schedule, cell, today }: { schedule: Schedule; cell: (day: number, p: Period) => React.ReactNode; today?: number }) {
  const t = useTranslations();
  const days = DAYS.filter((d) => schedule.days.includes(d));
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full min-w-[640px] border-collapse text-sm">
        <thead className="bg-surface-2 text-xs text-muted">
          <tr>
            <th className="w-24 px-2 py-2 text-left">{t('timetable.period')}</th>
            {days.map((d) => <th key={d} className={`px-2 py-2 text-left ${d === today ? 'text-brand' : ''}`}>{t(`timetable.days.${d}`)}</th>)}
          </tr>
        </thead>
        <tbody>
          {schedule.periods.map((p) => (
            <tr key={p.id} className="border-t border-border">
              <td className="px-2 py-1.5 align-top"><span className="font-medium">{p.name}</span><span className="block text-[11px] text-muted">{`${p.startTime}–${p.endTime}`}</span></td>
              {p.isBreak ? <td colSpan={days.length} className="bg-surface-2 px-2 text-center text-xs text-muted">{t('timetable.break')}</td> : days.map((d) => <td key={d} className={`p-1 align-top ${d === today ? 'bg-brand-soft/40' : ''}`}>{cell(d, p)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SlotCard({ s }: { s: Slot }) {
  return (
    <div className="min-h-12 rounded-md bg-brand-soft px-2 py-1 text-brand">
      <p className="font-medium leading-tight">{s.subject ?? '–'}</p>
      <p className="text-[11px] leading-tight opacity-80">{[s.section, s.teacher, s.room].filter(Boolean).join(' · ')}</p>
    </div>
  );
}

// ───────────── teacher ─────────────

function MyWeek() {
  const t = useTranslations();
  const q = useScopedQuery<{ today: number; schedule: Schedule | null; slots: Slot[]; substitutions: Array<{ periodId: string; section: string; subject: string | null }> }>(['timetable-me'], '/timetable/me');
  return (
    <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
      {q.data?.substitutions.length ? (
        <Card className="mb-4 border-warning/50">
          <CardHeader title={t('timetable.substitutionsToday')} />
          <CardBody><ul className="grid gap-1 text-sm">{q.data.substitutions.map((s) => <li key={s.periodId}>{`${q.data!.schedule?.periods.find((p) => p.id === s.periodId)?.name ?? ''} · ${s.section} · ${s.subject ?? ''}`}</li>)}</ul></CardBody>
        </Card>
      ) : null}
      {q.data?.schedule ? (
        <Grid schedule={q.data.schedule} today={q.data.today} cell={(d, p) => { const s = q.data!.slots.find((x) => x.day === d && x.periodId === p.id); return s ? <SlotCard s={s} /> : null; }} />
      ) : <EmptyState icon={<CalendarClock />} title={t('timetable.notReady')} />}
    </QueryState>
  );
}

// ───────────── parent ─────────────

function ChildTimetable() {
  const t = useTranslations();
  const kids = useScopedQuery<{ data: Array<{ id: string; name: string }> }>(['students', 'mine'], '/students?limit=20');
  const [picked, setPicked] = useState<string | null>(null);
  const studentId = picked ?? kids.data?.data[0]?.id ?? null;
  const q = useScopedQuery<{ schedule: Schedule | null; slots: Slot[] }>(['timetable-child', studentId], studentId ? `/timetable/students/${studentId}` : null);
  return (
    <>
      <PageHeader title={t('nav.timetable')} />
      {(kids.data?.data.length ?? 0) > 1 ? (
        <div className="mb-4 flex flex-wrap gap-2">{kids.data!.data.map((k) => <button key={k.id} type="button" aria-pressed={k.id === studentId} onClick={() => setPicked(k.id)} className={`min-h-10 rounded-full border px-4 text-sm ${k.id === studentId ? 'border-brand bg-brand-soft text-brand' : 'border-border'}`}>{k.name}</button>)}</div>
      ) : null}
      <QueryState isLoading={q.isLoading || kids.isLoading} error={q.error ?? kids.error} skeleton={<Skeleton className="h-64" />}>
        {q.data?.schedule ? <Grid schedule={q.data.schedule} cell={(d, p) => { const s = q.data!.slots.find((x) => x.day === d && x.periodId === p.id); return s ? <SlotCard s={s} /> : null; }} /> : <EmptyState icon={<CalendarClock />} title={t('timetable.notReady')} />}
      </QueryState>
    </>
  );
}

// ───────────── principal / admin ─────────────

function Manage() {
  const t = useTranslations();
  const [tab, setTab] = useState<'sections' | 'generate' | 'bells' | 'mine'>('sections');
  return (
    <>
      <PageHeader title={t('nav.timetable')} description={t('timetable.description')} />
      <div role="tablist" className="mb-4 flex gap-1 overflow-x-auto rounded-lg bg-surface-2 p-1 text-sm">
        {(['sections', 'generate', 'bells', 'mine'] as const).map((k) => (
          <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)} className={`flex-1 rounded-md px-3 py-2 ${tab === k ? 'bg-surface font-medium shadow-sm' : 'text-muted'}`}>{t(`timetable.tabs.${k}`)}</button>
        ))}
      </div>
      {tab === 'sections' ? <SectionEditor /> : tab === 'generate' ? <TimetableGenerate /> : tab === 'bells' ? <BellEditor /> : <MyWeek />}
    </>
  );
}

function BellEditor() {
  const t = useTranslations();
  const q = useScopedQuery<Schedule | null>(['bell-schedule'], '/timetable/bell-schedule');
  return (
    <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
      {q.isSuccess ? <BellForm key={q.dataUpdatedAt} initial={q.data ?? { days: [1, 2, 3, 4, 5, 6], periods: DEFAULT_PERIODS }} fresh={!q.data} /> : null}
      {q.isSuccess && !q.data ? <p className="mt-2 text-sm text-muted">{t('timetable.defaultHint')}</p> : null}
    </QueryState>
  );
}

const DEFAULT_PERIODS: Period[] = [
  ['P1', '08:00', '08:40'], ['P2', '08:40', '09:20'], ['P3', '09:20', '10:00'], ['Break', '10:00', '10:20', true], ['P4', '10:20', '11:00'], ['P5', '11:00', '11:40'], ['P6', '11:40', '12:20'], ['Lunch', '12:20', '12:50', true], ['P7', '12:50', '13:30'], ['P8', '13:30', '14:10'],
].map(([name, startTime, endTime, isBreak], i) => ({ id: `new-${i}`, name: name as string, startTime: startTime as string, endTime: endTime as string, isBreak: !!isBreak }));

function BellForm({ initial, fresh }: { initial: Schedule; fresh: boolean }) {
  const t = useTranslations();
  const [days, setDays] = useState(initial.days);
  const [periods, setPeriods] = useState<Period[]>(initial.periods);
  const save = useAction(() => ({ path: '/timetable/bell-schedule', method: 'PUT', body: { days, periods: periods.map(({ name, startTime, endTime, isBreak }) => ({ name, startTime, endTime, isBreak })) } }), { invalidate: ['bell-schedule', 'timetable-section'], success: t('common.saved') });
  const set = (i: number, patch: Partial<Period>) => setPeriods(periods.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  return (
    <Card>
      <CardBody className="grid gap-4 pt-4">
        <fieldset>
          <legend className="mb-2 text-sm font-medium">{t('timetable.workingDays')}</legend>
          <div className="flex flex-wrap gap-2">
            {DAYS.map((d) => { const on = days.includes(d); return <button key={d} type="button" aria-pressed={on} onClick={() => setDays(on ? days.filter((x) => x !== d) : [...days, d].sort())} className={`min-h-10 min-w-12 rounded-full border px-3 text-sm ${on ? 'border-brand bg-brand-soft text-brand' : 'border-border'}`}>{t(`timetable.days.${d}`)}</button>; })}
          </div>
        </fieldset>
        <div className="grid gap-2">
          {periods.map((p, i) => (
            <div key={p.id} className="grid grid-cols-[1fr_6.5rem_6.5rem_auto_auto] items-center gap-2">
              <Input aria-label={t('timetable.period')} value={p.name} onChange={(e) => set(i, { name: e.target.value })} />
              <Input aria-label={t('exams.start')} type="time" value={p.startTime} onChange={(e) => set(i, { startTime: e.target.value })} />
              <Input aria-label={t('timetable.end')} type="time" value={p.endTime} onChange={(e) => set(i, { endTime: e.target.value })} />
              <label className="flex items-center gap-1 text-xs text-muted"><Switch checked={p.isBreak} onCheckedChange={(v) => set(i, { isBreak: v })} aria-label={t('timetable.break')} />{t('timetable.break')}</label>
              <Button variant="ghost" size="sm" aria-label={t('common.delete')} onClick={() => setPeriods(periods.filter((_, j) => j !== i))}><Trash2 /></Button>
            </div>
          ))}
          <Button variant="secondary" size="sm" className="justify-self-start" onClick={() => { const last = periods.at(-1); setPeriods([...periods, { id: `new-${Date.now()}`, name: `P${periods.filter((x) => !x.isBreak).length + 1}`, startTime: last?.endTime ?? '08:00', endTime: last?.endTime ?? '08:40', isBreak: false }]); }}><Plus />{t('timetable.addPeriod')}</Button>
        </div>
        <div><Button onClick={() => save.mutate()} loading={save.isPending}>{fresh ? t('timetable.createSchedule') : t('common.save')}</Button></div>
      </CardBody>
    </Card>
  );
}

function SectionEditor() {
  const t = useTranslations();
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  const classes = useScopedQuery<ClassesResponse>(['classes'], '/academics/classes');
  const sections = (classes.data?.classes ?? []).flatMap((c) => c.sections.map((s) => ({ id: s.id, label: `${c.name}-${s.name}` })));
  const [picked, setPicked] = useState<string | null>(null);
  const sectionId = picked ?? sections[0]?.id ?? null;
  const q = useScopedQuery<SectionGrid>(['timetable-section', sectionId], sectionId ? `/timetable/sections/${sectionId}` : null);
  const [editing, setEditing] = useState<{ day: number; period: Period } | null>(null);
  const [drag, setDrag] = useState<Slot | null>(null);

  const put = async (body: { day: number; periodId: string; subjectId: string | null; teacherMembershipId: string | null; room: string | null }) => {
    await api(`/timetable/sections/${sectionId}/slots`, { method: 'PUT', body });
  };
  const onDrop = async (e: DragEvent, day: number, p: Period) => {
    e.preventDefault();
    if (!drag || (drag.day === day && drag.periodId === p.id)) return;
    try {
      // Move: free the source first so the same teacher can land in the new period.
      await put({ day: drag.day, periodId: drag.periodId, subjectId: null, teacherMembershipId: null, room: null });
      try {
        await put({ day, periodId: p.id, subjectId: drag.subjectId ?? null, teacherMembershipId: drag.teacherMembershipId ?? null, room: drag.room });
      } catch (err) {
        await put({ day: drag.day, periodId: drag.periodId, subjectId: drag.subjectId ?? null, teacherMembershipId: drag.teacherMembershipId ?? null, room: drag.room }).catch(() => {});
        throw err;
      }
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDrag(null);
      void qc.invalidateQueries({ queryKey: ['timetable-section'] });
    }
  };

  return (
    <QueryState isLoading={classes.isLoading} error={classes.error} skeleton={<Skeleton className="h-64" />}>
      <div className="mb-4 max-w-xs">
        <Field label={t('timetable.section')}>
          <Select value={sectionId ?? ''} onChange={(e) => setPicked(e.target.value)}>{sections.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</Select>
        </Field>
      </div>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
        {q.data && !q.data.schedule ? <EmptyState icon={<CalendarClock />} title={t('timetable.noBells')} body={t('timetable.noBellsBody')} /> : null}
        {q.data?.schedule ? (
          <>
            <p className="mb-2 text-xs text-muted">{t('timetable.editHint')}</p>
            <Grid
              schedule={q.data.schedule}
              cell={(d, p) => {
                const s = q.data!.slots.find((x) => x.day === d && x.periodId === p.id);
                return (
                  <button type="button" onClick={() => setEditing({ day: d, period: p })} draggable={!!s} onDragStart={() => s && setDrag(s)} onDragOver={(e) => e.preventDefault()} onDrop={(e) => void onDrop(e, d, p)}
                    className="block w-full rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`${t(`timetable.days.${d as 1}`)} ${p.name}`}>
                    {s ? <SlotCard s={s} /> : <span className="grid min-h-12 place-items-center rounded-md border border-dashed border-border text-muted"><Plus className="size-4" /></span>}
                  </button>
                );
              }}
            />
          </>
        ) : null}
        {editing && q.data ? <CellDialog grid={q.data} day={editing.day} period={editing.period} onClose={() => setEditing(null)} save={put} /> : null}
      </QueryState>
    </QueryState>
  );
}

function CellDialog({ grid, day, period, onClose, save }: { grid: SectionGrid; day: number; period: Period; onClose: () => void; save: (b: { day: number; periodId: string; subjectId: string | null; teacherMembershipId: string | null; room: string | null }) => Promise<void> }) {
  const t = useTranslations();
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  const current = grid.slots.find((x) => x.day === day && x.periodId === period.id);
  const teachers = useScopedQuery<Array<{ membershipId: string; name: string }>>(['teachers'], '/academics/teachers');
  const [subjectId, setSubjectId] = useState(current?.subjectId ?? '');
  const [teacherId, setTeacherId] = useState(current?.teacherMembershipId ?? '');
  const [room, setRoom] = useState(current?.room ?? grid.section.room ?? '');
  const [busy, setBusy] = useState(false);
  const subjectTeachers = grid.subjects.find((s) => s.id === subjectId)?.teachers ?? [];
  const others = (teachers.data ?? []).filter((x) => !subjectTeachers.some((s) => s.membershipId === x.membershipId));
  const submit = async (clear = false) => {
    setBusy(true);
    try {
      await save({ day, periodId: period.id, subjectId: clear ? null : subjectId || null, teacherMembershipId: clear ? null : teacherId || null, room: clear ? null : room.trim() || null });
      await qc.invalidateQueries({ queryKey: ['timetable-section'] });
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`${grid.section.label} · ${t(`timetable.days.${day as 1}`)} · ${period.name}`} closeLabel={t('common.close')}
      footer={<div className="flex w-full justify-between gap-2">{current ? <Button variant="ghost" onClick={() => void submit(true)} disabled={busy}><Trash2 />{t('timetable.clear')}</Button> : <span />}<Button onClick={() => void submit()} loading={busy} disabled={!subjectId}>{t('common.save')}</Button></div>}>
      <div className="grid gap-3">
        <Field label={t('marks.subject')}>
          <Select value={subjectId} onChange={(e) => { setSubjectId(e.target.value); const first = grid.subjects.find((s) => s.id === e.target.value)?.teachers[0]; if (first && !teacherId) setTeacherId(first.membershipId); }}>
            <option value="">{t('marks.noGrade')}</option>
            {grid.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </Field>
        <Field label={t('timetable.teacher')}>
          <Select value={teacherId} onChange={(e) => setTeacherId(e.target.value)}>
            <option value="">{t('marks.noGrade')}</option>
            {subjectTeachers.length ? <optgroup label={t('timetable.subjectTeachers')}>{subjectTeachers.map((x) => <option key={x.membershipId} value={x.membershipId}>{x.name}</option>)}</optgroup> : null}
            <optgroup label={t('timetable.allTeachers')}>{others.map((x) => <option key={x.membershipId} value={x.membershipId}>{x.name}</option>)}</optgroup>
          </Select>
        </Field>
        <Field label={t('timetable.room')} optionalLabel={t('common.optional')}><Input value={room} onChange={(e) => setRoom(e.target.value)} maxLength={30} /></Field>
      </div>
    </Dialog>
  );
}

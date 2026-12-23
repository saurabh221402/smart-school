'use client';

import { Badge, Button, Card, CardBody, CardHeader, EmptyState, Input, Select, Skeleton, Switch, toast } from '@smartschool/ui';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, Sparkles, Wand2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useAction, useScopedQuery } from '@/lib/query';
import { QueryState, useErrorMessage } from './query-state';

interface Requirements { periodsPerWeek: number; classes: Array<{ classId: string; name: string; sections: Array<{ id: string; name: string }>; subjects: Array<{ subjectId: string; name: string; periodsPerWeek: number; teachers: Record<string, string | null> }>; total: number }> }
interface Availability { days: number[]; periods: Array<{ id: string; name: string }>; teachers: Array<{ membershipId: string; name: string; blocked: Array<{ day: number; periodId: string }> }> }
interface Problem { kind: 'section_overfull' | 'teacher_overloaded' | 'unplaced'; section?: string; subject?: string; teacher?: string; needed?: number; available?: number; missing?: number }
interface Draft { sectionIds: string[]; lessons: number; placedCount: number; noTeacher: string[]; problems: Problem[]; slots: unknown[] }

/** FR-TTB-02: lessons a week per class subject, teacher blocks, generate a draft and apply it. */
export function TimetableGenerate() {
  const t = useTranslations();
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  const req = useScopedQuery<Requirements>(['tt-requirements'], '/timetable/requirements', { retry: false });
  const [keepExisting, setKeepExisting] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [seed, setSeed] = useState(1);
  const generate = async (nextSeed = seed) => {
    setBusy(true);
    try {
      setDraft(await api<Draft>('/timetable/generate', { method: 'POST', body: { keepExisting, seed: nextSeed } }));
      setSeed(nextSeed);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const apply = useAction(() => ({ path: '/timetable/apply', method: 'POST', body: { sectionIds: draft!.sectionIds, slots: draft!.slots } }), {
    invalidate: ['timetable-section', 'tt-requirements'], success: t('timetableGen.applied'),
    onSuccess: () => { setDraft(null); void qc.invalidateQueries({ queryKey: ['timetable-me'] }); },
  });
  const problemText = (p: Problem) =>
    p.kind === 'section_overfull' ? t('timetableGen.problems.section', { section: p.section ?? '', needed: p.needed ?? 0, available: p.available ?? 0 })
      : p.kind === 'teacher_overloaded' ? t('timetableGen.problems.teacher', { teacher: p.teacher ?? '', needed: p.needed ?? 0, available: p.available ?? 0 })
        : t('timetableGen.problems.unplaced', { section: p.section ?? '', subject: p.subject ?? '', missing: p.missing ?? 0 });
  return (
    <div className="grid gap-4">
      <QueryState isLoading={req.isLoading} error={req.error} skeleton={<Skeleton className="h-48" />}>
        {req.data ? (
          <>
            <p className="text-sm text-muted">{t('timetableGen.help', { n: req.data.periodsPerWeek })}</p>
            <div className="grid gap-3 lg:grid-cols-2">{req.data.classes.map((c) => <ClassRequirements key={c.classId} cls={c} capacity={req.data!.periodsPerWeek} />)}</div>
            <Availability />
            <Card>
              <CardBody className="flex flex-wrap items-center gap-3 pt-4">
                <label className="flex items-center gap-2 text-sm"><Switch checked={keepExisting} onCheckedChange={setKeepExisting} aria-label={t('timetableGen.keepExisting')} />{t('timetableGen.keepExisting')}</label>
                <Button onClick={() => void generate()} loading={busy}><Wand2 />{t('timetableGen.generate')}</Button>
                {draft ? <Button variant="ghost" onClick={() => void generate(seed + 1)} disabled={busy}><Sparkles />{t('timetableGen.tryAnother')}</Button> : null}
              </CardBody>
            </Card>
            {draft ? (
              <Card>
                <CardHeader title={t('timetableGen.draftTitle')} description={t('timetableGen.placed', { placed: draft.placedCount, total: draft.lessons })} />
                <CardBody className="grid gap-3">
                  {draft.problems.length ? (
                    <ul className="grid gap-2 text-sm">{draft.problems.map((p, i) => <li key={i} className="flex gap-2 rounded-md bg-warning-soft p-2 text-warning"><AlertTriangle className="mt-0.5 size-4 shrink-0" />{problemText(p)}</li>)}</ul>
                  ) : <p className="flex items-center gap-2 text-sm text-success"><Check className="size-4" />{t('timetableGen.clashFree')}</p>}
                  {draft.noTeacher.length ? <p className="text-xs text-muted">{t('timetableGen.noTeacher', { list: draft.noTeacher.slice(0, 8).join(', ') })}</p> : null}
                  <div><Button onClick={() => apply.mutate()} loading={apply.isPending} disabled={!draft.slots.length}>{keepExisting ? t('timetableGen.applyAdd') : t('timetableGen.applyReplace')}</Button></div>
                </CardBody>
              </Card>
            ) : null}
          </>
        ) : null}
      </QueryState>
      {req.error ? <EmptyState title={t('timetableGen.needBells')} /> : null}
    </div>
  );
}

function ClassRequirements({ cls, capacity }: { cls: Requirements['classes'][number]; capacity: number }) {
  const t = useTranslations();
  const [values, setValues] = useState<Record<string, string>>(Object.fromEntries(cls.subjects.map((s) => [s.subjectId, String(s.periodsPerWeek)])));
  const total = Object.values(values).reduce((sum, v) => sum + (Number(v) || 0), 0);
  const save = useAction(() => ({ path: `/timetable/requirements/${cls.classId}`, method: 'PUT', body: { subjects: cls.subjects.map((s) => ({ subjectId: s.subjectId, periodsPerWeek: Math.max(0, Math.min(20, Number(values[s.subjectId]) || 0)) })) } }), { invalidate: ['tt-requirements'], success: t('common.saved') });
  return (
    <Card>
      <CardHeader title={t('timetableGen.classTitle', { name: cls.name })} description={cls.sections.map((s) => s.name).join(', ')}
        action={<Badge tone={total > capacity ? 'bad' : total === 0 ? undefined : 'good'}>{t('timetableGen.total', { total, capacity })}</Badge>} />
      <CardBody className="grid gap-2">
        {cls.subjects.map((s) => (
          <div key={s.subjectId} className="grid grid-cols-[1fr_4.5rem] items-center gap-2 text-sm">
            <div className="min-w-0">
              <p className="truncate">{s.name}</p>
              <p className="truncate text-xs text-muted">{cls.sections.map((sec) => `${sec.name}: ${s.teachers[sec.id] ?? '–'}`).join(' · ')}</p>
            </div>
            <Input aria-label={t('timetableGen.perWeek', { subject: s.name })} type="number" inputMode="numeric" min={0} max={20} value={values[s.subjectId] ?? ''} onChange={(e) => setValues({ ...values, [s.subjectId]: e.target.value })} />
          </div>
        ))}
        <div><Button size="sm" onClick={() => save.mutate()} loading={save.isPending}>{t('common.save')}</Button></div>
      </CardBody>
    </Card>
  );
}

function Availability() {
  const t = useTranslations();
  const q = useScopedQuery<Availability>(['tt-availability'], '/timetable/availability');
  const [teacher, setTeacher] = useState('');
  const [blocked, setBlocked] = useState<Set<string> | null>(null);
  const current = q.data?.teachers.find((x) => x.membershipId === teacher);
  const cells = blocked ?? new Set(current?.blocked.map((b) => `${b.day}|${b.periodId}`) ?? []);
  const save = useAction(() => ({ path: `/timetable/availability/${teacher}`, method: 'PUT', body: { blocked: [...cells].map((k) => ({ day: Number(k.split('|')[0]), periodId: k.split('|')[1]! })) } }), { invalidate: ['tt-availability'], success: t('common.saved'), onSuccess: () => setBlocked(null) });
  if (!q.data) return null;
  return (
    <Card>
      <CardHeader title={t('timetableGen.availability')} description={t('timetableGen.availabilityHelp')} />
      <CardBody className="grid gap-3">
        <div className="max-w-xs">
          <Select aria-label={t('timetable.teacher')} value={teacher} onChange={(e) => { setTeacher(e.target.value); setBlocked(null); }}>
            <option value="">{t('timetableGen.pickTeacher')}</option>
            {q.data.teachers.map((x) => <option key={x.membershipId} value={x.membershipId}>{`${x.name}${x.blocked.length ? ` (${x.blocked.length})` : ''}`}</option>)}
          </Select>
        </div>
        {teacher ? (
          <>
            <div className="overflow-x-auto">
              <table className="text-xs">
                <thead><tr><th />{q.data.days.map((d) => <th key={d} className="px-1 py-1">{t(`timetable.days.${d as 1}`)}</th>)}</tr></thead>
                <tbody>
                  {q.data.periods.map((p) => (
                    <tr key={p.id}>
                      <th className="pr-2 text-left font-normal text-muted">{p.name}</th>
                      {q.data!.days.map((d) => {
                        const k = `${d}|${p.id}`;
                        const off = cells.has(k);
                        return <td key={k} className="p-0.5"><button type="button" aria-pressed={off} aria-label={`${t(`timetable.days.${d as 1}`)} ${p.name}`} onClick={() => { const n = new Set(cells); if (off) n.delete(k); else n.add(k); setBlocked(n); }} className={`size-9 rounded-md border ${off ? 'border-danger bg-danger-soft' : 'border-border bg-surface'}`} /></td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div><Button size="sm" onClick={() => save.mutate()} loading={save.isPending} disabled={!blocked}>{t('common.save')}</Button></div>
          </>
        ) : null}
      </CardBody>
    </Card>
  );
}

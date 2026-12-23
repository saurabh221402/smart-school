'use client';

import { Badge, Button, Card, CardBody, CardHeader, Dialog, Field, Input, Skeleton, StatTile, toast } from '@smartschool/ui';
import { AlertTriangle, KeyRound, LogIn } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { inr } from '@/lib/fees';
import { useAction, useScopedQuery } from '@/lib/query';
import { QueryState } from './query-state';

interface Progress {
  flags: Array<{ kind: 'attendance_low' | 'marks_falling' | 'fees_overdue' | 'homework_missing'; detail: Record<string, number | string> }>;
  attendance?: { pct: number | null; days: number; absent: number; trend: Array<{ month: string; pct: number | null }> };
  marks?: Array<{ examId: string; name: string; percent: number | null; classAverage: number | null; subjects: Array<{ subject: string; percent: number | null; classAverage: number | null }> }>;
  homework?: { due: number; submitted: number; rate: number | null };
  fees?: { due: number; overdue: number };
  remark?: string | null;
}

const fmt = (n: number | null | undefined) => (n === null || n === undefined ? '–' : `${Math.round(n)}%`);

/** FR-DSH-06 one-page progress: early-warning flags, attendance, marks vs class, homework, fees. */
export function ProgressCard({ studentId }: { studentId: string }) {
  const t = useTranslations();
  const q = useScopedQuery<Progress>(['student-progress', studentId], `/analytics/students/${studentId}`);
  const p = q.data;
  return (
    <Card>
      <CardHeader title={t('progress.title')} />
      <CardBody>
        <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-40" />}>
          {p ? (
            <div className="grid gap-4">
              {p.flags.length ? (
                <ul className="grid gap-1">
                  {p.flags.map((f) => (
                    <li key={f.kind} className="flex items-center gap-2 rounded-md bg-warning-soft px-3 py-2 text-sm text-warning">
                      <AlertTriangle className="size-4 shrink-0" />
                      {t(`progress.flags.${f.kind}`, Object.fromEntries(Object.entries(f.detail).map(([k, v]) => [k, k === 'amount' ? inr(Number(v)) : typeof v === 'number' ? Math.round(v) : v])))}
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-success">{t('progress.noFlags')}</p>}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {p.attendance ? <StatTile label={t('progress.attendance')} value={fmt(p.attendance.pct)} sub={t('progress.absentDays', { n: p.attendance.absent })} tone={p.flags.some((f) => f.kind === 'attendance_low') ? 'bad' : 'neutral'} /> : null}
                {p.marks?.length ? <StatTile label={t('progress.lastExam')} value={fmt(p.marks.at(-1)!.percent)} sub={t('progress.classAvg', { pct: fmt(p.marks.at(-1)!.classAverage) })} /> : null}
                {p.homework ? <StatTile label={t('progress.homework')} value={fmt(p.homework.rate)} sub={t('progress.homeworkSub', { submitted: p.homework.submitted, due: p.homework.due })} /> : null}
                {p.fees ? <StatTile label={t('progress.overdue')} value={inr(p.fees.overdue)} sub={t('progress.dueTotal', { amount: inr(p.fees.due) })} tone={p.fees.overdue ? 'bad' : 'neutral'} /> : null}
              </div>
              {p.marks && p.marks.length > 0 ? (
                <div>
                  <p className="mb-2 text-sm font-medium">{t('progress.examsVsClass')}</p>
                  <div className="flex h-28 items-end gap-3" role="img" aria-label={t('progress.examsVsClass')}>
                    {p.marks.map((m) => (
                      <div key={m.examId} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
                        <div className="flex h-full w-full items-end justify-center gap-0.5">
                          <span className="w-1/2 rounded-t bg-brand" style={{ height: `${m.percent ?? 0}%` }} title={fmt(m.percent)} />
                          <span className="w-1/2 rounded-t bg-border" style={{ height: `${m.classAverage ?? 0}%` }} title={fmt(m.classAverage)} />
                        </div>
                        <span className="line-clamp-1 text-[10px] text-muted">{m.name}</span>
                      </div>
                    ))}
                  </div>
                  <p className="mt-1 text-[11px] text-muted">{t('progress.legend')}</p>
                </div>
              ) : null}
              {p.attendance && p.attendance.trend.length > 1 ? (
                <div className="flex flex-wrap gap-2 text-xs">
                  {p.attendance.trend.map((x) => <Badge key={x.month} tone={(x.pct ?? 100) < 75 ? 'bad' : undefined}>{`${x.month.slice(5)}/${x.month.slice(2, 4)}: ${fmt(x.pct)}`}</Badge>)}
                </div>
              ) : null}
              {p.remark ? <p className="rounded-md border border-border p-3 text-sm">{p.remark}</p> : null}
            </div>
          ) : null}
        </QueryState>
      </CardBody>
    </Card>
  );
}

interface LoginStatus { allowed: boolean; hasLogin: boolean; username: string | null; mobile: string | null; lastLoginAt: string | null }

/** FR-AUTH-08 student account: created by the school, visible to parents with the last sign-in. */
export function StudentLoginCard({ studentId, canManage }: { studentId: string; canManage: boolean }) {
  const t = useTranslations();
  const q = useScopedQuery<LoginStatus>(['student-login', studentId], `/students/${studentId}/login`);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<{ username: string | null; password: string | null } | null>(null);
  const remove = useAction(() => ({ path: `/students/${studentId}/login`, method: 'DELETE' }), { invalidate: ['student-login'], success: t('common.saved') });
  const s = q.data;
  if (s && !s.allowed && !s.hasLogin && !canManage) return null;
  return (
    <Card>
      <CardHeader title={t('studentLogin.title')} />
      <CardBody>
        <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-20" />}>
          {s ? (
            <div className="grid gap-2 text-sm">
              {!s.allowed && !s.hasLogin ? <p className="text-muted">{t('studentLogin.off')}</p> : null}
              {s.hasLogin ? (
                <>
                  <p><KeyRound className="mr-1 inline size-4" />{s.username ? t('studentLogin.username', { username: s.username }) : t('studentLogin.mobile', { mobile: s.mobile ?? '' })}</p>
                  <p className="text-muted"><LogIn className="mr-1 inline size-4" />{s.lastLoginAt ? t('studentLogin.lastLogin', { when: new Date(s.lastLoginAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }) }) : t('studentLogin.never')}</p>
                  {canManage ? <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => remove.mutate()}>{t('studentLogin.remove')}</Button> : null}
                </>
              ) : s.allowed && canManage ? <Button size="sm" className="justify-self-start" onClick={() => setCreating(true)}>{t('studentLogin.create')}</Button> : null}
              {created ? (
                <div className="rounded-md border border-brand/40 bg-brand-soft p-3 text-brand">
                  <p className="font-medium">{t('studentLogin.shareOnce')}</p>
                  {created.username ? <p className="font-mono">{`${created.username} / ${created.password ?? ''}`}</p> : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </QueryState>
      </CardBody>
      {creating ? <CreateLogin studentId={studentId} onClose={() => setCreating(false)} onCreated={setCreated} /> : null}
    </Card>
  );
}

function CreateLogin({ studentId, onClose, onCreated }: { studentId: string; onClose: () => void; onCreated: (v: { username: string | null; password: string | null }) => void }) {
  const t = useTranslations();
  const [mobile, setMobile] = useState('');
  const create = useAction(() => ({ path: `/students/${studentId}/login`, method: 'POST', body: mobile.trim() ? { mobile } : {} }), {
    invalidate: ['student-login'],
    onSuccess: (r) => { const v = r as { username: string | null; password: string | null }; onCreated(v); toast.success(t('studentLogin.created')); onClose(); },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('studentLogin.create')} description={t('studentLogin.createHint')} closeLabel={t('common.close')}
      footer={<Button onClick={() => create.mutate()} loading={create.isPending}>{mobile.trim() ? t('studentLogin.useMobile') : t('studentLogin.makeUsername')}</Button>}>
      <Field label={t('studentLogin.ownMobile')} optionalLabel={t('common.optional')} hint={t('studentLogin.ownMobileHint')}>
        <Input type="tel" inputMode="tel" value={mobile} onChange={(e) => setMobile(e.target.value)} />
      </Field>
    </Dialog>
  );
}

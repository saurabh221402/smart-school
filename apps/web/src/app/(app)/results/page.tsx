'use client';

import { Badge, Button, Card, CardBody, CardHeader, EmptyState, Field, PageHeader, Select, Skeleton, Switch, toast } from '@smartschool/ui';
import { useQueryClient } from '@tanstack/react-query';
import { Award, BarChart3, CalendarRange, Download, FileText, RefreshCw, Send, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useState } from 'react';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { api } from '@/lib/api';
import { allTerms, type Schemes } from '@/lib/exams';
import { can, scopeOf } from '@/lib/nav';
import { ddmmyyyy } from '@/lib/people-types';
import { useAction, useScopedQuery } from '@/lib/query';
import { useShellContext } from '@/lib/use-context';

export default function ResultsPage() {
  return <Suspense><Results /></Suspense>;
}

function Results() {
  const ctx = useShellContext().data;
  if (!ctx) return <Skeleton className="h-64" />;
  if (scopeOf(ctx, 'results.view') === 'S') return <FamilyResults />;
  return <StaffResults manage={can(ctx, 'exams.configure')} publish={can(ctx, 'results.publish')} />;
}

// ───────────── staff: readiness board, generation, publishing (FR-EXM-05/06) ─────────────

interface Overview {
  term: { id: string; name: string; scheme: string };
  classes: Array<{
    classId: string; name: string;
    publication: { publishedAt: string; canUnpublish: boolean; holdForDues: boolean } | null;
    sections: Array<{ sectionId: string; name: string; students: number; sheetsSubmitted: number; sheetsTotal: number; reportCards: number; run: { id: string; status: string; done: number; total: number } | null }>;
  }>;
}

function StaffResults({ manage, publish }: { manage: boolean; publish: boolean }) {
  const t = useTranslations();
  const schemes = useScopedQuery<Schemes>(['exam-schemes'], '/exams/schemes');
  const terms = allTerms(schemes.data);
  const [termId, setTermId] = useState<string | null>(null);
  const active = termId ?? terms[0]?.id ?? null;
  const running = (o?: Overview) => !!o?.classes.some((c) => c.sections.some((s) => s.run && ['queued', 'running'].includes(s.run.status)));
  const q = useScopedQuery<Overview>(['results-overview', active], manage && active ? `/results/terms/${active}` : null, { refetchInterval: (query) => (running(query.state.data) ? 2500 : false) });
  const classes = (schemes.data?.classes ?? []).filter((c) => terms.find((x) => x.id === active)?.classIds.includes(c.id));
  return (
    <>
      <PageHeader title={t('results.title')} description={t('results.description')} />
      <QueryState isLoading={schemes.isLoading} error={schemes.error} skeleton={<Skeleton className="h-64" />}>
        {terms.length === 0 ? <EmptyState icon={<Award />} title={t('marks.noExams')} body={t('marks.noExamsBody')} action={manage ? <Button asChild><Link href="/exams">{t('exams.title')}</Link></Button> : undefined} /> : (
          <>
            <div className="mb-4 max-w-sm">
              <Field label={t('exams.term')}>
                <Select value={active ?? ''} onChange={(e) => setTermId(e.target.value)}>{terms.map((x) => <option key={x.id} value={x.id}>{`${x.name} · ${x.schemeName}`}</option>)}</Select>
              </Field>
            </div>
            {!manage ? (
              <div className="flex flex-wrap gap-2">
                {classes.map((c) => <Button key={c.id} asChild variant="secondary"><Link href={`/results/analysis?termId=${active}&classId=${c.id}`}><BarChart3 />{t('results.analysisFor', { cls: c.name })}</Link></Button>)}
              </div>
            ) : (
              <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
                <div className="grid gap-4">
                  {q.data?.classes.map((c) => <ClassCard key={c.classId} termId={active!} c={c} publish={publish} />)}
                </div>
              </QueryState>
            )}
          </>
        )}
      </QueryState>
    </>
  );
}

function ClassCard({ termId, c, publish }: { termId: string; c: Overview['classes'][number]; publish: boolean }) {
  const t = useTranslations();
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  const [hold, setHold] = useState(false);
  const ready = c.sections.every((s) => s.students === 0 || s.reportCards >= s.students);
  const doPublish = useAction(() => ({ path: `/results/terms/${termId}/publish`, method: 'POST', body: { classId: c.classId, holdForDues: hold } }), { invalidate: ['results-overview'], success: t('results.publishedToast') });
  const unpublish = useAction(() => ({ path: `/results/terms/${termId}/unpublish`, method: 'POST', body: { classId: c.classId } }), { invalidate: ['results-overview'], success: t('results.unpublishedToast') });
  const generate = async (sectionId: string) => {
    try {
      await api(`/results/terms/${termId}/sections/${sectionId}/generate`, { method: 'POST' });
      toast.success(t('results.generating'));
      await qc.invalidateQueries({ queryKey: ['results-overview'] });
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };
  return (
    <Card>
      <CardHeader
        title={t('results.classTitle', { cls: c.name })}
        description={c.publication ? t('results.publishedOn', { date: ddmmyyyy(c.publication.publishedAt.slice(0, 10)) }) : undefined}
        action={<Button asChild variant="ghost" size="sm"><Link href={`/results/analysis?termId=${termId}&classId=${c.classId}`}><BarChart3 />{t('results.analysis')}</Link></Button>}
      />
      <CardBody className="grid gap-3">
        <ul className="grid gap-2">
          {c.sections.map((s) => {
            const busy = s.run && ['queued', 'running'].includes(s.run.status);
            return (
              <li key={s.sectionId} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-border p-3">
                <div className="min-w-0 basis-full sm:basis-auto sm:flex-1">
                  <p className="font-medium">{`${c.name}-${s.name}`}</p>
                  <p className="text-xs text-muted">{t('results.sectionStatus', { submitted: s.sheetsSubmitted, total: s.sheetsTotal, cards: s.reportCards, students: s.students })}</p>
                </div>
                {busy ? <Badge tone="brand">{t('results.progress', { done: s.run!.done, total: s.run!.total })}</Badge> : null}
                {s.run?.status === 'failed' ? <Badge tone="bad">{t('results.failed')}</Badge> : null}
                {!c.publication ? (
                  <Button size="sm" variant="secondary" disabled={!!busy || s.students === 0} onClick={() => void generate(s.sectionId)}>
                    {s.reportCards ? <RefreshCw /> : <FileText />}{s.reportCards ? t('results.regenerate') : t('results.generate')}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
        {publish ? (
          c.publication ? (
            c.publication.canUnpublish ? <div><Button variant="secondary" onClick={() => unpublish.mutate()} loading={unpublish.isPending}><Undo2 />{t('results.unpublish')}</Button></div> : null
          ) : (
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-sm"><Switch checked={hold} onCheckedChange={setHold} aria-label={t('results.holdForDues')} />{t('results.holdForDues')}</label>
              <Button onClick={() => doPublish.mutate()} loading={doPublish.isPending} disabled={!ready}><Send />{t('results.publish')}</Button>
              {!ready ? <span className="text-xs text-muted">{t('results.notReady')}</span> : null}
            </div>
          )
        ) : null}
      </CardBody>
    </Card>
  );
}

// ───────────── parents: published results, report card, exam schedule ─────────────

interface Child { id: string; name: string; className: string | null }
interface StudentResults {
  terms: Array<{ termId: string; name: string; reportCardId: string | null; status: string | null; result: { percent: number | null; grade: string | null; subjects: Array<{ name: string; percent: number | null; grade: string | null }> } | null }>;
  trend: Array<{ examId: string; name: string; percent: number | null }>;
  schedule: Array<{ exam: string; subject: string; date: string; startTime: string | null; maxMarks: number }>;
}

function FamilyResults() {
  const t = useTranslations();
  const sp = useSearchParams();
  const kids = useScopedQuery<{ data: Child[] }>(['students', 'mine'], '/students?limit=20');
  const list = kids.data?.data ?? [];
  const [picked, setPicked] = useState<string | null>(sp.get('student'));
  const studentId = picked ?? list[0]?.id ?? null;
  return (
    <>
      <PageHeader title={t('results.title')} description={t('results.familyDescription')} />
      <QueryState isLoading={kids.isLoading} error={kids.error} skeleton={<Skeleton className="h-64" />}>
        {list.length > 1 ? (
          <div className="mb-4 flex flex-wrap gap-2">
            {list.map((k) => (
              <button key={k.id} type="button" aria-pressed={k.id === studentId} onClick={() => setPicked(k.id)} className={`min-h-10 rounded-full border px-4 text-sm ${k.id === studentId ? 'border-brand bg-brand-soft text-brand' : 'border-border'}`}>{k.name}</button>
            ))}
          </div>
        ) : null}
        {studentId ? <ChildResults studentId={studentId} /> : <EmptyState title={t('states.emptyTitle')} />}
      </QueryState>
    </>
  );
}

function ChildResults({ studentId }: { studentId: string }) {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const q = useScopedQuery<StudentResults>(['student-results', studentId], `/results/students/${studentId}`);
  const download = async (id: string) => {
    try {
      const r = await api<{ url: string }>(`/results/report-cards/${id}/url`);
      window.open(r.url, '_blank', 'noopener');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };
  return (
    <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
      <div className="grid gap-4">
        {q.data?.schedule.length ? (
          <Card>
            <CardHeader title={t('results.upcoming')} />
            <CardBody>
              <ul className="divide-y divide-border">
                {q.data.schedule.map((x) => (
                  <li key={`${x.exam}-${x.subject}-${x.date}`} className="flex items-center gap-3 py-2">
                    <CalendarRange className="size-4 text-muted" />
                    <span className="flex-1"><span className="font-medium">{x.subject}</span><span className="block text-xs text-muted">{x.exam}</span></span>
                    <span className="text-sm tabular-nums">{ddmmyyyy(x.date)}{x.startTime ? ` · ${x.startTime}` : ''}</span>
                  </li>
                ))}
              </ul>
            </CardBody>
          </Card>
        ) : null}
        {q.data?.terms.filter((x) => x.result).map((term) => (
          <Card key={term.termId}>
            <CardHeader title={term.name} description={term.result?.percent !== null && term.result?.percent !== undefined ? t('results.overall', { pct: term.result.percent.toFixed(1), grade: term.result.grade ?? '–' }) : undefined}
              action={term.reportCardId ? <Button size="sm" onClick={() => void download(term.reportCardId!)}><Download />{t('results.reportCard')}</Button> : undefined} />
            <CardBody>
              <ul className="grid gap-2">
                {term.result?.subjects.map((s) => (
                  <li key={s.name} className="grid grid-cols-[1fr_auto_2.5rem] items-center gap-3 text-sm">
                    <span>{s.name}</span>
                    <span className="h-2 w-28 overflow-hidden rounded-full bg-surface-2"><span className="block h-full rounded-full bg-brand" style={{ width: `${s.percent ?? 0}%` }} /></span>
                    <span className="text-right font-medium">{s.grade ?? '–'}</span>
                  </li>
                ))}
              </ul>
            </CardBody>
          </Card>
        ))}
        {q.data && q.data.terms.some((x) => x.status === 'withheld') ? <p className="text-sm text-warning">{t('results.withheld')}</p> : null}
        {q.data && !q.data.terms.some((x) => x.result) && !q.data.schedule.length ? <EmptyState icon={<Award />} title={t('results.noneYet')} /> : null}
        {q.data && q.data.trend.length > 1 ? (
          <Card>
            <CardHeader title={t('results.trend')} />
            <CardBody>
              <div className="flex h-32 items-end gap-2" role="img" aria-label={t('results.trend')}>
                {q.data.trend.map((x) => (
                  <div key={x.examId} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
                    <span className="text-xs tabular-nums">{Math.round(x.percent ?? 0)}</span>
                    <span className="w-full rounded-t bg-brand/80" style={{ height: `${Math.max(4, x.percent ?? 0)}%` }} />
                    <span className="line-clamp-1 text-[10px] text-muted">{x.name}</span>
                  </div>
                ))}
              </div>
            </CardBody>
          </Card>
        ) : null}
      </div>
    </QueryState>
  );
}

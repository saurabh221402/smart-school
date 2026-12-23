'use client';

import { Badge, Button, Card, PageHeader, Skeleton, toast } from '@smartschool/ui';
import { ArrowLeft, Check, Paperclip, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { api } from '@/lib/api';
import { ddmmyyyy } from '@/lib/people-types';
import { useAction, useScopedQuery } from '@/lib/query';

interface Subs {
  homework: { id: string; title: string; dueOn: string };
  students: Array<{ studentId: string; rollNo: number | null; name: string; submission: { id: string; status: 'submitted' | 'checked' | 'redo'; note: string | null; remark: string | null; files: number; late: boolean } | null }>;
}

/** FR-HW-02 who submitted, open their work, mark checked or ask to redo. */
export default function SubmissionsPage() {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const { id } = useParams<{ id: string }>();
  const q = useScopedQuery<Subs>(['homework-subs', id], `/homework/${id}/submissions`);
  const check = useAction((v: { id: string; status: 'checked' | 'redo' }) => ({ path: `/homework/submissions/${v.id}`, method: 'PATCH', body: { status: v.status } }), { invalidate: ['homework-subs', 'homework'] });
  const open = async (submissionId: string) => {
    try {
      const files = await api<Array<{ url: string }>>(`/homework/submissions/${submissionId}/files`);
      for (const f of files) window.open(f.url, '_blank', 'noopener');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const done = q.data?.students.filter((s) => s.submission).length ?? 0;
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-2"><Link href="/homework"><ArrowLeft />{t('homework.title')}</Link></Button>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
        {q.data ? (
          <>
            <PageHeader title={q.data.homework.title} description={`${t('homework.due', { date: ddmmyyyy(q.data.homework.dueOn) })} · ${t('homework.submittedCount', { submitted: done, students: q.data.students.length })}`} />
            <Card className="divide-y divide-border">
              {q.data.students.map((s) => (
                <div key={s.studentId} className="flex flex-wrap items-center gap-3 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{s.rollNo ? `${s.rollNo}. ` : ''}{s.name}</p>
                    {s.submission?.note ? <p className="text-xs text-muted">{s.submission.note}</p> : null}
                  </div>
                  {s.submission ? (
                    <>
                      <Badge tone={s.submission.status === 'checked' ? 'good' : s.submission.status === 'redo' ? 'bad' : 'brand'}>{t(`homework.status.${s.submission.status}`)}</Badge>
                      {s.submission.late ? <Badge tone="warn">{t('homework.late')}</Badge> : null}
                      {s.submission.files ? <Button size="sm" variant="ghost" onClick={() => void open(s.submission!.id)}><Paperclip />{s.submission.files}</Button> : null}
                      <Button size="sm" variant="secondary" onClick={() => check.mutate({ id: s.submission!.id, status: 'checked' })} disabled={s.submission.status === 'checked'}><Check />{t('homework.check')}</Button>
                      <Button size="sm" variant="ghost" onClick={() => check.mutate({ id: s.submission!.id, status: 'redo' })} aria-label={t('homework.redo')}><RotateCcw /></Button>
                    </>
                  ) : <Badge>{t('homework.notSubmitted')}</Badge>}
                </div>
              ))}
            </Card>
          </>
        ) : null}
      </QueryState>
    </>
  );
}

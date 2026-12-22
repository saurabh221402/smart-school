'use client';

import { Badge, Button, Card, CardBody, EmptyState, Field, Input, PageHeader, Select, Skeleton } from '@smartschool/ui';
import { ArrowLeft, Send } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { QueryState } from '@/components/query-state';
import { allExams, type Schemes } from '@/lib/exams';
import { useAction, useScopedQuery } from '@/lib/query';

interface Item { id: string; subjectId: string; subject: string; maxMarks: number; date: string | null; startTime: string | null; durationMin: number | null }
interface Sheet { exam: { id: string; name: string; publishedAt: string | null }; items: Item[] }

/** FR-EXM-02 date sheet per class with clash detection on save; publish notifies parents. */
export default function DateSheetPage() {
  const t = useTranslations();
  const { examId } = useParams<{ examId: string }>();
  const schemes = useScopedQuery<Schemes>(['exam-schemes'], '/exams/schemes');
  const exam = allExams(schemes.data).find((e) => e.id === examId);
  const classes = (schemes.data?.classes ?? []).filter((c) => exam?.classIds.includes(c.id));
  const [classId, setClassId] = useState<string | null>(null);
  const active = classId ?? classes[0]?.id ?? null;
  const q = useScopedQuery<Sheet>(['date-sheet', examId, active], active ? `/exams/${examId}/date-sheet?classId=${active}` : null);
  const publish = useAction(() => ({ path: `/exams/${examId}/date-sheet/publish`, method: 'POST' }), { invalidate: ['date-sheet', 'exam-schemes'], success: t('exams.schedulePublished') });
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-2"><Link href="/exams"><ArrowLeft />{t('exams.title')}</Link></Button>
      <PageHeader
        title={exam ? `${exam.name} · ${exam.termName}` : t('exams.dateSheet')}
        description={t('exams.dateSheetHint')}
        actions={<Button variant="secondary" onClick={() => publish.mutate()} loading={publish.isPending}><Send />{q.data?.exam.publishedAt ? t('exams.republish') : t('exams.publishSchedule')}</Button>}
      />
      <QueryState isLoading={schemes.isLoading} error={schemes.error} skeleton={<Skeleton className="h-64" />}>
        {classes.length > 1 ? (
          <div className="mb-4 max-w-xs">
            <Field label={t('exams.class')}>
              <Select value={active ?? ''} onChange={(e) => setClassId(e.target.value)}>{classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
            </Field>
          </div>
        ) : null}
        <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
          {q.data && active ? <Editor key={`${active}-${q.dataUpdatedAt}`} examId={examId} classId={active} sheet={q.data} /> : <EmptyState title={t('states.emptyTitle')} />}
        </QueryState>
      </QueryState>
    </>
  );
}

function Editor({ examId, classId, sheet }: { examId: string; classId: string; sheet: Sheet }) {
  const t = useTranslations();
  const [items, setItems] = useState(sheet.items);
  const save = useAction(() => ({ path: `/exams/${examId}/date-sheet`, method: 'PUT', body: { classId, items: items.map((i) => ({ subjectId: i.subjectId, maxMarks: i.maxMarks, date: i.date || null, startTime: i.startTime || null, durationMin: i.durationMin || null })) } }), { invalidate: ['date-sheet'], success: t('common.saved') });
  const set = (id: string, patch: Partial<Item>) => setItems(items.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  return (
    <Card>
      <CardBody className="grid gap-3 pt-4">
        {sheet.exam.publishedAt ? <Badge tone="good" className="justify-self-start">{t('exams.published')}</Badge> : null}
        {items.map((i) => (
          <div key={i.id} className="grid grid-cols-2 gap-2 border-b border-border pb-3 last:border-0 sm:grid-cols-[1.4fr_9rem_7rem_6rem_6rem] sm:items-end">
            <p className="col-span-2 font-medium sm:col-span-1 sm:pb-2">{i.subject}</p>
            <Field label={t('exams.date')}><Input type="date" value={i.date ?? ''} onChange={(e) => set(i.id, { date: e.target.value || null })} /></Field>
            <Field label={t('exams.start')}><Input type="time" value={i.startTime ?? ''} onChange={(e) => set(i.id, { startTime: e.target.value || null })} /></Field>
            <Field label={t('exams.minutes')}><Input type="number" inputMode="numeric" min={10} max={360} value={i.durationMin ?? ''} onChange={(e) => set(i.id, { durationMin: e.target.value ? Number(e.target.value) : null })} /></Field>
            <Field label={t('exams.maxMarks')}><Input type="number" inputMode="numeric" min={1} max={1000} value={i.maxMarks} onChange={(e) => set(i.id, { maxMarks: Math.max(1, Number(e.target.value) || 1) })} /></Field>
          </div>
        ))}
        <div><Button onClick={() => save.mutate()} loading={save.isPending}>{t('common.save')}</Button></div>
      </CardBody>
    </Card>
  );
}

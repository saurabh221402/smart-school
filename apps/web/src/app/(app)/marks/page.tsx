'use client';

import { Badge, Card, EmptyState, Field, PageHeader, Select, Skeleton } from '@smartschool/ui';
import { ChevronRight, MessageSquareText, PenLine } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { QueryState } from '@/components/query-state';
import { allExams, type Schemes } from '@/lib/exams';
import { useScopedQuery } from '@/lib/query';

interface SheetRow { examSubjectId: string; sectionId: string; className: string; sectionName: string; subject: string; maxMarks: number; students: number; entered: number; status: 'draft' | 'submitted' }
interface Sheets { exam: { id: string; name: string; termId: string }; sheets: SheetRow[]; holisticSections: Array<{ sectionId: string; label: string }> }

/** FR-EXM-03 the teacher's marks to-do list for an exam, plus report-card remarks for class teachers. */
export default function MarksPage() {
  const t = useTranslations();
  const schemes = useScopedQuery<Schemes>(['exam-schemes'], '/exams/schemes');
  const exams = allExams(schemes.data);
  const [examId, setExamId] = useState<string | null>(null);
  const active = examId ?? exams[0]?.id ?? null;
  const q = useScopedQuery<Sheets>(['mark-sheets', active], active ? `/exams/${active}/sheets` : null);
  return (
    <>
      <PageHeader title={t('marks.title')} description={t('marks.description')} />
      <QueryState isLoading={schemes.isLoading} error={schemes.error} skeleton={<Skeleton className="h-64" />}>
        {exams.length === 0 ? <EmptyState icon={<PenLine />} title={t('marks.noExams')} body={t('marks.noExamsBody')} /> : (
          <>
            <div className="mb-4 max-w-sm">
              <Field label={t('exams.exam')}>
                <Select value={active ?? ''} onChange={(e) => setExamId(e.target.value)}>
                  {exams.map((e) => <option key={e.id} value={e.id}>{`${e.name} · ${e.termName} · ${e.schemeName}`}</option>)}
                </Select>
              </Field>
            </div>
            <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-48" />}>
              {q.data && q.data.sheets.length === 0 ? <EmptyState title={t('marks.noSheets')} body={t('marks.noSheetsBody')} /> : null}
              <ul className="grid gap-2 sm:grid-cols-2">
                {q.data?.sheets.map((s) => (
                  <li key={`${s.examSubjectId}-${s.sectionId}`}>
                    <Card className="transition-colors hover:border-brand/50">
                      <Link href={`/marks/sheet?examSubjectId=${s.examSubjectId}&sectionId=${s.sectionId}`} className="flex items-center gap-3 p-4">
                        <div className="min-w-0 flex-1">
                          <p className="font-medium">{`${s.className}-${s.sectionName} · ${s.subject}`}</p>
                          <p className="text-sm text-muted">{t('marks.progress', { entered: s.entered, total: s.students, max: s.maxMarks })}</p>
                        </div>
                        <Badge tone={s.status === 'submitted' ? 'good' : s.entered ? 'warn' : undefined}>{t(`marks.status.${s.status}`)}</Badge>
                        <ChevronRight className="size-4 text-muted" />
                      </Link>
                    </Card>
                  </li>
                ))}
              </ul>
              {q.data && q.data.holisticSections.length ? (
                <section className="mt-6">
                  <h2 className="mb-2 font-semibold">{t('marks.holisticTitle')}</h2>
                  <p className="mb-3 text-sm text-muted">{t('marks.holisticHint')}</p>
                  <ul className="flex flex-wrap gap-2">
                    {q.data.holisticSections.map((s) => (
                      <li key={s.sectionId}>
                        <Link href={`/marks/holistic?termId=${q.data!.exam.termId}&sectionId=${s.sectionId}`} className="inline-flex min-h-11 items-center gap-2 rounded-md border border-border px-3 text-sm hover:border-brand/50">
                          <MessageSquareText className="size-4" />{s.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
            </QueryState>
          </>
        )}
      </QueryState>
    </>
  );
}

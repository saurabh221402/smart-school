'use client';

import { Button, Card, CardBody, CardHeader, PageHeader, Skeleton, StatTile, toast } from '@smartschool/ui';
import { ArrowLeft, Download } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense } from 'react';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { apiDownload } from '@/lib/api';
import { useScopedQuery } from '@/lib/query';

interface Analysis {
  term: { name: string }; className: string; average: number | null; students: number;
  subjects: Array<{ subjectId: string; name: string; average: number | null; highest: number | null; bySection: Array<{ sectionId: string; name: string; average: number | null }> }>;
  sections: Array<{ sectionId: string; name: string; students: number; average: number | null }>;
  gradeDistribution: Array<{ grade: string; count: number }>;
  toppers: Array<{ studentId: string; name: string; section: string; percent: number; grade: string }>;
}

export default function AnalysisPage() {
  return <Suspense><View /></Suspense>;
}

const fmt = (n: number | null) => (n === null ? '–' : n.toFixed(1));

/** FR-EXM-07 class analysis: averages by subject and section, grade distribution, toppers, Excel. */
function View() {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const sp = useSearchParams();
  const termId = sp.get('termId') ?? '';
  const classId = sp.get('classId') ?? '';
  const q = useScopedQuery<Analysis>(['results-analysis', termId, classId], termId && classId ? `/results/terms/${termId}/analysis?classId=${classId}` : null);
  const a = q.data;
  const maxCount = Math.max(1, ...(a?.gradeDistribution.map((g) => g.count) ?? [1]));
  const exportXlsx = async () => {
    try {
      await apiDownload(`/results/terms/${termId}/analysis/xlsx?classId=${classId}`, 'results.xlsx');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-2"><Link href="/results"><ArrowLeft />{t('results.title')}</Link></Button>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-96" />}>
        {a ? (
          <>
            <PageHeader title={t('results.analysisTitle', { cls: a.className, term: a.term.name })} actions={<Button variant="secondary" onClick={() => void exportXlsx()}><Download />{t('results.excel')}</Button>} />
            <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <StatTile label={t('results.classAverage')} value={`${fmt(a.average)}%`} />
              <StatTile label={t('results.students')} value={String(a.students)} />
              {a.sections.slice(0, 2).map((s) => <StatTile key={s.sectionId} label={t('results.sectionAverage', { section: s.name })} value={`${fmt(s.average)}%`} />)}
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader title={t('results.subjects')} />
                <CardBody className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-left text-xs text-muted"><tr><th className="py-1">{t('marks.subject')}</th><th className="py-1 pl-3 text-right">{t('results.average')}</th>{a.sections.map((s) => <th key={s.sectionId} className="py-1 pl-3 text-right">{s.name}</th>)}<th className="py-1 pl-3 text-right">{t('results.highest')}</th></tr></thead>
                    <tbody>
                      {a.subjects.map((s) => (
                        <tr key={s.subjectId} className="border-t border-border">
                          <td className="py-1.5">{s.name}</td>
                          <td className="py-1.5 pl-3 text-right font-medium tabular-nums">{fmt(s.average)}</td>
                          {s.bySection.map((x) => <td key={x.sectionId} className="py-1.5 pl-3 text-right tabular-nums">{fmt(x.average)}</td>)}
                          <td className="py-1.5 pl-3 text-right tabular-nums">{fmt(s.highest)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </CardBody>
              </Card>
              <Card>
                <CardHeader title={t('results.gradeDistribution')} />
                <CardBody>
                  <div className="flex h-40 items-end gap-2" role="img" aria-label={t('results.gradeDistribution')}>
                    {a.gradeDistribution.map((g) => (
                      <div key={g.grade} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
                        <span className="text-xs tabular-nums">{g.count}</span>
                        <span className="w-full rounded-t bg-brand/80" style={{ height: `${(g.count / maxCount) * 100}%`, minHeight: g.count ? 4 : 0 }} />
                        <span className="text-xs text-muted">{g.grade}</span>
                      </div>
                    ))}
                  </div>
                </CardBody>
              </Card>
              <Card className="lg:col-span-2">
                <CardHeader title={t('results.toppers')} />
                <CardBody>
                  <ol className="grid gap-2">
                    {a.toppers.map((s, i) => (
                      <li key={s.studentId} className="flex items-center gap-3">
                        <span className="grid size-7 place-items-center rounded-full bg-brand-soft text-xs font-semibold text-brand">{i + 1}</span>
                        <Link href={`/students/${s.studentId}`} className="flex-1 font-medium hover:underline">{s.name}</Link>
                        <span className="text-sm text-muted">{s.section}</span>
                        <span className="w-16 text-right tabular-nums">{`${fmt(s.percent)}%`}</span>
                        <span className="w-8 text-right font-semibold">{s.grade}</span>
                      </li>
                    ))}
                  </ol>
                </CardBody>
              </Card>
            </div>
          </>
        ) : null}
      </QueryState>
    </>
  );
}

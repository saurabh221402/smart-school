'use client';

import { Badge, Button, Card, PageHeader, Skeleton, StatTile, toast } from '@smartschool/ui';
import { ArrowLeft, Download } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { apiDownload } from '@/lib/api';
import { useScopedQuery } from '@/lib/query';

interface Missing { total: number; missingApaar: number; missingPen: number; missingPhoto: number; missingGuardianMobile: number; students: Array<{ id: string; name: string; admissionNo: string; className: string | null; missing: string[] }> }

/** FR-STU-07 students missing APAAR ID, PEN, photo or a guardian mobile, with Excel export. */
export default function MissingDataPage() {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const q = useScopedQuery<Missing>(['missing-data'], '/students/missing-data');
  const d = q.data;
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-2"><Link href="/students"><ArrowLeft />{t('nav.students')}</Link></Button>
      <PageHeader title={t('missingData.title')} description={t('missingData.description')} actions={<><Button variant="secondary" asChild><Link href="/students/udise">{t('udise.title')}</Link></Button><Button variant="secondary" onClick={() => void apiDownload('/students/missing-data/xlsx', 'missing-data.xlsx').catch((e: unknown) => toast.error(errorMessage(e)))}><Download />{t('results.excel')}</Button></>} />
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-96" />}>
        {d ? (
          <>
            <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <StatTile label={t('missingData.kinds.apaar')} value={String(d.missingApaar)} />
              <StatTile label={t('missingData.kinds.pen')} value={String(d.missingPen)} />
              <StatTile label={t('missingData.kinds.photo')} value={String(d.missingPhoto)} />
              <StatTile label={t('missingData.kinds.guardian_mobile')} value={String(d.missingGuardianMobile)} tone={d.missingGuardianMobile ? 'bad' : 'neutral'} />
            </div>
            <Card className="divide-y divide-border">
              {d.students.slice(0, 300).map((s) => (
                <Link key={s.id} href={`/students/${s.id}`} className="flex flex-wrap items-center gap-2 p-3 hover:bg-surface-2">
                  <span className="min-w-0 flex-1 font-medium">{s.name}<span className="ml-2 text-xs font-normal text-muted">{[s.admissionNo, s.className].filter(Boolean).join(' · ')}</span></span>
                  {s.missing.map((m) => <Badge key={m} tone={m === 'guardian_mobile' ? 'bad' : 'warn'}>{t(`missingData.kinds.${m as 'pen'}`)}</Badge>)}
                </Link>
              ))}
            </Card>
            {d.students.length > 300 ? <p className="mt-2 text-xs text-muted">{t('missingData.more', { n: d.students.length - 300 })}</p> : null}
          </>
        ) : null}
      </QueryState>
    </>
  );
}

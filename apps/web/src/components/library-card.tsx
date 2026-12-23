'use client';

import { Badge, Card, CardBody, CardHeader, Skeleton } from '@smartschool/ui';
import { useTranslations } from 'next-intl';
import { ddmmyyyy } from '@/lib/people-types';
import { useScopedQuery } from '@/lib/query';
import { QueryState } from './query-state';

interface Loan { id: string; title: string; authors: string[]; issuedOn: string; dueOn: string; returnedOn: string | null; overdue: boolean; fine: number }

/** FR-LIB-01 for families and teachers: books with the child now and in the last 90 days. */
export function LibraryCard({ studentId }: { studentId: string }) {
  const t = useTranslations();
  const q = useScopedQuery<Loan[]>(['library-student', studentId], `/library/students/${studentId}`, { retry: false });
  if (q.data && q.data.length === 0) return null;
  return (
    <Card>
      <CardHeader title={t('library.cardTitle')} />
      <CardBody>
        <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-20" />}>
          <ul className="grid gap-2 text-sm">
            {q.data?.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1">{l.title}</span>
                {l.returnedOn ? <Badge>{t('library.returnedOn', { date: ddmmyyyy(l.returnedOn) })}</Badge> : <Badge tone={l.overdue ? 'bad' : 'warn'}>{t('library.dueOn', { date: ddmmyyyy(l.dueOn) })}</Badge>}
              </li>
            ))}
          </ul>
        </QueryState>
      </CardBody>
    </Card>
  );
}

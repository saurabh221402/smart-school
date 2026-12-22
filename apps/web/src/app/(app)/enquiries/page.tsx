'use client';

import { Badge, DataList, EmptyState, PageHeader, Select, Skeleton } from '@smartschool/ui';
import { UserPlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { QueryState } from '@/components/query-state';
import { ddmmyyyy } from '@/lib/people-types';
import { useAction, useScopedQuery } from '@/lib/query';

interface Enquiry { id: string; childName: string; classSought: string; guardianName: string; mobile: string; source: string; stage: string; wantsVisit: boolean; message: string | null; createdAt: string }
const STAGES = ['enquiry', 'visit_scheduled', 'application', 'test', 'offer', 'admitted', 'lost'] as const;

/** FR-ADM-01 (from the website): every enquiry with its source and stage. */
export default function EnquiriesPage() {
  const t = useTranslations();
  const q = useScopedQuery<Enquiry[]>(['enquiries'], '/enquiries');
  const stage = useAction((v: { id: string; stage: string }) => ({ path: `/enquiries/${v.id}`, method: 'PATCH', body: { stage: v.stage } }), { invalidate: ['enquiries'] });
  return (
    <>
      <PageHeader title={t('enquiries.title')} description={t('enquiries.description')} />
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
        <DataList
          rows={q.data ?? []}
          rowKey={(r) => r.id}
          empty={<EmptyState icon={<UserPlus />} title={t('enquiries.empty')} />}
          columns={[
            { key: 'd', header: t('school.date'), cell: (r) => ddmmyyyy(r.createdAt) },
            { key: 'c', header: t('enquiries.child'), cell: (r) => <span className="font-medium">{`${r.childName} · ${r.classSought}`}{r.wantsVisit ? <Badge tone="brand" className="ml-2">{t('enquiries.visit')}</Badge> : null}</span> },
            { key: 'g', header: t('students.guardian'), cell: (r) => <a className="text-brand hover:underline" href={`tel:${r.mobile}`}>{`${r.guardianName} · ${r.mobile}`}</a> },
            { key: 's', header: t('enquiries.source'), cell: (r) => t(`enquiries.sources.${r.source as 'website'}`) },
            {
              key: 'st', header: t('students.status'),
              cell: (r) => (
                <Select className="h-8 w-40 text-xs" value={r.stage} onChange={(e) => stage.mutate({ id: r.id, stage: e.target.value })} aria-label={t('students.status')}>
                  {STAGES.map((s) => <option key={s} value={s}>{t(`enquiries.stages.${s}`)}</option>)}
                </Select>
              ),
            },
          ]}
        />
      </QueryState>
    </>
  );
}

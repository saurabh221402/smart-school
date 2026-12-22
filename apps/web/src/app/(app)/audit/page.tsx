'use client';

import { Badge, Button, DataList, EmptyState, PageHeader, Skeleton } from '@smartschool/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ScrollText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { QueryState } from '@/components/query-state';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';

interface AuditRow { id: string; action: string; entityType: string; entityId: string | null; actorName: string | null; at: string; ip: string | null }

/** FR-AUD-01 audit trail viewer (audit.view). */
export default function AuditPage() {
  const t = useTranslations();
  const { membershipId, branchId } = useSession();
  const q = useInfiniteQuery({
    queryKey: ['audit', membershipId, branchId],
    initialPageParam: '',
    queryFn: ({ pageParam }) => api<{ data: AuditRow[]; nextCursor: string | null }>(`/audit?limit=50${pageParam ? `&cursor=${pageParam}` : ''}`),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const rows = q.data?.pages.flatMap((p) => p.data) ?? [];
  const fmt = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
  return (
    <>
      <PageHeader title={t('nav.audit')} description={t('auditPage.description')} />
      <QueryState isLoading={q.isLoading} error={q.error} retry={() => void q.refetch()} skeleton={<Skeleton className="h-96" />}>
        <DataList
          rows={rows}
          rowKey={(r) => r.id}
          empty={<EmptyState icon={<ScrollText />} title={t('states.emptyTitle')} />}
          columns={[
            { key: 'at', header: t('auditPage.when'), cell: (r) => <span className="whitespace-nowrap tabular-nums">{fmt.format(new Date(r.at)).replaceAll('/', '-')}</span> },
            { key: 'who', header: t('auditPage.who'), cell: (r) => r.actorName ?? t('auditPage.system') },
            { key: 'action', header: t('auditPage.action'), cell: (r) => <Badge tone="brand" className="font-mono">{r.action}</Badge> },
            { key: 'entity', header: t('auditPage.entity'), cell: (r) => <span className="text-muted">{r.entityType}</span> },
          ]}
        />
        {q.hasNextPage ? (
          <div className="mt-4 flex justify-center">
            <Button variant="secondary" onClick={() => void q.fetchNextPage()} loading={q.isFetchingNextPage}>{t('auditPage.loadMore')}</Button>
          </div>
        ) : null}
      </QueryState>
    </>
  );
}

'use client';

import { Badge, Button, DataList, EmptyState, Input, PageHeader, Select, Skeleton } from '@smartschool/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { GraduationCap, Plus, Upload } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useDeferredValue, useState } from 'react';
import { QueryState } from '@/components/query-state';
import { api } from '@/lib/api';
import { can, scopeOf } from '@/lib/nav';
import { type ClassesResponse, sectionLabel, type StudentSummary } from '@/lib/people-types';
import { useScopedQuery } from '@/lib/query';
import { useSession } from '@/lib/session';
import { useShellContext } from '@/lib/use-context';

/** FR-STU-04 student list: search, class/section filter, status; respects role scope. */
export default function StudentsPage() {
  const t = useTranslations();
  const router = useRouter();
  const ctx = useShellContext();
  const { membershipId, branchId } = useSession();
  const [q, setQ] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [status, setStatus] = useState<'active' | 'left' | 'all'>('active');
  const search = useDeferredValue(q.trim());
  const isParent = scopeOf(ctx.data, 'students.view') === 'S';
  const classes = useScopedQuery<ClassesResponse>(['classes'], ctx.data?.branchId && !isParent ? '/academics/classes' : null);

  const list = useInfiniteQuery({
    queryKey: ['students', membershipId, branchId, search, sectionId, status],
    initialPageParam: '',
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '50', status });
      if (search) params.set('q', search);
      if (sectionId) params.set('sectionId', sectionId);
      if (pageParam) params.set('cursor', pageParam);
      return api<{ data: StudentSummary[]; nextCursor: string | null }>(`/students?${params}`);
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: !!membershipId,
  });
  const rows = list.data?.pages.flatMap((p) => p.data) ?? [];
  const canManage = can(ctx.data, 'students.manage') && !!ctx.data?.branchId;

  return (
    <>
      <PageHeader
        title={isParent ? t('nav.children') : t('nav.students')}
        actions={
          canManage ? (
            <>
              <Button asChild variant="ghost"><Link href="/students/missing">{t('missingData.title')}</Link></Button>
              <Button asChild variant="secondary"><Link href="/imports"><Upload />{t('students.import')}</Link></Button>
              <Button asChild><Link href="/students/new"><Plus />{t('students.admit')}</Link></Button>
            </>
          ) : null
        }
      />
      {!isParent ? (
        <div className="mb-4 grid gap-2 sm:grid-cols-[1fr_12rem_10rem]">
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('students.searchPlaceholder')} aria-label={t('common.search')} />
          <Select value={sectionId} onChange={(e) => setSectionId(e.target.value)} aria-label={t('students.section')}>
            <option value="">{t('students.allSections')}</option>
            {(classes.data?.classes ?? []).flatMap((c) => c.sections.map((s) => <option key={s.id} value={s.id}>{sectionLabel(c, s)}</option>))}
          </Select>
          <Select value={status} onChange={(e) => setStatus(e.target.value as 'active')} aria-label={t('students.status')}>
            <option value="active">{t('students.statuses.active')}</option>
            <option value="left">{t('students.statuses.left')}</option>
            <option value="all">{t('students.statuses.all')}</option>
          </Select>
        </div>
      ) : null}
      <QueryState isLoading={list.isLoading} error={list.error} retry={() => void list.refetch()} skeleton={<Skeleton className="h-96" />}>
        <DataList
          rows={rows}
          rowKey={(s) => s.id}
          onRowClick={(s) => router.push(`/students/${s.id}`)}
          card={(s) => (
            <div className="flex items-center gap-3">
              <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-soft font-semibold text-brand">{s.name.slice(0, 1)}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{s.name}</span>
                <span className="block truncate text-xs text-muted">{[s.className ? `${s.className}-${s.sectionName}` : null, s.rollNo ? t('students.rollShort', { roll: s.rollNo }) : null, s.admissionNo].filter(Boolean).join(' · ')}</span>
              </span>
              {s.status !== 'active' ? <Badge tone="warn">{t(`students.statuses.${s.status === 'left' ? 'left' : 'passed_out'}`)}</Badge> : null}
            </div>
          )}
          empty={<EmptyState icon={<GraduationCap />} title={search ? t('students.noMatch') : t('students.empty')} action={canManage && !search ? <Button asChild><Link href="/students/new">{t('students.admit')}</Link></Button> : undefined} />}
          columns={[
            { key: 'name', header: t('students.name'), cell: (s) => <span className="font-medium">{s.name}{s.status !== 'active' ? <Badge className="ml-2" tone="warn">{t(`students.statuses.${s.status === 'left' ? 'left' : 'passed_out'}`)}</Badge> : null}</span> },
            { key: 'adm', header: t('students.admissionNo'), cell: (s) => <span className="font-mono text-xs">{s.admissionNo}</span> },
            { key: 'class', header: t('students.classSection'), cell: (s) => (s.className ? `${s.className}-${s.sectionName}` : '–') },
            { key: 'roll', header: t('students.rollNo'), align: 'right', cell: (s) => s.rollNo ?? '–' },
            { key: 'guardian', header: t('students.guardian'), className: 'hidden lg:table-cell', cell: (s) => <span className="text-muted">{[s.guardianName, s.guardianMobile].filter(Boolean).join(' · ')}</span> },
          ]}
        />
        {list.hasNextPage ? (
          <div className="mt-4 flex justify-center">
            <Button variant="secondary" onClick={() => void list.fetchNextPage()} loading={list.isFetchingNextPage}>{t('auditPage.loadMore')}</Button>
          </div>
        ) : null}
      </QueryState>
    </>
  );
}

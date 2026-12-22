'use client';

import { Badge, Button, Card, DataList, EmptyState, Input, PageHeader, Skeleton, Spinner } from '@smartschool/ui';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Building } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useDeferredValue, useEffect, useState } from 'react';
import { BrandMark } from '@/components/brand';
import { QueryState } from '@/components/query-state';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';

interface OrgRow { id: string; name: string; planKey: string; planStatus: string; trialEndsOn: string | null; isDemo: boolean; branches: number; members: number; createdAt: string }

/** Platform admin console (FR-PLT-01, basic): search organizations and see their health. */
export default function PlatformPage() {
  const t = useTranslations();
  const router = useRouter();
  const { status, user } = useSession();
  const [search, setSearch] = useState('');
  const q = useDeferredValue(search);
  const orgs = useQuery({
    queryKey: ['platform-orgs', q],
    queryFn: () => api<OrgRow[]>(`/platform/organizations?q=${encodeURIComponent(q)}`),
    enabled: status === 'authenticated' && !!user?.isPlatformAdmin,
  });

  useEffect(() => {
    if (status === 'anonymous') router.replace('/login');
  }, [status, router]);

  if (status !== 'authenticated') return <div className="grid min-h-dvh place-items-center"><Spinner label={t('common.loading')} /></div>;
  if (!user?.isPlatformAdmin) return <main className="p-6"><EmptyState title={t('states.noPermissionTitle')} body={t('states.noPermissionBody')} /></main>;

  return (
    <div className="min-h-dvh">
      <header className="flex h-14 items-center gap-3 border-b border-border bg-surface px-4">
        <BrandMark />
        <Badge tone="warn">{t('nav.platform')}</Badge>
        <Button asChild variant="ghost" size="sm" className="ml-auto"><Link href="/home"><ArrowLeft />{t('common.back')}</Link></Button>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">
        <PageHeader title={t('platformPage.title')} description={t('platformPage.description')} />
        <Card className="mb-4 p-3">
          <Input type="search" placeholder={t('platformPage.search')} value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t('common.search')} />
        </Card>
        <QueryState isLoading={orgs.isLoading} error={orgs.error} skeleton={<Skeleton className="h-64" />}>
          <DataList
            rows={orgs.data ?? []}
            rowKey={(o) => o.id}
            empty={<EmptyState icon={<Building />} title={t('states.emptyTitle')} />}
            columns={[
              { key: 'name', header: t('platformPage.organization'), cell: (o) => <span className="font-medium">{o.name}{o.isDemo ? <Badge className="ml-2">{t('platformPage.demo')}</Badge> : null}</span> },
              { key: 'plan', header: t('platformPage.plan'), cell: (o) => <span className="capitalize">{o.planKey}</span> },
              { key: 'status', header: t('platformPage.status'), cell: (o) => <Badge tone={o.planStatus === 'active' ? 'good' : o.planStatus === 'trial' ? 'brand' : 'warn'}>{o.planStatus}</Badge> },
              { key: 'branches', header: t('nav.branches'), align: 'right', cell: (o) => o.branches },
              { key: 'members', header: t('platformPage.members'), align: 'right', cell: (o) => o.members },
            ]}
          />
        </QueryState>
      </main>
    </div>
  );
}

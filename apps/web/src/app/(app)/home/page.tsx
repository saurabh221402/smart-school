'use client';

import { Badge, Card, CardBody, CardHeader, EmptyState, Skeleton } from '@smartschool/ui';
import { CalendarDays, CheckCircle2, ChevronRight, Circle, Inbox, School } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { QueryState } from '@/components/query-state';
import { api } from '@/lib/api';
import { can } from '@/lib/nav';
import { useSession } from '@/lib/session';
import { useShellContext } from '@/lib/use-context';

function period(h: number): 'morning' | 'afternoon' | 'evening' {
  return h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening';
}

/** Role home (FR-DSH-01). Live tiles arrive with M5; this shell shows setup and inbox. */
export default function HomePage() {
  const t = useTranslations();
  const format = useFormatter();
  const { user, selectBranch } = useSession();
  const ctx = useShellContext();
  const firstName = user?.name.split(' ')[0] ?? '';
  const isAdmin = can(ctx.data, 'branch.settings.manage');
  const orgWideWithoutBranch = ctx.data && !ctx.data.branchId;

  return (
    <div className="grid gap-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
          {t('dashboard.greeting', { period: t(`dashboard.${period(new Date().getHours())}`), name: firstName })}
        </h1>
        <p className="mt-1 text-sm text-muted">{format.dateTime(new Date(), { weekday: 'long', day: 'numeric', month: 'long' })}</p>
      </div>

      <QueryState isLoading={ctx.isLoading} error={ctx.error} retry={() => void ctx.refetch()} skeleton={<Skeleton className="h-48" />}>
        {orgWideWithoutBranch && (ctx.data?.branches.length ?? 0) > 0 ? (
          <Card>
            <CardHeader title={t('nav.branches')} description={t('home.branchesHelp')} />
            <CardBody className="grid gap-2 sm:grid-cols-2">
              {ctx.data!.branches.map((b) => (
                <button key={b.id} type="button" onClick={() => selectBranch(b.id)} className="flex items-center gap-3 rounded-lg border border-border p-3 text-left hover:border-brand/50">
                  <School className="size-5 text-brand" />
                  <span className="flex-1">
                    <span className="block font-medium">{b.name}</span>
                    <span className="text-xs text-muted">{b.code} · {b.board}</span>
                  </span>
                  <ChevronRight className="size-4 text-muted" />
                </button>
              ))}
            </CardBody>
          </Card>
        ) : null}

        {isAdmin && ctx.data?.branchId ? <SetupChecklist /> : null}

        <Card>
          <CardHeader title={t('dashboard.needsAttention')} action={<Link href="/inbox" className="text-sm font-medium text-brand hover:underline">{t('common.viewAll')}</Link>} />
          <CardBody>
            <EmptyState icon={<Inbox />} title={t('dashboard.allClear')} />
          </CardBody>
        </Card>

        <p className="text-center text-xs text-muted">{t('dashboard.comingSoon')}</p>
      </QueryState>
    </div>
  );
}

/** FR-ONB-02 checklist widget: remaining setup steps, from real data. */
function SetupChecklist() {
  const t = useTranslations();
  const ctx = useShellContext();
  const { membershipId, branchId } = useSession();
  const year = new Date().getFullYear();
  const holidays = useQuery({
    queryKey: ['holidays', membershipId, branchId, 'checklist'],
    queryFn: () => api<unknown[]>(`/holidays?from=${year - 1}-04-01&to=${year + 1}-03-31`),
  });
  const settings = useQuery({
    queryKey: ['settings', membershipId, branchId],
    queryFn: () => api<Array<{ source: string }>>('/settings'),
  });
  const steps = [
    { key: 'academicYear', done: !!ctx.data?.currentAcademicYear, href: '/settings/school#years' },
    { key: 'holidays', done: (holidays.data?.length ?? 0) > 0, href: '/settings/school#holidays' },
    { key: 'rules', done: (settings.data ?? []).some((s) => s.source === 'branch' || s.source === 'organization'), href: '/settings' },
  ] as const;
  const done = steps.filter((s) => s.done).length;
  return (
    <Card>
      <CardHeader title={t('dashboard.setupChecklist')} action={<Badge tone="brand">{t('home.stepsDone', { done, total: steps.length })}</Badge>} />
      <CardBody>
        <ol className="grid gap-1">
          {steps.map((s) => (
            <li key={s.key}>
              <Link href={s.href} className="flex items-center gap-3 rounded-md px-2 py-2.5 hover:bg-surface-2">
                {s.done ? <CheckCircle2 className="size-5 text-success" /> : <Circle className="size-5 text-muted" />}
                <span className={s.done ? 'flex-1 text-muted line-through' : 'flex-1 font-medium'}>{t(`home.setup.${s.key}`)}</span>
                <CalendarDays className="hidden size-4 text-muted sm:block" />
              </Link>
            </li>
          ))}
        </ol>
      </CardBody>
    </Card>
  );
}

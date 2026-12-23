'use client';

import { Badge, Button, Card, CardBody, CardHeader, EmptyState, Skeleton, StatTile } from '@smartschool/ui';
import { AlertTriangle, CalendarDays, CheckCircle2, ChevronRight, Circle, ClipboardCheck, CreditCard, Inbox, Megaphone, School, Users, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { QueryState } from '@/components/query-state';
import { ReferCard } from '@/components/refer-card';
import type { SectionStatus } from '@/lib/attendance-types';
import { inr, inrCompact } from '@/lib/fees';
import { ddmmyyyy } from '@/lib/people-types';
import { useScopedQuery } from '@/lib/query';
import { useSession } from '@/lib/session';
import { useSetupSteps } from '@/lib/setup';
import { useShellContext } from '@/lib/use-context';

interface BranchTile {
  id: string;
  name: string;
  code: string;
  attendance: { sectionsTotal: number; sectionsMarked: number; absent: number; pct: number | null } | null;
  collectionToday: { total: number; count: number; byMode: Record<string, number> } | null;
  outstanding: { due: number; overdue: number; defaulters: number; dueThisWeek: number } | null;
  admissionsMonth: number | null;
  pendingApprovals: number;
  alerts: string[];
}
interface Child { id: string; name: string; section: string | null; today: string | null; feeDue: number; feeOverdue: number; nextDueOn: string | null; nextExam: { title: string; startsOn: string } | null; latestNotice: { id: string; title: string; emergency: boolean; read: boolean } | null }
interface Dashboard {
  role: string;
  date: string;
  branches?: BranchTile[];
  children?: Child[];
  events?: Array<{ id: string; title: string; type: string; startsOn: string; endsOn: string }>;
  trends?: { collection: Array<{ branchId: string; date: string; value: number }>; attendancePct: Array<{ branchId: string; date: string; value: number }> };
  sections?: SectionStatus[];
  accountant?: { concessionsPending: number; chequesToDeposit: number };
  office?: { enquiriesThisWeek: number; missingIds: number };
  unreadNotices?: number;
}

function period(h: number): 'morning' | 'afternoon' | 'evening' {
  return h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening';
}

const sum = <T,>(xs: T[] | undefined, f: (x: T) => number) => (xs ?? []).reduce((s, x) => s + f(x), 0);
const LinkTile = ({ href, className, children }: { href: string; className: string; children: ReactNode }) => <Link href={href} className={className}>{children}</Link>;

/** FR-DSH-01 role home screens; every tile drills down to the list behind it. */
export default function HomePage() {
  const t = useTranslations();
  const format = useFormatter();
  const { user } = useSession();
  const ctx = useShellContext();
  const q = useScopedQuery<Dashboard>(['dashboard'], '/dashboard', { refetchInterval: 5 * 60_000 });
  const firstName = user?.name.split(' ')[0] ?? '';
  const d = q.data;

  return (
    <div className="grid gap-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{t('dashboard.greeting', { period: t(`dashboard.${period(new Date().getHours())}`), name: firstName })}</h1>
        <p className="mt-1 text-sm text-muted">{format.dateTime(new Date(), { weekday: 'long', day: 'numeric', month: 'long' })}</p>
      </div>
      <QueryState isLoading={q.isLoading || ctx.isLoading} error={q.error ?? ctx.error} retry={() => void q.refetch()} skeleton={<Skeleton className="h-64" />}>
        {d?.children ? <ParentHome kids={d.children} /> : null}
        {d?.role === 'owner' ? <OwnerHome d={d} /> : null}
        {d && ['principal', 'branch_admin'].includes(d.role) ? <PrincipalHome d={d} /> : null}
        {d?.role === 'accountant' ? <AccountantHome d={d} /> : null}
        {d?.role === 'teacher' ? <TeacherHome d={d} /> : null}
        {d && ['branch_admin', 'principal'].includes(d.role) && ctx.data?.branchId ? <SetupChecklist /> : null}
        {d?.events?.length ? <Events events={d.events} /> : null}
        {d && !d.children ? <AttentionLink /> : null}
      </QueryState>
    </div>
  );
}

function OwnerHome({ d }: { d: Dashboard }) {
  const t = useTranslations();
  const { selectBranch } = useSession();
  const b = d.branches ?? [];
  const total = sum(b, (x) => x.collectionToday?.total ?? 0);
  const att = b.filter((x) => x.attendance?.pct !== null && x.attendance?.pct !== undefined);
  const attPct = att.length ? Math.round(att.reduce((s, x) => s + (x.attendance!.pct ?? 0), 0) / att.length) : null;
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatTile label={t('dashboard.tiles.collectionToday')} value={inrCompact(total)} icon={<Wallet />} href="/fees/reports" LinkComponent={LinkTile} sub={t('home.payments', { n: sum(b, (x) => x.collectionToday?.count ?? 0) })} />
        <StatTile label={t('dashboard.tiles.outstandingDues')} value={inrCompact(sum(b, (x) => x.outstanding?.due ?? 0))} tone="warn" sub={t('home.overdueAmount', { amount: inrCompact(sum(b, (x) => x.outstanding?.overdue ?? 0)) })} icon={<CreditCard />} href="/fees/reports" LinkComponent={LinkTile} />
        <StatTile label={t('dashboard.tiles.attendanceToday')} value={attPct === null ? '–' : `${attPct}%`} tone={attPct !== null && attPct < 85 ? 'bad' : 'good'} sub={t('home.sectionsMarked', { marked: sum(b, (x) => x.attendance?.sectionsMarked ?? 0), total: sum(b, (x) => x.attendance?.sectionsTotal ?? 0) })} icon={<ClipboardCheck />} href="/attendance/reports" LinkComponent={LinkTile} />
        <StatTile label={t('dashboard.tiles.admissionsMonth')} value={sum(b, (x) => x.admissionsMonth ?? 0)} icon={<Users />} href="/students" LinkComponent={LinkTile} />
        <StatTile label={t('dashboard.tiles.pendingApprovals')} value={sum(b, (x) => x.pendingApprovals)} tone={sum(b, (x) => x.pendingApprovals) ? 'warn' : 'neutral'} icon={<Inbox />} href="/inbox" LinkComponent={LinkTile} />
      </div>
      {d.trends ? <Trend points={d.trends.collection} /> : null}
      <Card>
        <CardHeader title={t('nav.branches')} description={t('home.branchesTapHelp')} />
        <CardBody className="grid gap-2 md:grid-cols-2">
          {b.map((x) => (
            <button key={x.id} type="button" onClick={() => selectBranch(x.id)} className={`grid gap-2 rounded-lg border p-4 text-left transition-colors hover:border-brand/50 ${x.alerts.length ? 'border-danger/50 bg-danger-soft/40' : 'border-border'}`}>
              <span className="flex items-center gap-2">
                <School className="size-4 text-brand" />
                <span className="flex-1 font-semibold">{x.name}</span>
                {x.alerts.length ? <AlertTriangle className="size-4 text-danger" /> : null}
                <ChevronRight className="size-4 text-muted" />
              </span>
              <span className="grid grid-cols-3 gap-2 text-xs">
                <span><span className="block text-muted">{t('dashboard.tiles.collectionToday')}</span><span className="font-semibold tabular-nums">{inr(x.collectionToday?.total ?? 0)}</span></span>
                <span><span className="block text-muted">{t('dashboard.tiles.attendanceToday')}</span><span className="font-semibold">{x.attendance?.pct === null || !x.attendance ? '–' : `${x.attendance.pct}%`}</span></span>
                <span><span className="block text-muted">{t('fees.overdue')}</span><span className="font-semibold tabular-nums text-danger">{inrCompact(x.outstanding?.overdue ?? 0)}</span></span>
              </span>
              {x.alerts.length ? <span className="flex flex-wrap gap-1">{x.alerts.map((a) => <Badge key={a} tone="bad">{t(`home.alerts.${a as 'low_credits'}`)}</Badge>)}</span> : null}
            </button>
          ))}
        </CardBody>
      </Card>
    </>
  );
}

function PrincipalHome({ d }: { d: Dashboard }) {
  const t = useTranslations();
  const x = d.branches?.[0];
  const pending = (d.sections ?? []).filter((s) => !s.marked);
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label={t('dashboard.tiles.attendanceToday')} value={x?.attendance?.pct == null ? '–' : `${x.attendance.pct}%`} sub={t('home.sectionsMarked', { marked: x?.attendance?.sectionsMarked ?? 0, total: x?.attendance?.sectionsTotal ?? 0 })} tone={pending.length ? 'warn' : 'good'} icon={<ClipboardCheck />} href="/attendance" LinkComponent={LinkTile} />
        {x?.collectionToday ? <StatTile label={t('dashboard.tiles.collectionToday')} value={inr(x.collectionToday.total)} icon={<Wallet />} href="/fees/reports" LinkComponent={LinkTile} /> : null}
        {x?.outstanding ? <StatTile label={t('dashboard.tiles.defaulters')} value={x.outstanding.defaulters} sub={inrCompact(x.outstanding.overdue)} tone="warn" icon={<CreditCard />} href="/fees/reports" LinkComponent={LinkTile} /> : null}
        <StatTile label={t('dashboard.tiles.pendingApprovals')} value={x?.pendingApprovals ?? 0} icon={<Inbox />} href="/inbox" LinkComponent={LinkTile} />
        {d.office ? <StatTile label={t('home.enquiriesWeek')} value={d.office.enquiriesThisWeek} icon={<Users />} href="/enquiries" LinkComponent={LinkTile} /> : null}
        {d.office ? <StatTile label={t('home.missingIds')} value={d.office.missingIds} tone={d.office.missingIds ? 'warn' : 'good'} href="/students" LinkComponent={LinkTile} /> : null}
      </div>
      {pending.length ? (
        <Card>
          <CardHeader title={t('home.notMarked', { n: pending.length })} />
          <CardBody className="flex flex-wrap gap-2">
            {pending.map((s) => <Link key={s.sectionId} href={`/attendance/${s.sectionId}`}><Badge tone="warn">{s.label}</Badge></Link>)}
          </CardBody>
        </Card>
      ) : null}
      {d.trends ? <Trend points={d.trends.collection} /> : null}
    </>
  );
}

function AccountantHome({ d }: { d: Dashboard }) {
  const t = useTranslations();
  const x = d.branches?.[0];
  return (
    <>
      <Button asChild size="lg" className="w-full sm:w-auto"><Link href="/fees"><Wallet />{t('fees.counter')}</Link></Button>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatTile label={t('dashboard.tiles.collectionToday')} value={inr(x?.collectionToday?.total ?? 0)} sub={Object.entries(x?.collectionToday?.byMode ?? {}).map(([m, v]) => `${t(`fees.modes.${m as 'cash'}`)} ${inr(v)}`).join(' · ') || undefined} icon={<Wallet />} href="/fees/day" LinkComponent={LinkTile} />
        <StatTile label={t('home.dueThisWeek')} value={inrCompact(x?.outstanding?.dueThisWeek ?? 0)} href="/fees/reports" LinkComponent={LinkTile} />
        <StatTile label={t('fees.overdue')} value={inrCompact(x?.outstanding?.overdue ?? 0)} sub={t('home.studentsN', { n: x?.outstanding?.defaulters ?? 0 })} tone="bad" href="/fees/reports" LinkComponent={LinkTile} />
        <StatTile label={t('home.concessionsPending')} value={d.accountant?.concessionsPending ?? 0} href="/inbox" LinkComponent={LinkTile} />
        <StatTile label={t('home.chequesToDeposit')} value={d.accountant?.chequesToDeposit ?? 0} href="/fees/day" LinkComponent={LinkTile} />
      </div>
    </>
  );
}

function TeacherHome({ d }: { d: Dashboard }) {
  const t = useTranslations();
  const sections = d.sections ?? [];
  return (
    <div className="grid gap-3">
      {sections.length === 0 ? <EmptyState icon={<ClipboardCheck />} title={t('attendance.noSections')} /> : null}
      {sections.map((s) => (
        <Link key={s.sectionId} href={`/attendance/${s.sectionId}`} className={`flex items-center gap-4 rounded-xl border p-5 ${s.marked ? 'border-border bg-surface' : 'border-brand bg-brand text-brand-foreground'}`}>
          {s.marked ? <CheckCircle2 className="size-7 text-success" /> : <ClipboardCheck className="size-7" />}
          <span className="flex-1">
            <span className="block text-lg font-semibold">{s.marked ? t('home.markedSection', { section: s.label }) : t('attendance.markSection', { section: s.label })}</span>
            <span className={`text-sm ${s.marked ? 'text-muted' : 'opacity-80'}`}>{s.marked ? t('attendance.markedCounts', { absent: s.counts.absent, present: s.counts.present + s.counts.late, total: s.students }) : t('attendance.studentsCount', { n: s.students })}</span>
          </span>
          <ChevronRight className="size-5" />
        </Link>
      ))}
      {d.unreadNotices ? <Link href="/notices" className="flex items-center gap-3 rounded-lg border border-border bg-surface p-4"><Megaphone className="size-5 text-brand" /><span className="flex-1">{t('home.unreadNotices', { n: d.unreadNotices })}</span><ChevronRight className="size-4 text-muted" /></Link> : null}
    </div>
  );
}

function ParentHome({ kids }: { kids: Child[] }) {
  const t = useTranslations();
  if (kids.length === 0) return <EmptyState title={t('students.empty')} />;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {kids.map((k) => (
        <Card key={k.id}>
          <CardHeader title={k.name} description={k.section ?? undefined} action={<Link className="text-sm text-brand hover:underline" href={`/students/${k.id}`}>{t('common.viewAll')}</Link>} />
          <CardBody className="grid gap-3">
            <div className="flex items-center gap-3 rounded-lg bg-surface-2 p-3">
              <ClipboardCheck className={`size-5 ${k.today === 'absent' ? 'text-danger' : k.today ? 'text-success' : 'text-muted'}`} />
              <span className="flex-1 text-sm">{k.today ? t('home.todayStatus', { status: t(`attendance.status.${k.today as 'present'}`) }) : t('home.notMarkedYet')}</span>
            </div>
            <div className="flex items-center gap-3 rounded-lg bg-surface-2 p-3">
              <Wallet className={`size-5 ${k.feeOverdue ? 'text-danger' : 'text-muted'}`} />
              <span className="flex-1 text-sm">{k.feeDue ? t('home.feeDue', { amount: inr(k.feeDue), date: ddmmyyyy(k.nextDueOn) }) : t('fees.noDues')}</span>
              {k.feeDue ? <Button size="sm" asChild><Link href={`/pay?student=${k.id}`}>{t('fees.payOnline')}</Link></Button> : null}
            </div>
            {k.nextExam ? <div className="flex items-center gap-3 rounded-lg bg-surface-2 p-3 text-sm"><CalendarDays className="size-5 text-brand" /><span>{t('home.nextExam', { title: k.nextExam.title, date: ddmmyyyy(k.nextExam.startsOn) })}</span></div> : null}
            {k.latestNotice ? <Link href="/notices" className="flex items-center gap-3 rounded-lg bg-surface-2 p-3 text-sm"><Megaphone className="size-5 text-brand" /><span className="flex-1">{k.latestNotice.title}</span>{!k.latestNotice.read ? <span className="size-2 rounded-full bg-brand" /> : null}</Link> : null}
          </CardBody>
        </Card>
      ))}
      <ReferCard />
    </div>
  );
}

/** 14-day collection bars from the daily metrics read model. */
function Trend({ points }: { points: Array<{ date: string; value: number }> }) {
  const t = useTranslations();
  const byDate = new Map<string, number>();
  for (const p of points) byDate.set(p.date, (byDate.get(p.date) ?? 0) + p.value);
  const rows = [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b));
  if (rows.length < 2) return null;
  const max = Math.max(1, ...rows.map(([, v]) => v));
  return (
    <Card>
      <CardHeader title={t('home.collectionTrend')} description={t('home.lastDays', { n: rows.length })} />
      <CardBody>
        <div className="flex h-28 items-end gap-1" role="img" aria-label={t('home.collectionTrend')}>
          {rows.map(([date, v]) => <div key={date} title={`${ddmmyyyy(date)}: ${inr(v)}`} className="flex-1 rounded-t bg-brand/70" style={{ height: `${Math.max(3, (v / max) * 100)}%` }} />)}
        </div>
      </CardBody>
    </Card>
  );
}

function Events({ events: all }: { events: NonNullable<Dashboard['events']> }) {
  const t = useTranslations();
  // Several branches often share the same event: list it once.
  const events = all.filter((e, i) => all.findIndex((x) => x.title === e.title && x.startsOn === e.startsOn) === i);
  return (
    <Card>
      <CardHeader title={t('home.upcoming')} action={<Link href="/calendar" className="text-sm text-brand hover:underline">{t('nav.calendar')}</Link>} />
      <CardBody>
        <ul className="grid gap-2 text-sm">
          {events.slice(0, 5).map((e) => (
            <li key={e.id} className="flex items-center justify-between gap-2">
              <span>{e.title}</span>
              <Badge tone={e.type === 'exam' ? 'bad' : 'brand'}>{ddmmyyyy(e.startsOn)}</Badge>
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}

function AttentionLink() {
  const t = useTranslations();
  const q = useScopedQuery<{ count: number }>(['inbox-count'], '/inbox/count');
  if (!q.data?.count) return null;
  return (
    <Link href="/inbox" className="flex items-center gap-3 rounded-lg border border-warning/50 bg-warning-soft p-4">
      <Inbox className="size-5 text-warning" />
      <span className="flex-1 font-medium">{t('home.needsAction', { n: q.data.count })}</span>
      <ChevronRight className="size-4" />
    </Link>
  );
}

/** FR-ONB-02 checklist widget until setup is complete. */
function SetupChecklist() {
  const t = useTranslations();
  const setup = useSetupSteps();
  if (setup.loading || !setup.current) return null;
  return (
    <Card>
      <CardHeader title={t('dashboard.setupChecklist')} action={<Badge tone="brand">{t('home.stepsDone', { done: setup.completed, total: setup.steps.length })}</Badge>} />
      <CardBody>
        <ol className="grid gap-1">
          {setup.steps.map((s) => (
            <li key={s.key}>
              <Link href="/setup" className="flex items-center gap-3 rounded-md px-2 py-2.5 hover:bg-surface-2">
                {s.done ? <CheckCircle2 className="size-5 text-success" /> : <Circle className="size-5 text-muted" />}
                <span className={s.done ? 'flex-1 text-muted line-through' : 'flex-1 font-medium'}>{t(`setup.steps.${s.key}.title`)}</span>
                {s.key === setup.current ? <ChevronRight className="size-4 text-brand" /> : null}
              </Link>
            </li>
          ))}
        </ol>
      </CardBody>
    </Card>
  );
}

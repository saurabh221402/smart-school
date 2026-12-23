'use client';

import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger, Spinner } from '@smartschool/ui';
import { cn } from '@smartschool/ui';
import { Bell, Check, ChevronsUpDown, LogOut, Monitor, Moon, MoreHorizontal, Repeat, Search, ShieldOff, Sun, UserCircle2 } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ReactNode, useEffect } from 'react';
import { useRoleLabel } from '@/lib/labels';
import { primaryNav, visibleNav } from '@/lib/nav';
import { useScopedQuery } from '@/lib/query';
import { useSession } from '@/lib/session';
import { useShellContext } from '@/lib/use-context';
import { BrandMark } from './brand';
import { CommandPalette } from './command-palette';
import { QuickActions } from './quick-actions';
import { enablePush, pushSupported, registerServiceWorker } from '@/lib/push';
import { flushMarks } from '@/lib/offline';
import { toast } from '@smartschool/ui';
import { LanguageToggle } from './language-toggle';
import { useTheme } from './theme';
import { todayIsoIn, trialStage } from '@smartschool/contracts';
import { can } from '@/lib/nav';

/** A full page load drops the in-memory support token; the admin's own session then resumes. */
function endImpersonation() {
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full reload is the point here
  window.location.assign('/platform');
}

/** FR-BIL-03: trial countdown for the owner; read-only notice for everyone. */
function PlanBanner() {
  const t = useTranslations();
  const ctx = useShellContext().data;
  if (!ctx) return null;
  const stage = trialStage(ctx.organization.planStatus, ctx.organization.trialEndsOn?.slice(0, 10) ?? null, todayIsoIn());
  const owner = can(ctx, 'billing.manage');
  if (stage.kind === 'trial' && (!owner || stage.daysLeft > 10)) return null;
  if (stage.kind === 'active' || stage.kind === 'cancelled') return null;
  const text = stage.kind === 'trial' ? t('billing.bannerTrial', { days: stage.daysLeft }) : owner ? t('billing.bannerReadOnlyOwner', { days: stage.daysLeft }) : t('billing.bannerReadOnly');
  return (
    <div role="status" className={cn('mb-4 flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm', stage.kind === 'trial' ? 'border-brand/40 bg-brand-soft text-brand' : 'border-danger/40 bg-danger-soft text-danger')}>
      <span className="flex-1">{text}</span>
      {owner ? <Link href="/billing" className="font-medium underline-offset-4 hover:underline">{t('billing.choosePlan')}</Link> : null}
    </div>
  );
}

/**
 * Responsive shell (PRD 14): left sidebar on tablet/desktop; bottom tab bar on phones with
 * Home and Inbox first. Menus come from the membership's permissions and enabled modules.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const t = useTranslations();
  const router = useRouter();
  const pathname = usePathname();
  const session = useSession();
  const ctx = useShellContext();
  const inboxCount = useScopedQuery<{ count: number }>(['inbox-count'], '/inbox/count', { refetchInterval: 60_000 }).data?.count ?? 0;

  useEffect(() => {
    if (session.status === 'authenticated') void registerServiceWorker();
  }, [session.status]);

  // FR-ATT-02: send attendance saved offline as soon as the connection is back.
  useEffect(() => {
    if (session.status !== 'authenticated' || !session.membershipId) return;
    const sync = () => void flushMarks().then(({ sent, conflicts }) => {
      if (sent) toast.success(t('attendance.syncedOffline', { n: sent }));
      if (conflicts) toast.warning(t('attendance.offlineConflict', { n: conflicts }));
    });
    sync();
    window.addEventListener('online', sync);
    return () => window.removeEventListener('online', sync);
  }, [session.status, session.membershipId, t]);

  // An organization-wide owner of a single-branch school works in that branch by default.
  const onlyBranch = ctx.data && !ctx.data.branchId && ctx.data.branches.length === 1 ? ctx.data.branches[0]!.id : null;
  useEffect(() => {
    if (onlyBranch && !session.branchId) session.selectBranch(onlyBranch);
  }, [onlyBranch, session]);

  useEffect(() => {
    if (session.status === 'anonymous') router.replace('/login');
    else if (session.status === 'authenticated' && !session.membershipId) router.replace('/select');
  }, [session.status, session.membershipId, router]);

  if (session.status !== 'authenticated' || !session.membershipId) {
    return (
      <div className="grid min-h-dvh place-items-center">
        <Spinner label={t('common.loading')} />
      </div>
    );
  }

  const nav = visibleNav(ctx.data);
  const label = (key: string) => t(`nav.${key === 'students' && ctx.data?.role === 'parent' ? 'children' : key}` as 'nav.home');
  const badge = (key: string) =>
    key === 'inbox' && inboxCount > 0 ? <span className="ml-auto rounded-full bg-danger px-1.5 text-[10px] font-semibold leading-4 text-white">{inboxCount > 99 ? '99+' : inboxCount}</span> : null;
  const primary = primaryNav(ctx.data, nav);
  const secondary = nav.filter((n) => !primary.includes(n));
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[15rem_1fr] print:block">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2">
        {t('common.skipToContent')}
      </a>

      {/* Sidebar: tablet and desktop */}
      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-border bg-surface md:flex print:hidden">
        <div className="px-4 py-4">
          <BrandMark />
        </div>
        <nav aria-label={t('common.openMenu')} className="grid gap-0.5 px-2">
          {nav.map((n) => (
            <Link
              key={n.key}
              href={n.href}
              aria-current={isActive(n.href) ? 'page' : undefined}
              className={cn(
                'flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-muted transition-colors hover:bg-surface-2 hover:text-foreground',
                isActive(n.href) && 'bg-brand-soft text-brand hover:bg-brand-soft hover:text-brand',
              )}
            >
              <n.icon className="size-4" />
              {label(n.key)}
              {badge(n.key)}
            </Link>
          ))}
        </nav>
        <div className="mt-auto border-t border-border p-2">
          <UserMenu />
        </div>
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-border bg-background/85 px-3 backdrop-blur sm:px-5 print:hidden">
          <span className="md:hidden">
            <BrandMark compact />
          </span>
          <ContextSwitcher />
          <div className="ml-auto flex items-center gap-1">
            <button
              type="button"
              onClick={() => window.dispatchEvent(new Event('ss:open-palette'))}
              className="hidden h-9 items-center gap-2 rounded-md border border-border bg-surface px-3 text-sm text-muted hover:text-foreground lg:flex"
            >
              <Search className="size-4" />
              <span>{t('common.search')}</span>
              <kbd className="rounded border border-border px-1 font-mono text-[10px]">⌘K</kbd>
            </button>
            <button type="button" aria-label={t('common.search')} onClick={() => window.dispatchEvent(new Event('ss:open-palette'))} className="grid size-9 place-items-center rounded-md text-muted hover:bg-surface-2 lg:hidden">
              <Search className="size-4" />
            </button>
            <LanguageToggle />
            <span className="md:hidden">
              <UserMenu compact />
            </span>
          </div>
        </header>

        <CommandPalette />
        <QuickActions />
        <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 pb-28 pt-5 sm:px-6 md:pb-10">
          {session.user?.impersonatedBy ? (
            <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-warning bg-warning-soft p-3 text-sm text-warning">
              <span className="flex-1">{t('account.impersonating', { name: session.user.name, admin: session.user.impersonatedBy })}</span>
              <button type="button" className="font-medium underline-offset-4 hover:underline" onClick={endImpersonation}>{t('account.endImpersonation')}</button>
            </div>
          ) : null}
          <PlanBanner />
          {children}
        </main>
      </div>

      {/* Bottom tabs: phones */}
      <nav aria-label={t('common.openMenu')} className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] md:hidden print:hidden">
        <ul className="grid grid-cols-4">
          {primary.map((n) => (
            <li key={n.key}>
              <Link href={n.href} aria-current={isActive(n.href) ? 'page' : undefined} className={cn('relative flex flex-col items-center gap-1 py-2 text-[11px] font-medium text-muted', isActive(n.href) && 'text-brand')}>
                <n.icon className="size-5" />
                {n.key === 'inbox' && inboxCount > 0 ? <span className="absolute right-[30%] top-1 size-2 rounded-full bg-danger" /> : null}
                {label(n.key)}
              </Link>
            </li>
          ))}
          <li className={cn(primary.length < 3 && `col-start-4`)}>
            <Menu>
              <MenuTrigger className="flex w-full flex-col items-center gap-1 py-2 text-[11px] font-medium text-muted">
                <MoreHorizontal className="size-5" />
                {t('nav.more')}
              </MenuTrigger>
              <MenuContent className="mb-2 w-60">
                {secondary.map((n) => (
                  <MenuItem key={n.key} onSelect={() => router.push(n.href)}>
                    <n.icon />
                    {label(n.key)}
                  </MenuItem>
                ))}
              </MenuContent>
            </Menu>
          </li>
        </ul>
      </nav>
    </div>
  );
}

/** School / branch / role switcher (FR-AUTH-03). Owners can pick "All branches". */
function ContextSwitcher() {
  const t = useTranslations();
  const router = useRouter();
  const { activeMembership, memberships, branchId, selectBranch } = useSession();
  const roleLabel = useRoleLabel();
  const ctx = useShellContext();
  if (!activeMembership) return null;
  const orgWide = !activeMembership.branchId;
  const branches = ctx.data?.branches ?? [];
  const branchName = orgWide && activeMembership.role !== 'owner'
    ? null
    : orgWide
    ? branchId
      ? (branches.find((b) => b.id === branchId)?.name ?? null) // still loading: show nothing rather than a wrong label
      : t('shell.allBranches')
    : activeMembership.branchName;

  return (
    <Menu>
      <MenuTrigger className="flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-surface-2">
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold leading-tight">{activeMembership.organizationName}</span>
          <span className="block truncate text-xs text-muted">
            {[branchName, roleLabel(activeMembership.role)].filter(Boolean).join(' · ')}
          </span>
        </span>
        <ChevronsUpDown className="size-4 shrink-0 text-muted" />
      </MenuTrigger>
      <MenuContent align="start" className="w-72">
        {orgWide && activeMembership.role === 'owner' && branches.length > 0 ? (
          <>
            <MenuLabel>{t('nav.branches')}</MenuLabel>
            <MenuItem onSelect={() => selectBranch(null)}>
              {branchId ? <span className="size-4" /> : <Check />}
              {t('shell.allBranches')}
            </MenuItem>
            {branches.map((b) => (
              <MenuItem key={b.id} onSelect={() => selectBranch(b.id)}>
                {branchId === b.id ? <Check /> : <span className="size-4" />}
                {b.name}
              </MenuItem>
            ))}
          </>
        ) : null}
        {memberships.length > 1 ? (
          <>
            <MenuSeparator />
            <MenuItem onSelect={() => router.push('/select')}>
              <Repeat />
              {t('common.switchContext')}
            </MenuItem>
          </>
        ) : null}
      </MenuContent>
    </Menu>
  );
}

function UserMenu({ compact = false }: { compact?: boolean }) {
  const t = useTranslations();
  const { user, signOut } = useSession();
  const { theme, setTheme } = useTheme();
  const router = useRouter();
  if (!user) return null;
  const themes = [
    { key: 'light', icon: Sun, label: t('common.themeLight') },
    { key: 'dark', icon: Moon, label: t('common.themeDark') },
    { key: 'system', icon: Monitor, label: t('common.themeSystem') },
  ] as const;
  return (
    <Menu>
      <MenuTrigger
        aria-label={t('common.profile')}
        className={cn('flex items-center gap-2 rounded-md text-sm hover:bg-surface-2', compact ? 'p-2' : 'w-full px-2 py-2 text-left')}
      >
        <UserCircle2 className="size-5 text-muted" />
        {compact ? null : <span className="truncate font-medium">{user.name}</span>}
      </MenuTrigger>
      <MenuContent align={compact ? 'end' : 'start'} className="w-60">
        <MenuLabel>{user.name}</MenuLabel>
        <MenuSeparator />
        <MenuLabel>{t('common.theme')}</MenuLabel>
        {themes.map((th) => (
          <MenuItem key={th.key} onSelect={() => setTheme(th.key)}>
            <th.icon />
            <span className="flex-1">{th.label}</span>
            {theme === th.key ? <Check /> : null}
          </MenuItem>
        ))}
        <MenuSeparator />
        {pushSupported() ? (
          <MenuItem onSelect={() => void enablePush().then((ok) => (ok ? toast.success(t('push.enabled')) : toast.error(t('push.unavailable'))))}>
            <Bell />
            {t('push.enable')}
          </MenuItem>
        ) : null}
        <MenuItem onSelect={() => router.push('/account')}>
          <UserCircle2 />
          {t('account.title')}
        </MenuItem>
        {user.isPlatformAdmin ? (
          <MenuItem onSelect={() => router.push('/platform')}>
            <ShieldOff />
            {t('nav.platform')}
          </MenuItem>
        ) : null}
        <MenuItem onSelect={() => void signOut()}>
          <LogOut />
          {t('common.signOut')}
        </MenuItem>
        <MenuItem danger onSelect={() => void signOut(true)}>
          <LogOut />
          {t('common.signOutAll')}
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

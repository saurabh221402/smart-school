'use client';

import { Card, Spinner } from '@smartschool/ui';
import { Building2, ChevronRight } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { BrandMark } from '@/components/brand';
import { useRoleLabel } from '@/lib/labels';
import { useSession } from '@/lib/session';

/** FR-AUTH-03: pick organization, branch and role when the user has several memberships. */
export default function SelectContextPage() {
  const t = useTranslations();
  const router = useRouter();
  const { status, memberships, selectMembership, user, signOut } = useSession();
  const roleLabel = useRoleLabel();

  useEffect(() => {
    if (status === 'anonymous') router.replace('/login');
  }, [status, router]);

  if (status !== 'authenticated') {
    return (
      <div className="grid min-h-dvh place-items-center">
        <Spinner label={t('common.loading')} />
      </div>
    );
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col px-5 py-8">
      <BrandMark />
      <h1 className="mt-10 text-2xl font-semibold tracking-tight">{t('auth.chooseContext')}</h1>
      <p className="mt-1 text-sm text-muted">{t('auth.chooseContextHelp')}</p>
      {memberships.length === 0 ? (
        <Card className="mt-6 p-5 text-sm text-muted">{t('auth.noMemberships')}</Card>
      ) : (
        <ul className="mt-6 grid gap-2">
          {memberships.map((m) => (
            <li key={m.id}>
              <button
                type="button"
                onClick={() => {
                  selectMembership(m.id);
                  router.replace('/home');
                }}
                className="flex w-full items-center gap-3 rounded-lg border border-border bg-surface p-4 text-left transition-colors hover:border-brand/50"
              >
                <span className="grid size-10 place-items-center rounded-lg bg-brand-soft text-brand">
                  <Building2 className="size-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{m.organizationName}</span>
                  <span className="block truncate text-sm text-muted">
                    {[roleLabel(m.role), m.branchName].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <ChevronRight className="size-4 text-muted" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-auto flex items-center justify-between pt-10 text-sm">
        {user?.isPlatformAdmin ? (
          <button type="button" className="text-brand hover:underline" onClick={() => router.push('/platform')}>
            {t('nav.platform')}
          </button>
        ) : (
          <span />
        )}
        <button type="button" className="text-muted hover:text-foreground" onClick={() => void signOut()}>
          {t('common.signOut')}
        </button>
      </div>
    </main>
  );
}

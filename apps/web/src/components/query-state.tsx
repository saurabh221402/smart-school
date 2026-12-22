'use client';

import { Button, ErrorState, Skeleton } from '@smartschool/ui';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { ApiError } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useShellContext } from '@/lib/use-context';

/** Standard loading / error / no-permission rendering for a query (PRD 14 states). */
export function QueryState({ isLoading, error, retry, skeleton, children }: { isLoading: boolean; error: unknown; retry?: () => void; skeleton?: ReactNode; children: ReactNode }) {
  const t = useTranslations();
  if (isLoading) return <>{skeleton ?? <Skeleton className="h-40 w-full" />}</>;
  if (error) {
    const e = error instanceof ApiError ? error : null;
    if (e?.code === 'VALIDATION_FAILED' && e.details?.reason === 'branch_required') return <PickBranch />;
    if (e?.code === 'FORBIDDEN') return <ErrorState title={t('states.noPermissionTitle')} body={t('states.noPermissionBody')} />;
    if (e?.code === 'MODULE_NOT_IN_PLAN') return <ErrorState title={t('states.moduleLocked')} />;
    if (e?.code === 'MODULE_DISABLED') return <ErrorState title={t('states.moduleDisabled')} />;
    return (
      <ErrorState
        title={t('states.errorTitle')}
        body={e?.code === 'NETWORK' ? t('errors.NETWORK') : t('states.errorBody')}
        reference={e?.correlationId ? t('common.correlationId', { id: e.correlationId }) : undefined}
        action={retry ? <Button variant="secondary" onClick={retry}>{t('common.retry')}</Button> : undefined}
      />
    );
  }
  return <>{children}</>;
}

/** Org-wide users on a branch-level screen: choose the branch first. */
function PickBranch() {
  const t = useTranslations();
  const { selectBranch } = useSession();
  const branches = useShellContext().data?.branches ?? [];
  return (
    <ErrorState
      title={t('states.pickBranchTitle')}
      body={t('states.pickBranchBody')}
      action={
        <div className="flex flex-wrap justify-center gap-2">
          {branches.map((b) => (
            <Button key={b.id} variant="secondary" onClick={() => selectBranch(b.id)}>
              {b.name}
            </Button>
          ))}
        </div>
      }
    />
  );
}

/** Translate an API error code for toasts and forms. */
export function useErrorMessage() {
  const t = useTranslations('errors');
  return (err: unknown) => {
    const code = err instanceof ApiError ? err.code : 'INTERNAL_ERROR';
    return t.has(code) ? t(code) : t('INTERNAL_ERROR');
  };
}

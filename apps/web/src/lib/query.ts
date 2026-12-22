'use client';

import { useMutation, useQuery, useQueryClient, type UseQueryOptions } from '@tanstack/react-query';
import { toast } from '@smartschool/ui';
import { useErrorMessage } from '@/components/query-state';
import { api, type RequestOptions } from './api';
import { useSession } from './session';

/** Query keyed by the active membership and branch, so switching context never shows stale data. */
export function useScopedQuery<T>(key: unknown[], path: string | null, opts: Omit<UseQueryOptions<T>, 'queryKey' | 'queryFn'> = {}) {
  const { membershipId, branchId, status } = useSession();
  return useQuery<T>({
    queryKey: [...key, membershipId, branchId],
    queryFn: () => api<T>(path!),
    enabled: status === 'authenticated' && !!membershipId && !!path && (opts.enabled ?? true),
    ...opts,
  });
}

/** Mutation with standard error toast and cache invalidation by key prefix. */
export function useAction<TVars = void, TResult = unknown>(
  fn: (vars: TVars) => { path: string } & RequestOptions,
  opts: { invalidate?: string[]; success?: string; onSuccess?: (r: TResult, v: TVars) => void } = {},
) {
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  return useMutation<TResult, unknown, TVars>({
    mutationFn: (vars) => {
      const { path, ...req } = fn(vars);
      return api<TResult>(path, req);
    },
    onSuccess: (r, v) => {
      if (opts.success) toast.success(opts.success);
      for (const k of opts.invalidate ?? []) void qc.invalidateQueries({ queryKey: [k] });
      opts.onSuccess?.(r, v);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

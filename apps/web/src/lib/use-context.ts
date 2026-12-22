'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { useSession } from './session';
import type { ShellContext } from './types';

/** Active membership context (role, permissions, modules, branches). */
export function useShellContext() {
  const { membershipId, branchId, status } = useSession();
  return useQuery({
    queryKey: ['context', membershipId, branchId],
    queryFn: () => api<ShellContext>('/context'),
    enabled: status === 'authenticated' && !!membershipId,
    staleTime: 60_000,
  });
}

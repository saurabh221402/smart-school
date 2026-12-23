'use client';

import type { AuthResponse, MembershipSummary, SessionUser } from '@smartschool/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, setAuthBridge } from './api';
import type { Locale } from '@smartschool/i18n';

const MEMBERSHIP_KEY = 'ss.membership';
const BRANCH_KEY = 'ss.branch';
const LOCALE_COOKIE = 'ss_locale';

type Status = 'loading' | 'anonymous' | 'authenticated';

interface SessionValue {
  status: Status;
  user: SessionUser | null;
  memberships: MembershipSummary[];
  membershipId: string | null;
  branchId: string | null;
  activeMembership: MembershipSummary | null;
  signedIn: (res: AuthResponse) => void;
  selectMembership: (id: string) => void;
  selectBranch: (id: string | null) => void;
  signOut: (everywhere?: boolean) => Promise<void>;
  setLanguage: (locale: Locale) => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

const isPublicPath = () => typeof window !== 'undefined' && /^\/(s|r)\//.test(window.location.pathname);

const read = (k: string) => (typeof window === 'undefined' ? null : window.localStorage.getItem(k));
const write = (k: string, v: string | null) => {
  if (v) window.localStorage.setItem(k, v);
  else window.localStorage.removeItem(k);
};

/**
 * Client session (FR-AUTH-03/04): access token in memory only; refresh token is an httpOnly
 * cookie the browser sends to /api/v1/auth. Active membership and branch persist locally so
 * the app remembers the last choice.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const token = useRef<string | null>(null);
  const refreshing = useRef<Promise<boolean> | null>(null);
  const [status, setStatus] = useState<Status>(() => (isPublicPath() ? 'anonymous' : 'loading'));
  const [user, setUser] = useState<SessionUser | null>(null);
  const [memberships, setMemberships] = useState<MembershipSummary[]>([]);
  const [membershipId, setMembershipId] = useState<string | null>(null);
  const [branchId, setBranchId] = useState<string | null>(null);
  // Read by the API client between renders; updated together with the state, in handlers.
  const ids = useRef<{ membershipId: string | null; branchId: string | null }>({ membershipId: null, branchId: null });
  const setActive = useCallback((m: string | null, b: string | null) => {
    ids.current = { membershipId: m, branchId: b };
    setMembershipId(m);
    setBranchId(b);
  }, []);

  const apply = useCallback((res: AuthResponse) => {
    token.current = res.accessToken;
    setUser(res.user);
    setMemberships(res.memberships);
    const remembered = read(MEMBERSHIP_KEY);
    const pick = res.memberships.find((m) => m.id === remembered)?.id ?? (res.memberships.length === 1 ? res.memberships[0]!.id : null);
    setActive(pick, pick ? read(BRANCH_KEY) : null);
    document.cookie = `${LOCALE_COOKIE}=${res.user.preferredLanguage}; path=/; max-age=31536000; samesite=lax`;
    setStatus('authenticated');
  }, [setActive]);

  const clear = useCallback(() => {
    token.current = null;
    setUser(null);
    setMemberships([]);
    setActive(null, null);
    queryClient.clear();
    setStatus('anonymous');
  }, [queryClient, setActive]);

  const refresh = useCallback(async (): Promise<boolean> => {
    refreshing.current ??= (async () => {
      try {
        const res = await fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'same-origin' });
        if (!res.ok) return false;
        apply((await res.json()) as AuthResponse);
        return true;
      } catch {
        return false;
      } finally {
        refreshing.current = null;
      }
    })();
    return refreshing.current;
  }, [apply]);

  useEffect(() => {
    setAuthBridge({
      token: () => token.current,
      membershipId: () => ids.current.membershipId,
      branchId: () => ids.current.branchId,
      refresh,
      onSessionLost: clear,
    });
    // Public pages (school websites, receipt checks) never need a session.
    if (!isPublicPath()) {
      void refresh().then((ok) => {
        if (!ok) setStatus('anonymous');
      });
    }
    return () => setAuthBridge(null);
  }, [refresh, clear]);

  const selectMembership = useCallback(
    (id: string) => {
      write(MEMBERSHIP_KEY, id);
      write(BRANCH_KEY, null);
      setActive(id, null);
      queryClient.removeQueries();
    },
    [queryClient, setActive],
  );

  const selectBranch = useCallback(
    (id: string | null) => {
      write(BRANCH_KEY, id);
      setActive(ids.current.membershipId, id);
      void queryClient.invalidateQueries();
    },
    [queryClient, setActive],
  );

  const signOut = useCallback(
    async (everywhere = false) => {
      try {
        if (everywhere) await api('/auth/logout-all', { method: 'POST' });
        else await fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'same-origin' });
      } finally {
        write(MEMBERSHIP_KEY, null);
        write(BRANCH_KEY, null);
        clear();
        router.replace('/login');
      }
    },
    [clear, router],
  );

  const setLanguage = useCallback(
    async (locale: Locale) => {
      document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=31536000; samesite=lax`;
      if (token.current) await api('/auth/me/language', { method: 'PUT', body: { language: locale } }).catch(() => undefined);
      setUser((u) => (u ? { ...u, preferredLanguage: locale } : u));
      router.refresh(); // re-renders server components with new messages; client data stays (FR-I18N-02)
    },
    [router],
  );

  const value = useMemo<SessionValue>(
    () => ({
      status,
      user,
      memberships,
      membershipId,
      branchId,
      activeMembership: memberships.find((m) => m.id === membershipId) ?? null,
      signedIn: apply,
      selectMembership,
      selectBranch,
      signOut,
      setLanguage,
    }),
    [status, user, memberships, membershipId, branchId, apply, selectMembership, selectBranch, signOut, setLanguage],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const v = useContext(SessionContext);
  if (!v) throw new Error('useSession outside SessionProvider');
  return v;
}

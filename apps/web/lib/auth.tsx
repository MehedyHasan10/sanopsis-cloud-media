'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import type { AuthTokens, LoginResponse, UserDto } from '@cloudmedia/shared';
import { api, getAccessTokenExpiresAt, isApiError, onSessionChange, refreshSession, setSession } from '@/lib/api/client';

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

export type LoginResult = { mfaRequired: true; mfaToken: string } | { mfaRequired: false; user: UserDto };

interface AuthContextValue {
  status: AuthStatus;
  user: UserDto | null;
  /** Error from the initial session restore when it failed for a reason other than "no session". */
  restoreError: string | null;
  login(email: string, password: string): Promise<LoginResult>;
  verifyMfa(input: { mfaToken: string; code?: string; recoveryCode?: string }): Promise<UserDto>;
  /** Adopt tokens returned by another endpoint (e.g. registration without verification). */
  acceptTokens(tokens: AuthTokens): void;
  logout(): Promise<void>;
  setUser(user: UserDto): void;
  reloadUser(): Promise<void>;
  retryRestore(): void;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const CHANNEL = 'cloudmedia-auth';
const PUBLIC_ONLY_PREFIXES = ['/status', '/docs'];

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUserState] = useState<UserDto | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  // Whether a session existed, so a failed restore on a signed-out visit does not wipe public queries.
  const hadSession = useRef(false);

  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    const expiresAt = getAccessTokenExpiresAt();
    if (!expiresAt) return;
    // Refresh one minute before expiry (at least 10 s from now).
    const delay = Math.max(10_000, expiresAt - Date.now() - 60_000);
    refreshTimer.current = setTimeout(() => {
      refreshSession().catch(() => undefined);
    }, delay);
  }, []);

  // Session listener: keeps React state in sync with the API client's token store.
  useEffect(() => {
    return onSessionChange((tokens) => {
      if (tokens) {
        hadSession.current = true;
        setUserState(tokens.user);
        setStatus('authenticated');
        scheduleRefresh();
      } else {
        if (refreshTimer.current) clearTimeout(refreshTimer.current);
        setUserState(null);
        setStatus('unauthenticated');
        // Drop cached private data on sign-out. Without a prior session there is nothing private,
        // and clearing would cancel public queries in flight (status, registration settings).
        if (hadSession.current) {
          hadSession.current = false;
          queryClient.clear();
        }
      }
    });
  }, [queryClient, scheduleRefresh]);

  // Restore the session from the refresh cookie on load. Public-only pages (status, docs) skip it:
  // they may be served from another host whose origin the API does not accept for cookie routes.
  const pathname = usePathname() ?? '/';
  const skipRestore = PUBLIC_ONLY_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const attempted = useRef(-1);
  useEffect(() => {
    if (skipRestore || attempted.current === restoreAttempt) return;
    attempted.current = restoreAttempt;
    refreshSession()
      .then(() => setRestoreError(null))
      .catch((err: unknown) => {
        setRestoreError(isApiError(err) && err.status === 0 ? err.message : null);
        setStatus('unauthenticated');
      });
  }, [skipRestore, restoreAttempt]);

  // Cross-tab sign-out.
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const bc = new BroadcastChannel(CHANNEL);
    channel.current = bc;
    bc.onmessage = (event: MessageEvent<{ type: string }>) => {
      if (event.data?.type === 'logout') setSession(null);
    };
    return () => {
      bc.close();
      channel.current = null;
    };
  }, []);

  useEffect(
    () => () => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    },
    [],
  );

  const login = useCallback(async (email: string, password: string): Promise<LoginResult> => {
    const res = await api.post<LoginResponse>('/auth/login', { email, password }, { auth: false });
    if ('mfaRequired' in res && res.mfaRequired) return { mfaRequired: true, mfaToken: res.mfaToken };
    const tokens = res as AuthTokens;
    setSession(tokens);
    return { mfaRequired: false, user: tokens.user };
  }, []);

  const verifyMfa = useCallback(async (input: { mfaToken: string; code?: string; recoveryCode?: string }) => {
    const tokens = await api.post<AuthTokens>('/auth/2fa/verify', input, { auth: false });
    setSession(tokens);
    return tokens.user;
  }, []);

  const acceptTokens = useCallback((tokens: AuthTokens) => setSession(tokens), []);

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout', undefined, { retryOn401: false });
    } finally {
      setSession(null);
      channel.current?.postMessage({ type: 'logout' });
    }
  }, []);

  const setUser = useCallback((next: UserDto) => setUserState(next), []);

  const reloadUser = useCallback(async () => {
    const me = await api.get<UserDto>('/account');
    setUserState(me);
  }, []);

  const retryRestore = useCallback(() => {
    setStatus('loading');
    setRestoreAttempt((n) => n + 1);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ status, user, restoreError, login, verifyMfa, acceptTokens, logout, setUser, reloadUser, retryRestore }),
    [status, user, restoreError, login, verifyMfa, acceptTokens, logout, setUser, reloadUser, retryRestore],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>');
  return value;
}

/** Signed-in user (throws when rendered outside the protected shell). */
export function useUser(): UserDto {
  const { user } = useAuth();
  if (!user) throw new Error('useUser requires an authenticated session');
  return user;
}

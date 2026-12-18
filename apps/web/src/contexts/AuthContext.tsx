import type { ReactNode } from 'react';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { AuthResponse, UserProfile } from '@travel-planner/shared';
import {
  AUTH_TOKEN_STORAGE_KEY,
  createApiClient,
  describeApiError,
  type ApiClient,
  type AuthCredentials,
  type ChangePasswordPayload,
  type RegisterPayload,
} from '../lib/api';
import { i18n, LOCALE_STORAGE_KEY } from '../i18n';
import { GUEST_STORAGE_KEY, migrateGuestTrips, type GuestMigrationResult } from '../lib/guestStore';

export type AuthStatus = 'loading' | 'guest' | 'anonymous' | 'authenticated';

export interface AuthContextValue {
  client: ApiClient;
  status: AuthStatus;
  user: UserProfile | null;
  token: string | null;
  error: string | null;
  pending: boolean;
  login: (credentials: AuthCredentials) => Promise<boolean>;
  register: (payload: RegisterPayload) => Promise<boolean>;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
  updateProfile: (displayName: string) => Promise<boolean>;
  changePassword: (payload: ChangePasswordPayload) => Promise<boolean>;
  clearError: () => void;
  isGuest: boolean;
  enterGuestMode: () => void;
  lastMigration: GuestMigrationResult | null;
  clearLastMigration: () => void;
}

/** Every key written by this app shares this prefix, so a sign-out can purge the cache. */
const STORAGE_PREFIX = 'travel-route-planner';

const AuthContext = createContext<AuthContextValue | null>(null);

function readStoredToken(): string | null {
  try {
    const stored = window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
    return stored && stored.trim().length > 0 ? stored : null;
  } catch {
    return null;
  }
}

function persistToken(token: string | null): void {
  try {
    if (token) {
      window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
      return;
    }
    window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
  } catch {
    /* storage can be unavailable in private mode — auth still works in memory */
  }
}

/** Removes the access token plus any cached trip data left by the previous account. */
function clearStoredAuth(): void {
  try {
    window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    const stale: string[] = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (
        key &&
        key.startsWith(`${STORAGE_PREFIX}.`) &&
        key !== LOCALE_STORAGE_KEY &&
        key !== GUEST_STORAGE_KEY
      ) {
        stale.push(key);
      }
    }
    stale.forEach((key) => window.localStorage.removeItem(key));
  } catch {
    /* nothing else to do when storage is blocked */
  }
}

export function AuthProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const [token, setToken] = useState<string | null>(() => readStoredToken());
  const [user, setUser] = useState<UserProfile | null>(null);
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [lastMigration, setLastMigration] = useState<GuestMigrationResult | null>(null);

  const tokenRef = useRef<string | null>(token);
  tokenRef.current = token;

  const applyToken = useCallback((next: string | null) => {
    tokenRef.current = next;
    persistToken(next);
    setToken(next);
  }, []);

  const handleUnauthorized = useCallback(() => {
    tokenRef.current = null;
    persistToken(null);
    setToken(null);
    setUser(null);
    setStatus('anonymous');
    setError(i18n.t('auth.sessionExpired'));
  }, []);

  const consumeAuthResponse = useCallback(
    (response: AuthResponse): void => {
      applyToken(response.accessToken);
      setUser(response.user);
      setStatus('authenticated');
      setError(null);
    },
    [applyToken],
  );

  const client = useMemo(
    () =>
      createApiClient({
        getToken: () => tokenRef.current,
        onUnauthorized: handleUnauthorized,
        onAuthRefreshed: consumeAuthResponse,
      }),
    [handleUnauthorized, consumeAuthResponse],
  );

  /* ------------------------------------------------------------------ boot */
  // `/auth/me` runs first because a stored access token may still be valid; the
  // API client transparently falls back to a silent `/auth/refresh` (httpOnly
  // cookie) on 401, and a bare refresh covers the "no token at all" case.
  useEffect(() => {
    let cancelled = false;

    const restore = async (): Promise<void> => {
      if (readStoredToken()) {
        try {
          const profile = await client.me();
          if (cancelled) {
            return;
          }
          setUser(profile);
          setStatus('authenticated');
          return;
        } catch {
          /* fall through to the refresh-cookie attempt */
        }
      }
      if (cancelled) {
        return;
      }
      try {
        const session = await client.refresh();
        if (cancelled) {
          return;
        }
        consumeAuthResponse(session);
      } catch {
        if (cancelled) {
          return;
        }
        applyToken(null);
        setUser(null);
        setStatus('guest');
      }
    };

    void restore();

    return () => {
      cancelled = true;
    };
  }, [client, applyToken, consumeAuthResponse]);

  const login = useCallback(
    async (credentials: AuthCredentials): Promise<boolean> => {
      setPending(true);
      setError(null);
      try {
        const response = await client.login(credentials);
        applyToken(response.accessToken);
        setUser(response.user);
        setError(null);
        const migration = await migrateGuestTrips(client);
        if (migration.migratedCount > 0 || migration.failedCount > 0) {
          setLastMigration(migration);
        }
        setStatus('authenticated');
        return true;
      } catch (caught) {
        setError(describeApiError(caught));
        return false;
      } finally {
        setPending(false);
      }
    },
    [client, applyToken],
  );

  const register = useCallback(
    async (payload: RegisterPayload): Promise<boolean> => {
      setPending(true);
      setError(null);
      // Drop any leftover session/cache from a previous account before creating a new one.
      // Guest storage is preserved so `migrateGuestTrips` below can import those trips.
      clearStoredAuth();
      applyToken(null);
      setUser(null);
      try {
        const response = await client.register(payload);
        applyToken(response.accessToken);
        setUser(response.user);
        setError(null);
        const migration = await migrateGuestTrips(client);
        if (migration.migratedCount > 0 || migration.failedCount > 0) {
          setLastMigration(migration);
        }
        setStatus('authenticated');
        return true;
      } catch (caught) {
        setError(describeApiError(caught));
        return false;
      } finally {
        setPending(false);
      }
    },
    [client, applyToken],
  );

  const logout = useCallback(async (): Promise<void> => {
    try {
      await client.logout();
    } catch {
      /* the local session is cleared even when the server call fails */
    }
    clearStoredAuth();
    applyToken(null);
    setUser(null);
    setStatus('anonymous');
    setError(null);
  }, [client, applyToken]);

  const logoutAll = useCallback(async (): Promise<void> => {
    try {
      await client.logoutAll();
    } catch (caught) {
      setError(describeApiError(caught));
      throw caught;
    }
    clearStoredAuth();
    applyToken(null);
    setUser(null);
    setStatus('anonymous');
    setError(null);
  }, [client, applyToken]);

  const updateProfile = useCallback(
    async (displayName: string): Promise<boolean> => {
      setPending(true);
      setError(null);
      try {
        setUser(await client.updateProfile(displayName));
        return true;
      } catch (caught) {
        setError(describeApiError(caught));
        return false;
      } finally {
        setPending(false);
      }
    },
    [client],
  );

  const changePassword = useCallback(
    async (payload: ChangePasswordPayload): Promise<boolean> => {
      setPending(true);
      setError(null);
      try {
        await client.changePassword(payload);
        return true;
      } catch (caught) {
        setError(describeApiError(caught));
        return false;
      } finally {
        setPending(false);
      }
    },
    [client],
  );

  const clearError = useCallback(() => setError(null), []);

  const enterGuestMode = useCallback(() => {
    setError(null);
    setStatus('guest');
  }, []);

  const clearLastMigration = useCallback(() => setLastMigration(null), []);

  const isGuest = status === 'guest';

  const value = useMemo<AuthContextValue>(
    () => ({
      client,
      status,
      user,
      token,
      error,
      pending,
      login,
      register,
      logout,
      logoutAll,
      updateProfile,
      changePassword,
      clearError,
      isGuest,
      enterGuestMode,
      lastMigration,
      clearLastMigration,
    }),
    [
      client,
      status,
      user,
      token,
      error,
      pending,
      login,
      register,
      logout,
      logoutAll,
      updateProfile,
      changePassword,
      clearError,
      isGuest,
      enterGuestMode,
      lastMigration,
      clearLastMigration,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used inside <AuthProvider>');
  }
  return context;
}

import type { ReactNode } from 'react';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { isMessageCode, MessageCode, type AuthResponse, type UserProfile } from '@travel-planner/shared';
import {
  ApiError,
  AUTH_TOKEN_STORAGE_KEY,
  createApiClient,
  describeApiError,
  getGoogleAuthUrl,
  type ApiClient,
  type AuthCredentials,
  type ChangePasswordPayload,
  type RegisterPayload,
} from '../lib/api';
import { i18n, LOCALE_STORAGE_KEY, translateMessage } from '../i18n';
import { GUEST_STORAGE_KEY, migrateGuestTrips, type GuestMigrationResult } from '../lib/guestStore';
import { TOUR_STORAGE_KEY } from '../lib/onboardingTour';

export type AuthStatus = 'loading' | 'guest' | 'anonymous' | 'authenticated';

export type OAuthOrigin = 'auth-view' | 'auth-modal';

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
  refreshProfile: () => Promise<void>;
  resendVerification: () => Promise<{ ok: boolean; error?: string }>;
  forgotPassword: (email: string) => Promise<{ ok: boolean; error?: string }>;
  clearError: () => void;
  isGuest: boolean;
  enterGuestMode: () => void;
  lastMigration: GuestMigrationResult | null;
  clearLastMigration: () => void;
  googleAuthEnabled: boolean;
  startGoogleLogin: (origin: OAuthOrigin) => void;
  oauthModalError: string | null;
  clearOAuthModalError: () => void;
}

/** Every key written by this app shares this prefix, so a sign-out can purge the cache. */
const STORAGE_PREFIX = 'travel-route-planner';

/** Device-scoped keys kept across sign-out and account registration. */
const PRESERVED_DEVICE_STORAGE_KEYS = new Set<string>([
  LOCALE_STORAGE_KEY,
  GUEST_STORAGE_KEY,
  TOUR_STORAGE_KEY,
]);

/** Session-scoped key remembering where to return after the Google redirect. */
const OAUTH_RETURN_STORAGE_KEY = `${STORAGE_PREFIX}.oauthReturn`;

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
export function clearStoredAuth(): void {
  try {
    window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    const stale: string[] = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (
        key &&
        key.startsWith(`${STORAGE_PREFIX}.`) &&
        !PRESERVED_DEVICE_STORAGE_KEYS.has(key)
      ) {
        stale.push(key);
      }
    }
    stale.forEach((key) => window.localStorage.removeItem(key));
  } catch {
    /* nothing else to do when storage is blocked */
  }
}

interface OAuthReturnParams {
  oauth: string | null;
  oauthError: string | null;
}

/** Reads and strips the one-shot OAuth result query params from the URL. */
function readAndClearOAuthParams(): OAuthReturnParams {
  try {
    const url = new URL(window.location.href);
    const oauth = url.searchParams.get('oauth');
    const oauthError = url.searchParams.get('oauth_error');
    if (oauth !== null || oauthError !== null) {
      url.searchParams.delete('oauth');
      url.searchParams.delete('oauth_error');
      window.history.replaceState(
        window.history.state,
        '',
        `${url.pathname}${url.search}${url.hash}`,
      );
    }
    return { oauth, oauthError };
  } catch {
    return { oauth: null, oauthError: null };
  }
}

/** Reads and clears the stored OAuth return origin, defaulting to the modal-safe value. */
function readAndClearOAuthOrigin(): OAuthOrigin {
  try {
    const origin = window.sessionStorage.getItem(OAUTH_RETURN_STORAGE_KEY);
    window.sessionStorage.removeItem(OAUTH_RETURN_STORAGE_KEY);
    return origin === 'auth-view' ? 'auth-view' : 'auth-modal';
  } catch {
    return 'auth-modal';
  }
}

function currentAuthLocale(): 'vi' | 'en' {
  return i18n.language.toLowerCase().startsWith('en') ? 'en' : 'vi';
}

export function AuthProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const [token, setToken] = useState<string | null>(() => readStoredToken());
  const [user, setUser] = useState<UserProfile | null>(null);
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [lastMigration, setLastMigration] = useState<GuestMigrationResult | null>(null);
  const [googleAuthEnabled, setGoogleAuthEnabled] = useState(false);
  const [oauthModalError, setOAuthModalError] = useState<string | null>(null);

  const tokenRef = useRef<string | null>(token);
  tokenRef.current = token;

  const pendingOAuthRef = useRef<{
    oauth: string | null;
    oauthError: string | null;
    origin: OAuthOrigin;
  } | null>(null);
  const oauthSuccessPromiseRef = useRef<Promise<{
    session: AuthResponse;
    migration: GuestMigrationResult;
  }> | null>(null);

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
  // A returning Google OAuth flow is handled before the normal boot so the
  // one-shot `oauth`/`oauth_error` query params survive StrictMode remounts.
  useEffect(() => {
    let cancelled = false;

    const restore = async (): Promise<void> => {
      if (pendingOAuthRef.current === null) {
        const { oauth, oauthError } = readAndClearOAuthParams();
        pendingOAuthRef.current = { oauth, oauthError, origin: readAndClearOAuthOrigin() };
      }
      const { oauth, oauthError, origin } = pendingOAuthRef.current;

      if (oauth === 'google_success') {
        if (oauthSuccessPromiseRef.current === null) {
          applyToken(null);
          oauthSuccessPromiseRef.current = (async () => {
            // Bypass `client.refresh()` so `onAuthRefreshed` does not flip
            // status to `'authenticated'` before guest trips finish migrating.
            const session = await client.request<AuthResponse>('/auth/refresh', {
              method: 'POST',
              anonymous: true,
            });
            applyToken(session.accessToken);
            const migration = await migrateGuestTrips(client);
            return { session, migration };
          })();
        }
        try {
          const { session, migration } = await oauthSuccessPromiseRef.current;
          if (cancelled) {
            return;
          }
          setUser(session.user);
          setError(null);
          setOAuthModalError(null);
          if (migration.migratedCount > 0 || migration.failedCount > 0) {
            setLastMigration(migration);
          }
          setStatus('authenticated');
        } catch (caught) {
          if (cancelled) {
            return;
          }
          applyToken(null);
          setUser(null);
          const message =
            caught instanceof ApiError
              ? describeApiError(caught)
              : translateMessage(MessageCode.AUTH_GOOGLE_FAILED);
          if (origin === 'auth-view') {
            setError(message);
            setStatus('anonymous');
          } else {
            setOAuthModalError(message);
            setStatus('guest');
          }
        }
        return;
      }

      if (oauthError !== null) {
        const code = isMessageCode(oauthError) ? oauthError : MessageCode.AUTH_GOOGLE_FAILED;
        const isCancelled = code === MessageCode.AUTH_GOOGLE_CANCELLED;
        const message = translateMessage(code);
        applyToken(null);
        setUser(null);
        if (origin === 'auth-view') {
          setError(isCancelled ? null : message);
          setStatus('anonymous');
        } else {
          setOAuthModalError(isCancelled ? null : message);
          setStatus('guest');
        }
        return;
      }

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

  useEffect(() => {
    let cancelled = false;
    client
      .authProviders()
      .then((result) => {
        if (!cancelled) {
          setGoogleAuthEnabled(result.google === true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setGoogleAuthEnabled(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [client]);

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
        const response = await client.register({
          ...payload,
          locale: payload.locale ?? currentAuthLocale(),
        });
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
        setUser((current) => (current ? { ...current, hasPassword: true } : current));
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

  const refreshProfile = useCallback(async (): Promise<void> => {
    if (!tokenRef.current) {
      return;
    }
    try {
      const profile = await client.me();
      setUser(profile);
    } catch {
      // Ignore: session may have expired; caller keeps its own UI state.
    }
  }, [client]);

  const resendVerification = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    try {
      await client.resendVerification(currentAuthLocale());
      return { ok: true };
    } catch (caught) {
      return { ok: false, error: describeApiError(caught) };
    }
  }, [client]);

  const forgotPassword = useCallback(
    async (email: string): Promise<{ ok: boolean; error?: string }> => {
      try {
        await client.forgotPassword({ email: email.trim(), locale: currentAuthLocale() });
        return { ok: true };
      } catch (caught) {
        return { ok: false, error: describeApiError(caught) };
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

  const startGoogleLogin = useCallback(
    (origin: OAuthOrigin): void => {
      try {
        window.sessionStorage.setItem(OAUTH_RETURN_STORAGE_KEY, origin);
      } catch {
        /* private mode: still proceed with the OAuth redirect */
      }
      window.location.assign(getGoogleAuthUrl(client.baseUrl));
    },
    [client],
  );

  const clearOAuthModalError = useCallback(() => setOAuthModalError(null), []);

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
      refreshProfile,
      resendVerification,
      forgotPassword,
      clearError,
      isGuest,
      enterGuestMode,
      lastMigration,
      clearLastMigration,
      googleAuthEnabled,
      startGoogleLogin,
      oauthModalError,
      clearOAuthModalError,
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
      refreshProfile,
      resendVerification,
      forgotPassword,
      clearError,
      isGuest,
      enterGuestMode,
      lastMigration,
      clearLastMigration,
      googleAuthEnabled,
      startGoogleLogin,
      oauthModalError,
      clearOAuthModalError,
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

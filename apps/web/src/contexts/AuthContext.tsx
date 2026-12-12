import type { ReactNode } from 'react';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { AuthResponse, UserProfile } from '@travel-planner/shared';
import {
  AUTH_TOKEN_STORAGE_KEY,
  createApiClient,
  describeApiError,
  type ApiClient,
  type AuthCredentials,
  type RegisterPayload,
} from '../lib/api';

export type AuthStatus = 'loading' | 'anonymous' | 'authenticated';

export interface AuthContextValue {
  client: ApiClient;
  status: AuthStatus;
  user: UserProfile | null;
  token: string | null;
  error: string | null;
  pending: boolean;
  login: (credentials: AuthCredentials) => Promise<boolean>;
  register: (payload: RegisterPayload) => Promise<boolean>;
  logout: () => void;
  clearError: () => void;
}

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

export function AuthProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const [token, setToken] = useState<string | null>(() => readStoredToken());
  const [user, setUser] = useState<UserProfile | null>(null);
  const [status, setStatus] = useState<AuthStatus>(() => (readStoredToken() ? 'loading' : 'anonymous'));
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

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
    setError('Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.');
  }, []);

  const client = useMemo(
    () =>
      createApiClient({
        getToken: () => tokenRef.current,
        onUnauthorized: handleUnauthorized,
      }),
    [handleUnauthorized],
  );

  useEffect(() => {
    const stored = readStoredToken();
    if (!stored) {
      setStatus('anonymous');
      return;
    }
    let cancelled = false;
    setStatus('loading');

    client
      .me()
      .then((profile) => {
        if (cancelled) {
          return;
        }
        setUser(profile);
        setStatus('authenticated');
      })
      .catch(() => {
        if (cancelled) {
          return;
        }
        applyToken(null);
        setUser(null);
        setStatus('anonymous');
      });

    return () => {
      cancelled = true;
    };
  }, [client, applyToken]);

  const consumeAuthResponse = useCallback(
    (response: AuthResponse): void => {
      applyToken(response.accessToken);
      setUser(response.user);
      setStatus('authenticated');
      setError(null);
    },
    [applyToken],
  );

  const login = useCallback(
    async (credentials: AuthCredentials): Promise<boolean> => {
      setPending(true);
      setError(null);
      try {
        consumeAuthResponse(await client.login(credentials));
        return true;
      } catch (caught) {
        setError(describeApiError(caught));
        return false;
      } finally {
        setPending(false);
      }
    },
    [client, consumeAuthResponse],
  );

  const register = useCallback(
    async (payload: RegisterPayload): Promise<boolean> => {
      setPending(true);
      setError(null);
      try {
        consumeAuthResponse(await client.register(payload));
        return true;
      } catch (caught) {
        setError(describeApiError(caught));
        return false;
      } finally {
        setPending(false);
      }
    },
    [client, consumeAuthResponse],
  );

  const logout = useCallback(() => {
    applyToken(null);
    setUser(null);
    setStatus('anonymous');
    setError(null);
  }, [applyToken]);

  const clearError = useCallback(() => setError(null), []);

  const value = useMemo<AuthContextValue>(
    () => ({ client, status, user, token, error, pending, login, register, logout, clearError }),
    [client, status, user, token, error, pending, login, register, logout, clearError],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth phải được dùng bên trong <AuthProvider>');
  }
  return context;
}

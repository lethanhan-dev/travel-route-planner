import { useEffect, useState } from 'react';

export type AppRoute = 'root' | 'welcome' | 'privacy' | 'app' | 'shared' | 'reset-password' | 'verify-email';

export const NAVIGATE_EVENT = 'trp:navigate';

export const SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,32}$/;

export const PENDING_CLONE_STORAGE_KEY = 'travel-route-planner.pendingClone';

export function parseAppRoute(pathname: string): AppRoute {
  const trimmed = pathname.trim();
  const normalized = trimmed.length > 1 ? trimmed.replace(/\/+$/, '') : trimmed;
  if (normalized === '/' || normalized === '') {
    return 'root';
  }
  if (normalized === '/welcome') {
    return 'welcome';
  }
  if (normalized === '/privacy') {
    return 'privacy';
  }
  if (normalized === '/reset-password') {
    return 'reset-password';
  }
  if (normalized === '/verify-email') {
    return 'verify-email';
  }
  if (normalized === '/s' || normalized.startsWith('/s/')) {
    return 'shared';
  }
  return 'app';
}

export function parseShareToken(pathname: string): string | null {
  const trimmed = pathname.trim();
  const match = /^\/s\/([^/]+)\/?$/.exec(trimmed);
  if (!match?.[1]) {
    return null;
  }
  let token: string;
  try {
    token = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  return SHARE_TOKEN_PATTERN.test(token) ? token : null;
}

export function buildShareUrl(shareToken: string): string {
  if (typeof window === 'undefined') {
    return `/s/${encodeURIComponent(shareToken)}`;
  }
  return `${window.location.origin}/s/${encodeURIComponent(shareToken)}`;
}

export function setPendingCloneToken(token: string | null): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    if (token === null) {
      window.sessionStorage.removeItem(PENDING_CLONE_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(PENDING_CLONE_STORAGE_KEY, token);
    }
  } catch {
    // sessionStorage may be unavailable in strict private mode
  }
}

export function consumePendingCloneToken(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const raw = window.sessionStorage.getItem(PENDING_CLONE_STORAGE_KEY);
    window.sessionStorage.removeItem(PENDING_CLONE_STORAGE_KEY);
    if (raw === null) {
      return null;
    }
    return SHARE_TOKEN_PATTERN.test(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function shouldRedirectToApp(
  route: AppRoute,
  status: 'loading' | 'guest' | 'anonymous' | 'authenticated',
  dirtyGuestCount: number,
  hasOAuth: boolean,
): boolean {
  if (route === 'root' && (hasOAuth || status === 'authenticated' || dirtyGuestCount > 0)) {
    return true;
  }
  if (route === 'welcome' && status === 'authenticated') {
    return true;
  }
  return false;
}

export function hasOAuthParams(search: string): boolean {
  const params = new URLSearchParams(search);
  return params.has('oauth') || params.has('oauth_error');
}

export function readOneShotQueryParam(name: string): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const url = new URL(window.location.href);
    const value = url.searchParams.get(name);
    if (value === null) {
      return null;
    }
    url.searchParams.delete(name);
    window.history.replaceState(
      window.history.state,
      '',
      `${url.pathname}${url.search}${url.hash}`,
    );
    return value;
  } catch {
    return null;
  }
}

export function navigateTo(path: string, replace = false): void {
  if (typeof window === 'undefined') {
    return;
  }
  if (replace) {
    window.history.replaceState({}, '', path);
  } else {
    window.history.pushState({}, '', path);
  }
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
  const route = parseAppRoute(path);
  if (
    (route === 'welcome' ||
      route === 'privacy' ||
      route === 'root' ||
      route === 'shared' ||
      route === 'reset-password' ||
      route === 'verify-email') &&
    !path.includes('#')
  ) {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }
}

export function useAppRoute(): AppRoute {
  const [route, setRoute] = useState<AppRoute>(() =>
    typeof window === 'undefined' ? 'root' : parseAppRoute(window.location.pathname),
  );

  useEffect(() => {
    const update = (): void => {
      setRoute(parseAppRoute(window.location.pathname));
    };
    window.addEventListener('popstate', update);
    window.addEventListener(NAVIGATE_EVENT, update);
    return () => {
      window.removeEventListener('popstate', update);
      window.removeEventListener(NAVIGATE_EVENT, update);
    };
  }, []);

  return route;
}

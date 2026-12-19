import { useEffect, useState } from 'react';

export type AppRoute = 'root' | 'welcome' | 'privacy' | 'app';

export const NAVIGATE_EVENT = 'trp:navigate';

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
  return 'app';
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
  if ((route === 'welcome' || route === 'privacy' || route === 'root') && !path.includes('#')) {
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

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  NAVIGATE_EVENT,
  PENDING_CLONE_STORAGE_KEY,
  SHARE_TOKEN_PATTERN,
  buildShareUrl,
  consumePendingCloneToken,
  hasOAuthParams,
  navigateTo,
  parseAppRoute,
  parseShareToken,
  readOneShotQueryParam,
  setPendingCloneToken,
  shouldRedirectToApp,
} from './routes';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => {
      store.clear();
    },
    getItem: (key) => store.get(key) ?? null,
    key: (index) => Array.from(store.keys())[index] ?? null,
    removeItem: (key) => {
      store.delete(key);
    },
    setItem: (key, value) => {
      store.set(key, String(value));
    },
  };
}

interface FakeWindow {
  location: { href: string; origin: string };
  history: {
    state: unknown;
    replaceState: ReturnType<typeof vi.fn<(state: unknown, title: string, url?: string) => void>>;
    pushState: ReturnType<typeof vi.fn<(state: unknown, title: string, url?: string) => void>>;
  };
  sessionStorage: Storage;
  dispatchEvent: ReturnType<typeof vi.fn<(event: Event) => boolean>>;
  scrollTo: ReturnType<typeof vi.fn<(options?: ScrollToOptions) => void>>;
}

function installWindow(href: string): FakeWindow {
  const fake: FakeWindow = {
    location: { href, origin: new URL(href).origin },
    history: {
      state: null,
      replaceState: vi.fn<(state: unknown, title: string, url?: string) => void>(),
      pushState: vi.fn<(state: unknown, title: string, url?: string) => void>(),
    },
    sessionStorage: createMemoryStorage(),
    dispatchEvent: vi.fn<(event: Event) => boolean>(() => true),
    scrollTo: vi.fn<(options?: ScrollToOptions) => void>(),
  };
  Object.defineProperty(globalThis, 'window', {
    value: fake,
    configurable: true,
    writable: true,
  });
  return fake;
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'window');
});

describe('parseAppRoute', () => {
  it.each([
    ['/', 'root'],
    ['', 'root'],
    ['/welcome', 'welcome'],
    ['/welcome/', 'welcome'],
    ['/privacy', 'privacy'],
    ['/privacy/', 'privacy'],
    ['/reset-password', 'reset-password'],
    ['/reset-password/', 'reset-password'],
    ['  /reset-password  ', 'reset-password'],
    ['/verify-email', 'verify-email'],
    ['/verify-email/', 'verify-email'],
    ['  /verify-email  ', 'verify-email'],
    ['/app', 'app'],
    ['/app/', 'app'],
    ['/s/abc12345', 'shared'],
    ['/s', 'shared'],
    ['/s/', 'shared'],
    ['  /s/abc12345/  ', 'shared'],
    ['/some/unknown/path', 'app'],
    ['  /welcome  ', 'welcome'],
  ])('maps "%s" to "%s"', (pathname, expected) => {
    expect(parseAppRoute(pathname)).toBe(expected);
  });
});

describe('shouldRedirectToApp', () => {
  const allStatuses = ['loading', 'guest', 'anonymous', 'authenticated'] as const;

  it.each(allStatuses)('returns true for root with hasOAuth=true when status=%s', (status) => {
    expect(shouldRedirectToApp('root', status, 0, true)).toBe(true);
  });

  it('returns true for root with hasOAuth=true even when guest has dirty trips', () => {
    expect(shouldRedirectToApp('root', 'guest', 1, true)).toBe(true);
  });

  it('returns true for root when authenticated', () => {
    expect(shouldRedirectToApp('root', 'authenticated', 0, false)).toBe(true);
  });

  it('returns true for root when guest with dirty guest trips', () => {
    expect(shouldRedirectToApp('root', 'guest', 1, false)).toBe(true);
  });

  it('returns false for root when guest has no dirty trips and no OAuth', () => {
    expect(shouldRedirectToApp('root', 'guest', 0, false)).toBe(false);
  });

  it('returns false for root when loading has no dirty trips and no OAuth', () => {
    expect(shouldRedirectToApp('root', 'loading', 0, false)).toBe(false);
  });

  it('returns true for welcome when authenticated', () => {
    expect(shouldRedirectToApp('welcome', 'authenticated', 0, false)).toBe(true);
  });

  it('returns true for welcome when authenticated even with dirty trips and OAuth', () => {
    expect(shouldRedirectToApp('welcome', 'authenticated', 2, true)).toBe(true);
  });

  it.each(['loading', 'guest', 'anonymous'] as const)(
    'returns false for welcome when status=%s regardless of dirty trips or OAuth',
    (status) => {
      expect(shouldRedirectToApp('welcome', status, 0, false)).toBe(false);
      expect(shouldRedirectToApp('welcome', status, 3, false)).toBe(false);
      expect(shouldRedirectToApp('welcome', status, 0, true)).toBe(false);
      expect(shouldRedirectToApp('welcome', status, 3, true)).toBe(false);
    },
  );

  it.each(allStatuses)('returns false for privacy when status=%s', (status) => {
    expect(shouldRedirectToApp('privacy', status, 0, false)).toBe(false);
    expect(shouldRedirectToApp('privacy', status, 2, true)).toBe(false);
  });

  it.each(allStatuses)('returns false for app when status=%s', (status) => {
    expect(shouldRedirectToApp('app', status, 0, false)).toBe(false);
    expect(shouldRedirectToApp('app', status, 2, true)).toBe(false);
  });

  it.each(allStatuses)('returns false for shared when status=%s', (status) => {
    expect(shouldRedirectToApp('shared', status, 0, false)).toBe(false);
    expect(shouldRedirectToApp('shared', status, 2, true)).toBe(false);
    expect(shouldRedirectToApp('shared', status, 0, true)).toBe(false);
  });

  it.each(allStatuses)(
    'returns false for reset-password when status=%s (even authenticated or dirty guest)',
    (status) => {
      expect(shouldRedirectToApp('reset-password', status, 0, false)).toBe(false);
      expect(shouldRedirectToApp('reset-password', status, 2, false)).toBe(false);
      expect(shouldRedirectToApp('reset-password', status, 0, true)).toBe(false);
      expect(shouldRedirectToApp('reset-password', status, 2, true)).toBe(false);
    },
  );

  it.each(allStatuses)(
    'returns false for verify-email when status=%s (even authenticated or dirty guest)',
    (status) => {
      expect(shouldRedirectToApp('verify-email', status, 0, false)).toBe(false);
      expect(shouldRedirectToApp('verify-email', status, 2, false)).toBe(false);
      expect(shouldRedirectToApp('verify-email', status, 0, true)).toBe(false);
      expect(shouldRedirectToApp('verify-email', status, 2, true)).toBe(false);
    },
  );
});

describe('hasOAuthParams', () => {
  it('detects the oauth param', () => {
    expect(hasOAuthParams('?oauth=google_success')).toBe(true);
  });

  it('detects the oauth_error param', () => {
    expect(hasOAuthParams('?oauth_error=AUTH_GOOGLE_CANCELLED')).toBe(true);
  });

  it('ignores unrelated params', () => {
    expect(hasOAuthParams('?foo=bar')).toBe(false);
  });

  it('is false for an empty query string', () => {
    expect(hasOAuthParams('')).toBe(false);
  });
});

describe('navigateTo', () => {
  it('pushes history state and dispatches NAVIGATE_EVENT by default', () => {
    const fake = installWindow('https://app.example.com/');
    navigateTo('/app');
    expect(fake.history.pushState).toHaveBeenCalledWith({}, '', '/app');
    expect(fake.history.replaceState).not.toHaveBeenCalled();
    expect(fake.dispatchEvent).toHaveBeenCalledTimes(1);
    const event = fake.dispatchEvent.mock.calls[0]?.[0];
    expect(event?.type).toBe(NAVIGATE_EVENT);
  });

  it('replaces history state when replace=true', () => {
    const fake = installWindow('https://app.example.com/');
    navigateTo('/app', true);
    expect(fake.history.replaceState).toHaveBeenCalledWith({}, '', '/app');
    expect(fake.history.pushState).not.toHaveBeenCalled();
  });

  it('scrolls to top for a welcome route without a hash', () => {
    const fake = installWindow('https://app.example.com/');
    navigateTo('/welcome');
    expect(fake.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
  });

  it('scrolls to top for a root route without a hash', () => {
    const fake = installWindow('https://app.example.com/');
    navigateTo('/');
    expect(fake.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
  });

  it('does not scroll for the app route', () => {
    const fake = installWindow('https://app.example.com/');
    navigateTo('/app');
    expect(fake.scrollTo).not.toHaveBeenCalled();
  });

  it('scrolls to top for a shared route without a hash', () => {
    const fake = installWindow('https://app.example.com/');
    navigateTo('/s/abc12345');
    expect(fake.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
  });

  it('scrolls to top for reset-password and verify-email routes without a hash', () => {
    const fake = installWindow('https://app.example.com/');
    navigateTo('/reset-password');
    navigateTo('/verify-email');
    expect(fake.scrollTo).toHaveBeenCalledTimes(2);
    expect(fake.scrollTo).toHaveBeenNthCalledWith(1, { top: 0, behavior: 'auto' });
    expect(fake.scrollTo).toHaveBeenNthCalledWith(2, { top: 0, behavior: 'auto' });
  });

  it('does not scroll for a shared route with a hash fragment', () => {
    const fake = installWindow('https://app.example.com/');
    navigateTo('/s/abc12345#spots');
    expect(fake.scrollTo).not.toHaveBeenCalled();
  });

  it('does not scroll when the target path has a hash fragment', () => {
    const fake = installWindow('https://app.example.com/');
    navigateTo('/welcome#section');
    expect(fake.scrollTo).not.toHaveBeenCalled();
  });
});

describe('parseShareToken', () => {
  it('extracts a valid token with or without a trailing slash', () => {
    expect(parseShareToken('/s/abc12345')).toBe('abc12345');
    expect(parseShareToken('/s/abc12345/')).toBe('abc12345');
    expect(parseShareToken('  /s/AbC_123-xy/  ')).toBe('AbC_123-xy');
  });

  it('decodes a percent-encoded token before validating', () => {
    expect(parseShareToken('/s/%61bc12345')).toBe('abc12345');
  });

  it('rejects malformed or invalid tokens', () => {
    expect(parseShareToken('/s')).toBeNull();
    expect(parseShareToken('/s/')).toBeNull();
    expect(parseShareToken('/s/abc')).toBeNull();
    expect(parseShareToken('/s/abc12345/extra')).toBeNull();
    expect(parseShareToken('/s/abc$12345')).toBeNull();
    expect(parseShareToken('/s/%E0%A4%A')).toBeNull();
    expect(SHARE_TOKEN_PATTERN.test('abc12345')).toBe(true);
    expect(SHARE_TOKEN_PATTERN.test('short')).toBe(false);
  });
});

describe('buildShareUrl', () => {
  it('returns a relative path when window is unavailable', () => {
    expect(buildShareUrl('abc12345')).toBe('/s/abc12345');
  });

  it('builds an absolute URL from the current origin', () => {
    installWindow('https://app.example.com/app');
    expect(buildShareUrl('abc12345')).toBe('https://app.example.com/s/abc12345');
  });

  it('encodes the token', () => {
    expect(buildShareUrl('a/b')).toBe('/s/a%2Fb');
  });
});

describe('pending clone token storage', () => {
  it('writes, consumes and removes a valid token', () => {
    const fake = installWindow('https://app.example.com/s/abc12345');
    setPendingCloneToken('abc12345');
    expect(fake.sessionStorage.getItem(PENDING_CLONE_STORAGE_KEY)).toBe('abc12345');

    expect(consumePendingCloneToken()).toBe('abc12345');
    expect(fake.sessionStorage.getItem(PENDING_CLONE_STORAGE_KEY)).toBeNull();
    expect(consumePendingCloneToken()).toBeNull();
  });

  it('removes the stored value when set to null', () => {
    const fake = installWindow('https://app.example.com/');
    fake.sessionStorage.setItem(PENDING_CLONE_STORAGE_KEY, 'abc12345');
    setPendingCloneToken(null);
    expect(fake.sessionStorage.getItem(PENDING_CLONE_STORAGE_KEY)).toBeNull();
  });

  it('returns null and clears invalid tokens', () => {
    const fake = installWindow('https://app.example.com/');
    fake.sessionStorage.setItem(PENDING_CLONE_STORAGE_KEY, 'not valid!');
    expect(consumePendingCloneToken()).toBeNull();
    expect(fake.sessionStorage.getItem(PENDING_CLONE_STORAGE_KEY)).toBeNull();
  });

  it('is safe when window or sessionStorage is unavailable', () => {
    expect(consumePendingCloneToken()).toBeNull();
    expect(() => setPendingCloneToken('abc12345')).not.toThrow();

    const fake = installWindow('https://app.example.com/');
    Object.defineProperty(fake, 'sessionStorage', {
      get() {
        throw new Error('blocked');
      },
      configurable: true,
    });
    expect(() => setPendingCloneToken('abc12345')).not.toThrow();
    expect(() => setPendingCloneToken(null)).not.toThrow();
    expect(consumePendingCloneToken()).toBeNull();
  });
});

describe('readOneShotQueryParam', () => {
  it('returns null when window is unavailable', () => {
    expect(readOneShotQueryParam('auth')).toBeNull();
  });

  it('reads and removes only the requested param', () => {
    const fake = installWindow('https://app.example.com/?auth=login&foo=bar#section');
    const value = readOneShotQueryParam('auth');
    expect(value).toBe('login');
    expect(fake.history.replaceState).toHaveBeenCalledTimes(1);
    const [, , url] = fake.history.replaceState.mock.calls[0] ?? [];
    expect(url).toBe('/?foo=bar#section');
  });

  it('returns null and leaves history untouched when the param is absent', () => {
    const fake = installWindow('https://app.example.com/?foo=bar');
    expect(readOneShotQueryParam('auth')).toBeNull();
    expect(fake.history.replaceState).not.toHaveBeenCalled();
  });
});

import { afterEach, describe, expect, it } from 'vitest';
import { AUTH_TOKEN_STORAGE_KEY } from '../lib/api';
import { GUEST_STORAGE_KEY } from '../lib/guestStore';
import { LOCALE_STORAGE_KEY } from '../i18n';
import { TOUR_STORAGE_KEY } from '../lib/onboardingTour';
import { SIDEBAR_TOP_HEIGHT_STORAGE_KEY } from '../lib/sidebarResize';
import { clearStoredAuth } from './AuthContext';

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

describe('clearStoredAuth', () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  afterEach(() => {
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  });

  function installStorageWindow(storage: Storage): void {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { localStorage: storage },
    });
  }

  it('removes the access token and account-scoped app cache keys', () => {
    const storage = createMemoryStorage();
    installStorageWindow(storage);
    storage.setItem(AUTH_TOKEN_STORAGE_KEY, 'secret-token');
    storage.setItem('travel-route-planner.cachedTrips', '[]');
    storage.setItem('travel-route-planner.places.details.v1', '{}');
    storage.setItem('travel-route-planner.oauthReturn', 'auth-view');
    storage.setItem(SIDEBAR_TOP_HEIGHT_STORAGE_KEY, '240');

    clearStoredAuth();

    expect(storage.getItem(AUTH_TOKEN_STORAGE_KEY)).toBeNull();
    expect(storage.getItem('travel-route-planner.cachedTrips')).toBeNull();
    expect(storage.getItem('travel-route-planner.places.details.v1')).toBeNull();
    expect(storage.getItem('travel-route-planner.oauthReturn')).toBeNull();
    expect(storage.getItem(SIDEBAR_TOP_HEIGHT_STORAGE_KEY)).toBeNull();
  });

  it('preserves device-scoped keys and unrelated non-prefixed keys', () => {
    const storage = createMemoryStorage();
    installStorageWindow(storage);
    storage.setItem(AUTH_TOKEN_STORAGE_KEY, 'secret-token');
    storage.setItem(TOUR_STORAGE_KEY, 'done');
    storage.setItem(LOCALE_STORAGE_KEY, 'vi');
    storage.setItem(GUEST_STORAGE_KEY, '{"trips":[]}');
    storage.setItem('other.app.key', 'kept');

    clearStoredAuth();

    expect(storage.getItem(AUTH_TOKEN_STORAGE_KEY)).toBeNull();
    expect(storage.getItem(TOUR_STORAGE_KEY)).toBe('done');
    expect(storage.getItem(LOCALE_STORAGE_KEY)).toBe('vi');
    expect(storage.getItem(GUEST_STORAGE_KEY)).toBe('{"trips":[]}');
    expect(storage.getItem('other.app.key')).toBe('kept');
  });

  it('never throws when localStorage throws a SecurityError', () => {
    const securityError = new Error('denied');
    securityError.name = 'SecurityError';
    const throwingStorage: Storage = {
      get length(): number {
        throw securityError;
      },
      clear: () => {
        throw securityError;
      },
      getItem: () => {
        throw securityError;
      },
      key: () => {
        throw securityError;
      },
      removeItem: () => {
        throw securityError;
      },
      setItem: () => {
        throw securityError;
      },
    };
    installStorageWindow(throwingStorage);

    expect(() => clearStoredAuth()).not.toThrow();
  });
});

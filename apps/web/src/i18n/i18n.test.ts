import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MessageCode, messageRef } from '@travel-planner/shared';
import viLocale from './locales/vi.json';
import enLocale from './locales/en.json';
import {
  DEFAULT_LOCALE,
  LOCALE_STORAGE_KEY,
  getAppLocale,
  i18n,
  setAppLocale,
  translateMessage,
} from './index';

function collectKeys(record: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const [key, value] of Object.entries(record)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      keys.push(...collectKeys(value as Record<string, unknown>, path));
    } else {
      keys.push(path);
    }
  }
  return keys.sort();
}

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
}

describe('i18n', () => {
  const originalLocalStorage = globalThis.localStorage;
  const originalDocument = globalThis.document;

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: { documentElement: { lang: DEFAULT_LOCALE }, title: '' },
      configurable: true,
      writable: true,
    });
    setAppLocale(DEFAULT_LOCALE);
  });

  afterEach(() => {
    setAppLocale(DEFAULT_LOCALE);
    Object.defineProperty(globalThis, 'localStorage', {
      value: originalLocalStorage,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: originalDocument,
      configurable: true,
      writable: true,
    });
  });

  it('keeps identical key trees between vi.json and en.json', () => {
    const viKeys = collectKeys(viLocale);
    const enKeys = collectKeys(enLocale);
    expect(enKeys).toEqual(viKeys);
  });

  it('defines a non-empty translation for every MessageCode in both locales', () => {
    const viMessages = viLocale.messages as Record<string, string>;
    const enMessages = enLocale.messages as Record<string, string>;

    for (const code of Object.values(MessageCode)) {
      expect(viMessages[code], `vi.json missing messages.${code}`).toBeTruthy();
      expect(enMessages[code], `en.json missing messages.${code}`).toBeTruthy();
    }
  });

  it('switches locale, persists to localStorage, and syncs document.documentElement.lang', () => {
    expect(getAppLocale()).toBe('vi');

    setAppLocale('en');
    expect(getAppLocale()).toBe('en');
    expect(i18n.language).toBe('en');
    expect(globalThis.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en');
    expect(globalThis.document.documentElement.lang).toBe('en');
    expect(globalThis.document.title).toBe('Travel Route Planner');

    setAppLocale('vi');
    expect(getAppLocale()).toBe('vi');
    expect(globalThis.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('vi');
    expect(globalThis.document.documentElement.lang).toBe('vi');
    expect(globalThis.document.title).toBe('Xếp Chuyến Đi');
  });

  it('translates MessageCodes and interpolates MessageRef parameters across locales', () => {
    expect(translateMessage(MessageCode.AUTH_WRONG_CREDENTIALS)).toBe(
      viLocale.messages.AUTH_WRONG_CREDENTIALS,
    );

    const warning = messageRef(MessageCode.ROUTE_WAYPOINTS_LIMIT, { count: 12, max: 10 });
    expect(translateMessage(warning)).toContain('12');
    expect(translateMessage(warning)).toContain('10');

    setAppLocale('en');
    expect(translateMessage(MessageCode.AUTH_WRONG_CREDENTIALS)).toBe(
      enLocale.messages.AUTH_WRONG_CREDENTIALS,
    );
    expect(translateMessage(warning)).toBe(
      'This route has 12 stops (Google Maps supports up to 10); split the cluster if needed.',
    );
  });

  it('returns unknown strings verbatim without throwing', () => {
    expect(translateMessage('Raw third-party error')).toBe('Raw third-party error');
    expect(translateMessage('')).toBe('');
  });
});

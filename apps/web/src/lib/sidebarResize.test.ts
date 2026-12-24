import { afterEach, describe, expect, it } from 'vitest';
import {
  MIN_SIDEBAR_BOTTOM_PX,
  MIN_SIDEBAR_TOP_PX,
  SIDEBAR_TOP_HEIGHT_STORAGE_KEY,
  clampSidebarTopHeight,
  clampSidebarTopHeightWithContent,
  computeEffectiveMaxTopHeight,
  computeMaxSidebarTopHeight,
  readStoredSidebarTopHeight,
  writeStoredSidebarTopHeight,
} from './sidebarResize';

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

describe('computeMaxSidebarTopHeight', () => {
  it('subtracts bottom minimum from a normal viewport', () => {
    expect(computeMaxSidebarTopHeight(900)).toBe(900 - MIN_SIDEBAR_BOTTOM_PX);
  });

  it('floors fractional available heights', () => {
    expect(computeMaxSidebarTopHeight(500.8)).toBe(404);
  });

  it('never drops below the minimum top height on tiny viewports', () => {
    expect(computeMaxSidebarTopHeight(MIN_SIDEBAR_TOP_PX + MIN_SIDEBAR_BOTTOM_PX - 1)).toBe(
      MIN_SIDEBAR_TOP_PX,
    );
    expect(computeMaxSidebarTopHeight(10)).toBe(MIN_SIDEBAR_TOP_PX);
  });

  it('returns the minimum for zero, negative, NaN, and Infinity inputs', () => {
    expect(computeMaxSidebarTopHeight(0)).toBe(MIN_SIDEBAR_TOP_PX);
    expect(computeMaxSidebarTopHeight(-100)).toBe(MIN_SIDEBAR_TOP_PX);
    expect(computeMaxSidebarTopHeight(Number.NaN)).toBe(MIN_SIDEBAR_TOP_PX);
    expect(computeMaxSidebarTopHeight(Number.POSITIVE_INFINITY)).toBe(MIN_SIDEBAR_TOP_PX);
    expect(computeMaxSidebarTopHeight(Number.NEGATIVE_INFINITY)).toBe(MIN_SIDEBAR_TOP_PX);
  });
});

describe('clampSidebarTopHeight', () => {
  it('keeps values within bounds', () => {
    expect(clampSidebarTopHeight(250, 900)).toBe(250);
  });

  it('clamps below the minimum', () => {
    expect(clampSidebarTopHeight(20, 900)).toBe(MIN_SIDEBAR_TOP_PX);
  });

  it('clamps above the maximum', () => {
    expect(clampSidebarTopHeight(2000, 900)).toBe(900 - MIN_SIDEBAR_BOTTOM_PX);
  });

  it('rounds fractional values', () => {
    expect(clampSidebarTopHeight(250.4, 900)).toBe(250);
    expect(clampSidebarTopHeight(250.6, 900)).toBe(251);
  });

  it('returns the minimum for NaN or Infinity desired heights', () => {
    expect(clampSidebarTopHeight(Number.NaN, 900)).toBe(MIN_SIDEBAR_TOP_PX);
    expect(clampSidebarTopHeight(Number.POSITIVE_INFINITY, 900)).toBe(MIN_SIDEBAR_TOP_PX);
    expect(clampSidebarTopHeight(Number.NEGATIVE_INFINITY, 900)).toBe(MIN_SIDEBAR_TOP_PX);
  });

  it('handles a small viewport without collapsing the top section', () => {
    expect(clampSidebarTopHeight(300, 200)).toBe(200 - MIN_SIDEBAR_BOTTOM_PX);
    expect(clampSidebarTopHeight(300, MIN_SIDEBAR_TOP_PX + MIN_SIDEBAR_BOTTOM_PX)).toBe(
      MIN_SIDEBAR_TOP_PX,
    );
  });
});

describe('computeEffectiveMaxTopHeight', () => {
  it('caps at content height when content is smaller than the viewport max', () => {
    const viewportMax = computeMaxSidebarTopHeight(900);
    expect(viewportMax).toBe(804);
    expect(computeEffectiveMaxTopHeight(900, 320)).toBe(320);
  });

  it('caps at the viewport max when content exceeds the viewport max', () => {
    expect(computeEffectiveMaxTopHeight(900, 2000)).toBe(900 - MIN_SIDEBAR_BOTTOM_PX);
  });

  it('falls back to the viewport max when content is null, zero, or NaN', () => {
    const viewportMax = 900 - MIN_SIDEBAR_BOTTOM_PX;
    expect(computeEffectiveMaxTopHeight(900, null)).toBe(viewportMax);
    expect(computeEffectiveMaxTopHeight(900, 0)).toBe(viewportMax);
    expect(computeEffectiveMaxTopHeight(900, Number.NaN)).toBe(viewportMax);
    expect(computeEffectiveMaxTopHeight(900, Number.POSITIVE_INFINITY)).toBe(viewportMax);
  });

  it('never drops below one pixel', () => {
    expect(computeEffectiveMaxTopHeight(900, 0.2)).toBe(1);
  });
});

describe('clampSidebarTopHeightWithContent', () => {
  it('caps at the content height so no blank gap appears', () => {
    expect(clampSidebarTopHeightWithContent(500, 900, 320)).toBe(320);
    expect(clampSidebarTopHeightWithContent(250, 900, 320)).toBe(250);
  });

  it('caps at the viewport max when content is larger than the viewport', () => {
    expect(clampSidebarTopHeightWithContent(2000, 900, 3000)).toBe(900 - MIN_SIDEBAR_BOTTOM_PX);
  });

  it('handles content shorter than the minimum top height without blank space', () => {
    expect(clampSidebarTopHeightWithContent(500, 900, 20)).toBe(20);
    expect(clampSidebarTopHeightWithContent(10, 900, 20)).toBe(20);
    expect(clampSidebarTopHeightWithContent(500, 900, 1)).toBe(1);
  });

  it('keeps the minimum top height when content is taller than the minimum', () => {
    expect(clampSidebarTopHeightWithContent(10, 900, 320)).toBe(MIN_SIDEBAR_TOP_PX);
  });

  it('returns the effective minimum for NaN or Infinity desired heights', () => {
    expect(clampSidebarTopHeightWithContent(Number.NaN, 900, 320)).toBe(MIN_SIDEBAR_TOP_PX);
    expect(clampSidebarTopHeightWithContent(Number.POSITIVE_INFINITY, 900, 320)).toBe(
      MIN_SIDEBAR_TOP_PX,
    );
    expect(clampSidebarTopHeightWithContent(Number.NaN, 900, 20)).toBe(20);
  });

  it('rounds fractional desired values', () => {
    expect(clampSidebarTopHeightWithContent(250.4, 900, 320)).toBe(250);
    expect(clampSidebarTopHeightWithContent(250.6, 900, 320)).toBe(251);
  });
});

describe('stored sidebar top height', () => {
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

  it('writes and reads a rounded height', () => {
    const storage = createMemoryStorage();
    installStorageWindow(storage);

    writeStoredSidebarTopHeight(240.6);

    expect(storage.getItem(SIDEBAR_TOP_HEIGHT_STORAGE_KEY)).toBe('241');
    expect(readStoredSidebarTopHeight()).toBe(241);
  });

  it('returns null when missing or empty', () => {
    const storage = createMemoryStorage();
    installStorageWindow(storage);

    expect(readStoredSidebarTopHeight()).toBeNull();
    storage.setItem(SIDEBAR_TOP_HEIGHT_STORAGE_KEY, '');
    expect(readStoredSidebarTopHeight()).toBeNull();
  });

  it('ignores invalid stored values', () => {
    const storage = createMemoryStorage();
    installStorageWindow(storage);

    storage.setItem(SIDEBAR_TOP_HEIGHT_STORAGE_KEY, 'abc');
    expect(readStoredSidebarTopHeight()).toBeNull();
    storage.setItem(SIDEBAR_TOP_HEIGHT_STORAGE_KEY, '0');
    expect(readStoredSidebarTopHeight()).toBeNull();
    storage.setItem(SIDEBAR_TOP_HEIGHT_STORAGE_KEY, '-20');
    expect(readStoredSidebarTopHeight()).toBeNull();
    storage.setItem(SIDEBAR_TOP_HEIGHT_STORAGE_KEY, 'Infinity');
    expect(readStoredSidebarTopHeight()).toBeNull();
  });

  it('clears the stored value on null, non-finite, or non-positive writes', () => {
    const storage = createMemoryStorage();
    installStorageWindow(storage);
    storage.setItem(SIDEBAR_TOP_HEIGHT_STORAGE_KEY, '220');

    writeStoredSidebarTopHeight(null);
    expect(storage.getItem(SIDEBAR_TOP_HEIGHT_STORAGE_KEY)).toBeNull();

    storage.setItem(SIDEBAR_TOP_HEIGHT_STORAGE_KEY, '220');
    writeStoredSidebarTopHeight(Number.NaN);
    expect(storage.getItem(SIDEBAR_TOP_HEIGHT_STORAGE_KEY)).toBeNull();

    storage.setItem(SIDEBAR_TOP_HEIGHT_STORAGE_KEY, '220');
    writeStoredSidebarTopHeight(0);
    expect(storage.getItem(SIDEBAR_TOP_HEIGHT_STORAGE_KEY)).toBeNull();

    storage.setItem(SIDEBAR_TOP_HEIGHT_STORAGE_KEY, '220');
    writeStoredSidebarTopHeight(-10);
    expect(storage.getItem(SIDEBAR_TOP_HEIGHT_STORAGE_KEY)).toBeNull();
  });

  it('is safe when window is undefined', () => {
    Reflect.deleteProperty(globalThis, 'window');

    expect(readStoredSidebarTopHeight()).toBeNull();
    expect(() => writeStoredSidebarTopHeight(120)).not.toThrow();
  });

  it('is safe when storage throws', () => {
    const throwingStorage: Storage = {
      get length(): number {
        throw new Error('denied');
      },
      clear: () => {
        throw new Error('denied');
      },
      getItem: () => {
        throw new Error('denied');
      },
      key: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    installStorageWindow(throwingStorage);

    expect(readStoredSidebarTopHeight()).toBeNull();
    expect(() => writeStoredSidebarTopHeight(140)).not.toThrow();
    expect(() => writeStoredSidebarTopHeight(null)).not.toThrow();
  });
});

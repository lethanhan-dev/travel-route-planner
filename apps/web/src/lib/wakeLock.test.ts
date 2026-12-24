import { describe, expect, it, vi } from 'vitest';
import {
  createScreenWakeLock,
  type WakeLockDocumentLike,
  type WakeLockNavigatorLike,
  type WakeLockSentinelLike,
} from './wakeLock';

interface FakeSentinel extends WakeLockSentinelLike {
  released: boolean;
  release: ReturnType<typeof vi.fn<() => Promise<void>>>;
}

function makeSentinel(): FakeSentinel {
  const sentinel: FakeSentinel = {
    released: false,
    release: vi.fn(async () => {
      sentinel.released = true;
    }),
  };
  return sentinel;
}

function makeDocument(initialVisibility: DocumentVisibilityState | string = 'visible') {
  let visibilityState = initialVisibility;
  const listeners = new Set<() => void>();
  const addEventListener = vi.fn(
    (_type: 'visibilitychange', listener: () => void): void => {
      listeners.add(listener);
    },
  );
  const removeEventListener = vi.fn(
    (_type: 'visibilitychange', listener: () => void): void => {
      listeners.delete(listener);
    },
  );
  const documentLike: WakeLockDocumentLike = {
    get visibilityState() {
      return visibilityState;
    },
    addEventListener,
    removeEventListener,
  };
  return {
    documentLike,
    addEventListener,
    removeEventListener,
    listenerCount: () => listeners.size,
    setVisibility: (next: DocumentVisibilityState | string) => {
      visibilityState = next;
      for (const listener of listeners) {
        listener();
      }
    },
    emitVisibilityChange: () => {
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

function makeNavigator(request: (type: 'screen') => Promise<WakeLockSentinelLike>) {
  const navigatorLike: WakeLockNavigatorLike = {
    wakeLock: { request },
  };
  return { navigatorLike };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('createScreenWakeLock', () => {
  it('acquires and releases the screen wake lock cleanly', async () => {
    const sentinel = makeSentinel();
    const request = vi.fn(async (_type: 'screen') => sentinel);
    const { navigatorLike } = makeNavigator(request);
    const doc = makeDocument();
    const controller = createScreenWakeLock({
      navigatorLike,
      documentLike: doc.documentLike,
    });

    await controller.acquire();

    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('screen');
    expect(controller.isActive()).toBe(true);
    expect(doc.listenerCount()).toBe(1);

    await controller.release();

    expect(sentinel.release).toHaveBeenCalledTimes(1);
    expect(controller.isActive()).toBe(false);
    expect(doc.listenerCount()).toBe(0);
    expect(doc.removeEventListener).toHaveBeenCalledTimes(1);
  });

  it('does not re-request while a live sentinel is held', async () => {
    const sentinel = makeSentinel();
    const request = vi.fn(async (_type: 'screen') => sentinel);
    const { navigatorLike } = makeNavigator(request);
    const controller = createScreenWakeLock({ navigatorLike, documentLike: null });

    await controller.acquire();
    await controller.acquire();

    expect(request).toHaveBeenCalledTimes(1);
    expect(controller.isActive()).toBe(true);
  });

  it('re-acquires on visibilitychange to visible while desired', async () => {
    const first = makeSentinel();
    const second = makeSentinel();
    const request = vi
      .fn<(type: 'screen') => Promise<WakeLockSentinelLike>>()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);
    const { navigatorLike } = makeNavigator(request);
    const doc = makeDocument();
    const controller = createScreenWakeLock({
      navigatorLike,
      documentLike: doc.documentLike,
    });

    await controller.acquire();
    expect(controller.isActive()).toBe(true);

    // Simulate the browser auto-releasing the lock while the page is hidden.
    first.released = true;
    doc.setVisibility('hidden');
    expect(request).toHaveBeenCalledTimes(1);
    expect(controller.isActive()).toBe(false);

    doc.setVisibility('visible');
    await flushMicrotasks();

    expect(request).toHaveBeenCalledTimes(2);
    expect(controller.isActive()).toBe(true);

    await controller.release();
    expect(second.release).toHaveBeenCalledTimes(1);
  });

  it('does not re-acquire after release when visibility becomes visible', async () => {
    const sentinel = makeSentinel();
    const request = vi.fn(async (_type: 'screen') => sentinel);
    const { navigatorLike } = makeNavigator(request);
    const doc = makeDocument();
    const controller = createScreenWakeLock({
      navigatorLike,
      documentLike: doc.documentLike,
    });

    await controller.acquire();
    await controller.release();
    expect(doc.listenerCount()).toBe(0);

    sentinel.released = true;
    doc.setVisibility('hidden');
    doc.setVisibility('visible');
    await flushMicrotasks();

    expect(request).toHaveBeenCalledTimes(1);
    expect(controller.isActive()).toBe(false);
  });

  it('silently no-ops when navigator.wakeLock is missing', async () => {
    const doc = makeDocument();
    const controller = createScreenWakeLock({
      navigatorLike: {},
      documentLike: doc.documentLike,
    });

    await expect(controller.acquire()).resolves.toBeUndefined();
    expect(controller.isActive()).toBe(false);
    await expect(controller.release()).resolves.toBeUndefined();
    expect(controller.isActive()).toBe(false);
  });

  it('silently no-ops when navigator or document are null', async () => {
    const controller = createScreenWakeLock({
      navigatorLike: null,
      documentLike: null,
    });

    await expect(controller.acquire()).resolves.toBeUndefined();
    expect(controller.isActive()).toBe(false);
    await expect(controller.release()).resolves.toBeUndefined();
    expect(controller.isActive()).toBe(false);
  });

  it('silently handles a rejected wake lock request and can release', async () => {
    const request = vi.fn(async (_type: 'screen') => {
      throw new Error('denied by policy');
    });
    const { navigatorLike } = makeNavigator(request);
    const doc = makeDocument();
    const controller = createScreenWakeLock({
      navigatorLike,
      documentLike: doc.documentLike,
    });

    await expect(controller.acquire()).resolves.toBeUndefined();
    expect(request).toHaveBeenCalledTimes(1);
    expect(controller.isActive()).toBe(false);

    doc.setVisibility('visible');
    await flushMicrotasks();
    expect(request).toHaveBeenCalledTimes(2);
    expect(controller.isActive()).toBe(false);

    await expect(controller.release()).resolves.toBeUndefined();
    expect(doc.listenerCount()).toBe(0);
  });
});

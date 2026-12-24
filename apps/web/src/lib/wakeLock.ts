export interface WakeLockSentinelLike {
  readonly released: boolean;
  release: () => Promise<void>;
}

export interface WakeLockNavigatorLike {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
}

export interface WakeLockDocumentLike {
  readonly visibilityState: DocumentVisibilityState | string;
  addEventListener: (type: 'visibilitychange', listener: () => void) => void;
  removeEventListener: (type: 'visibilitychange', listener: () => void) => void;
}

export interface ScreenWakeLockController {
  acquire: () => Promise<void>;
  release: () => Promise<void>;
  isActive: () => boolean;
}

export interface ScreenWakeLockDeps {
  navigatorLike?: WakeLockNavigatorLike | null;
  documentLike?: WakeLockDocumentLike | null;
}

/** Creates a Screen Wake Lock controller resilient to unsupported browsers and policy rejections. */
export function createScreenWakeLock(
  deps: ScreenWakeLockDeps = {},
): ScreenWakeLockController {
  const nav =
    deps.navigatorLike !== undefined
      ? deps.navigatorLike
      : typeof navigator !== 'undefined'
        ? (navigator as unknown as WakeLockNavigatorLike)
        : null;
  const doc =
    deps.documentLike !== undefined
      ? deps.documentLike
      : typeof document !== 'undefined'
        ? (document as unknown as WakeLockDocumentLike)
        : null;

  let desired = false;
  let sentinel: WakeLockSentinelLike | null = null;
  let listening = false;

  const requestLock = async (): Promise<void> => {
    if (!desired || !nav?.wakeLock?.request) {
      return;
    }
    if (sentinel && !sentinel.released) {
      return;
    }
    try {
      sentinel = await nav.wakeLock.request('screen');
    } catch {
      // Unsupported or denied by battery/OS policy (notably iOS); ignore silently.
    }
  };

  const onVisibilityChange = (): void => {
    if (desired && doc?.visibilityState === 'visible') {
      void requestLock();
    }
  };

  const acquire = async (): Promise<void> => {
    desired = true;
    if (!listening && doc) {
      doc.addEventListener('visibilitychange', onVisibilityChange);
      listening = true;
    }
    await requestLock();
  };

  const release = async (): Promise<void> => {
    desired = false;
    if (listening && doc) {
      doc.removeEventListener('visibilitychange', onVisibilityChange);
      listening = false;
    }
    if (sentinel && !sentinel.released) {
      try {
        await sentinel.release();
      } catch {
        // Ignore release failures; the lock is already being discarded.
      }
    }
    sentinel = null;
  };

  const isActive = (): boolean => Boolean(sentinel && !sentinel.released);

  return { acquire, release, isActive };
}

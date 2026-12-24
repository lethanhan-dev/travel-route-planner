export const SIDEBAR_TOP_HEIGHT_STORAGE_KEY = 'travel-route-planner.sidebarTopHeight';
export const MIN_SIDEBAR_TOP_PX = 48;
export const MIN_SIDEBAR_BOTTOM_PX = 96;
export const SIDEBAR_RESIZE_STEP_PX = 24;

export function computeMaxSidebarTopHeight(availablePx: number): number {
  if (!Number.isFinite(availablePx) || availablePx <= 0) {
    return MIN_SIDEBAR_TOP_PX;
  }
  return Math.max(MIN_SIDEBAR_TOP_PX, Math.floor(availablePx - MIN_SIDEBAR_BOTTOM_PX));
}

export function clampSidebarTopHeight(desiredPx: number, availablePx: number): number {
  const max = computeMaxSidebarTopHeight(availablePx);
  if (!Number.isFinite(desiredPx)) {
    return MIN_SIDEBAR_TOP_PX;
  }
  return Math.min(Math.max(Math.round(desiredPx), MIN_SIDEBAR_TOP_PX), max);
}

export function computeEffectiveMaxTopHeight(
  availablePx: number,
  contentPx: number | null,
): number {
  const viewportMax = computeMaxSidebarTopHeight(availablePx);
  if (contentPx === null || !Number.isFinite(contentPx) || contentPx <= 0) {
    return viewportMax;
  }
  return Math.max(1, Math.min(viewportMax, Math.ceil(contentPx)));
}

export function clampSidebarTopHeightWithContent(
  desiredPx: number,
  availablePx: number,
  contentPx: number | null,
): number {
  const effectiveMax = computeEffectiveMaxTopHeight(availablePx, contentPx);
  const effectiveMin = Math.min(MIN_SIDEBAR_TOP_PX, effectiveMax);
  if (!Number.isFinite(desiredPx)) {
    return effectiveMin;
  }
  return Math.min(Math.max(Math.round(desiredPx), effectiveMin), effectiveMax);
}

export function readStoredSidebarTopHeight(): number | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(SIDEBAR_TOP_HEIGHT_STORAGE_KEY);
    if (raw === null || raw.trim() === '') {
      return null;
    }
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) {
      return null;
    }
    return Math.round(value);
  } catch {
    return null;
  }
}

export function writeStoredSidebarTopHeight(height: number | null): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    if (height === null || !Number.isFinite(height) || height <= 0) {
      window.localStorage.removeItem(SIDEBAR_TOP_HEIGHT_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(SIDEBAR_TOP_HEIGHT_STORAGE_KEY, String(Math.round(height)));
  } catch {
    // localStorage may be unavailable in strict private mode
  }
}

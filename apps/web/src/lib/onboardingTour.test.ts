import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  TOUR_STEPS,
  TOUR_STORAGE_KEY,
  computeTooltipPlacement,
  hasCompletedTour,
  markTourCompleted,
  resetTourCompleted,
  type RectLike,
  type SizeLike,
} from './onboardingTour';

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

function createThrowingStorage(): Storage {
  const throwSecurityError = (): never => {
    const error = new Error('Blocked by browser policy');
    error.name = 'SecurityError';
    throw error;
  };
  return {
    get length() {
      return 0;
    },
    clear: throwSecurityError,
    getItem: throwSecurityError,
    key: throwSecurityError,
    removeItem: throwSecurityError,
    setItem: throwSecurityError,
  };
}

const DESKTOP_VIEWPORT: SizeLike = { width: 1440, height: 900 };
const MOBILE_VIEWPORT: SizeLike = { width: 390, height: 844 };
const TOOLTIP_SIZE: SizeLike = { width: 320, height: 180 };

describe('TOUR_STEPS', () => {
  it('lists the 7 anchor-accurate steps in order', () => {
    expect(TOUR_STEPS).toHaveLength(7);
    expect(TOUR_STEPS.map((step) => step.id)).toEqual([
      'trip-selector',
      'starting-point',
      'omnibox',
      'day-itinerary',
      'explore',
      'map-controls',
      'share-trip',
    ]);
  });

  it('highlights the day itinerary switcher with cluster fallback selectors', () => {
    const dayStep = TOUR_STEPS.find((step) => step.id === 'day-itinerary');
    expect(dayStep).toBeDefined();
    expect(dayStep?.selectors).toEqual([
      '[data-tour="day-itinerary"]',
      '[data-tour="cluster-list"]',
      '[data-tour="clustering"]',
    ]);
    expect(dayStep?.mobileTab).toBe('list');
  });

  it('keeps explore, map-controls, and share-trip as separate map-tab steps', () => {
    const exploreStep = TOUR_STEPS.find((step) => step.id === 'explore');
    const mapControlsStep = TOUR_STEPS.find((step) => step.id === 'map-controls');
    const shareStep = TOUR_STEPS.find((step) => step.id === 'share-trip');
    expect(exploreStep?.selectors).toEqual(['[data-tour="explore"]']);
    expect(exploreStep?.mobileTab).toBe('map');
    expect(mapControlsStep?.selectors).toEqual(['[data-tour="map-controls"]']);
    expect(mapControlsStep?.mobileTab).toBe('map');
    expect(shareStep?.selectors).toEqual(['[data-tour="share-trip"]']);
    expect(shareStep?.mobileTab).toBe('map');
  });
});

describe('onboarding tour storage helpers', () => {
  const originalLocalStorage = globalThis.localStorage;

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: originalLocalStorage,
      configurable: true,
      writable: true,
    });
  });

  it('persists completion under TOUR_STORAGE_KEY and resets cleanly', () => {
    expect(TOUR_STORAGE_KEY).toBe('travel-route-planner.onboardingTour.v1');
    expect(hasCompletedTour()).toBe(false);

    markTourCompleted();
    expect(globalThis.localStorage.getItem(TOUR_STORAGE_KEY)).toBe('done');
    expect(hasCompletedTour()).toBe(true);

    resetTourCompleted();
    expect(globalThis.localStorage.getItem(TOUR_STORAGE_KEY)).toBeNull();
    expect(hasCompletedTour()).toBe(false);
  });

  it('never throws when localStorage methods throw SecurityError', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createThrowingStorage(),
      configurable: true,
      writable: true,
    });

    expect(() => markTourCompleted()).not.toThrow();
    expect(hasCompletedTour()).toBe(false);
    expect(() => resetTourCompleted()).not.toThrow();
  });
});

describe('computeTooltipPlacement on desktop', () => {
  it('prefers right placement for a sidebar target when there is room', () => {
    const target: RectLike = { top: 200, left: 20, width: 340, height: 80 };
    const placement = computeTooltipPlacement(
      target,
      TOOLTIP_SIZE,
      DESKTOP_VIEWPORT,
      'right',
    );

    expect(placement.placement).toBe('right');
    expect(placement.left).toBe(20 + 340 + 14);
    expect(placement.top).toBe(200 + (80 - 180) / 2);
  });

  it('flips to left when a target near the right edge leaves no room on the right', () => {
    const target: RectLike = { top: 300, left: 1300, width: 110, height: 34 };
    const placement = computeTooltipPlacement(
      target,
      TOOLTIP_SIZE,
      DESKTOP_VIEWPORT,
      'right',
    );

    expect(placement.placement).toBe('left');
    expect(placement.left).toBe(1300 - 320 - 14);
    expect(placement.left).toBeGreaterThanOrEqual(12);
    expect(placement.left + TOOLTIP_SIZE.width).toBeLessThanOrEqual(
      DESKTOP_VIEWPORT.width - 12,
    );
  });

  it('flips to top when a target near the bottom edge leaves no room below', () => {
    const target: RectLike = { top: 840, left: 500, width: 200, height: 44 };
    const placement = computeTooltipPlacement(
      target,
      TOOLTIP_SIZE,
      DESKTOP_VIEWPORT,
      'right',
    );

    expect(placement.placement).toBe('top');
    expect(placement.top).toBe(840 - 180 - 14);
  });

  it('flips to bottom when a target near the top edge leaves no room above or right', () => {
    const target: RectLike = { top: 12, left: 1300, width: 110, height: 34 };
    const placement = computeTooltipPlacement(
      target,
      TOOLTIP_SIZE,
      DESKTOP_VIEWPORT,
      'right',
    );

    expect(placement.placement).toBe('bottom');
    expect(placement.top).toBe(12 + 34 + 14);
    expect(placement.left).toBeGreaterThanOrEqual(12);
    expect(placement.left + TOOLTIP_SIZE.width).toBeLessThanOrEqual(
      DESKTOP_VIEWPORT.width - 12,
    );
  });

  it('falls back to bottom and clamps strictly inside viewport padding when nothing fits', () => {
    const viewport: SizeLike = { width: 1000, height: 600 };
    const tooltip: SizeLike = { width: 320, height: 200 };
    const target: RectLike = { top: 520, left: 900, width: 80, height: 60 };

    const placement = computeTooltipPlacement(target, tooltip, viewport, 'right');

    expect(placement.placement).toBe('bottom');
    expect(placement.left).toBeGreaterThanOrEqual(12);
    expect(placement.left).toBeLessThanOrEqual(viewport.width - tooltip.width - 12);
    expect(placement.left + tooltip.width).toBeLessThanOrEqual(viewport.width - 12);
    expect(placement.top).toBeGreaterThanOrEqual(12);
    expect(placement.top).toBeLessThanOrEqual(viewport.height - tooltip.height - 12);
    expect(placement.top + tooltip.height).toBeLessThanOrEqual(viewport.height - 12);
  });
});

describe('computeTooltipPlacement on mobile', () => {
  it('places the tooltip below a target near the top and clamps horizontally', () => {
    const target: RectLike = { top: 52, left: 12, width: 300, height: 40 };
    const placement = computeTooltipPlacement(
      target,
      TOOLTIP_SIZE,
      MOBILE_VIEWPORT,
      'right',
    );

    expect(placement.placement).toBe('bottom');
    expect(placement.top).toBe(52 + 40 + 14);
    expect(placement.left).toBeGreaterThanOrEqual(12);
    expect(placement.left).toBeLessThanOrEqual(MOBILE_VIEWPORT.width - TOOLTIP_SIZE.width - 12);
  });

  it('flips above a target near the bottom', () => {
    const target: RectLike = { top: 760, left: 12, width: 300, height: 50 };
    const placement = computeTooltipPlacement(
      target,
      TOOLTIP_SIZE,
      MOBILE_VIEWPORT,
      'right',
    );

    expect(placement.placement).toBe('top');
    expect(placement.top).toBe(760 - 180 - 14);
    expect(placement.top).toBeGreaterThanOrEqual(12);
    expect(placement.left).toBeGreaterThanOrEqual(12);
    expect(placement.left).toBeLessThanOrEqual(MOBILE_VIEWPORT.width - TOOLTIP_SIZE.width - 12);
  });

  it('docks cleanly inside the viewport when neither above nor below fits', () => {
    const target: RectLike = { top: 50, left: 0, width: 390, height: 700 };
    const placement = computeTooltipPlacement(
      target,
      TOOLTIP_SIZE,
      MOBILE_VIEWPORT,
      'right',
    );

    expect(['top', 'bottom']).toContain(placement.placement);
    expect(placement.top).toBeGreaterThanOrEqual(12);
    expect(placement.top).toBeLessThanOrEqual(
      MOBILE_VIEWPORT.height - TOOLTIP_SIZE.height - 12,
    );
    expect(placement.top + TOOLTIP_SIZE.height).toBeLessThanOrEqual(
      MOBILE_VIEWPORT.height - 12,
    );
    expect(placement.left).toBeGreaterThanOrEqual(12);
    expect(placement.left).toBeLessThanOrEqual(MOBILE_VIEWPORT.width - TOOLTIP_SIZE.width - 12);
    expect(placement.left + TOOLTIP_SIZE.width).toBeLessThanOrEqual(MOBILE_VIEWPORT.width - 12);
  });
});

export const TOUR_STORAGE_KEY = 'travel-route-planner.onboardingTour.v1';

export type TourStepId =
  | 'trip-selector'
  | 'starting-point'
  | 'omnibox'
  | 'day-itinerary'
  | 'explore'
  | 'map-controls'
  | 'share-trip';

export interface TourStep {
  id: TourStepId;
  titleKey: string;
  descriptionKey: string;
  selectors: readonly string[];
  mobileTab?: 'map' | 'list';
  preferredPlacement: 'right' | 'bottom' | 'top' | 'left';
}

export interface RectLike {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface SizeLike {
  width: number;
  height: number;
}

export type TooltipPlacement = 'right' | 'bottom' | 'top' | 'left';

export interface ComputedTooltipPosition {
  top: number;
  left: number;
  placement: TooltipPlacement;
}

export function hasCompletedTour(): boolean {
  try {
    if (typeof globalThis.localStorage === 'undefined') {
      return false;
    }
    return globalThis.localStorage.getItem(TOUR_STORAGE_KEY) === 'done';
  } catch {
    return false;
  }
}

export function markTourCompleted(): void {
  try {
    if (typeof globalThis.localStorage === 'undefined') {
      return;
    }
    globalThis.localStorage.setItem(TOUR_STORAGE_KEY, 'done');
  } catch {
    /* Storage can be unavailable in private mode / SecurityError. */
  }
}

export function resetTourCompleted(): void {
  try {
    if (typeof globalThis.localStorage === 'undefined') {
      return;
    }
    globalThis.localStorage.removeItem(TOUR_STORAGE_KEY);
  } catch {
    /* Storage can be unavailable in private mode / SecurityError. */
  }
}

export const TOUR_STEPS: readonly TourStep[] = [
  {
    id: 'trip-selector',
    titleKey: 'tour.steps.tripSelector.title',
    descriptionKey: 'tour.steps.tripSelector.description',
    selectors: ['[data-tour="trip-selector"]'],
    preferredPlacement: 'right',
  },
  {
    id: 'starting-point',
    titleKey: 'tour.steps.startingPoint.title',
    descriptionKey: 'tour.steps.startingPoint.description',
    selectors: ['[data-tour="starting-point"]'],
    mobileTab: 'list',
    preferredPlacement: 'right',
  },
  {
    id: 'omnibox',
    titleKey: 'tour.steps.omnibox.title',
    descriptionKey: 'tour.steps.omnibox.description',
    selectors: ['[data-tour="omnibox"]'],
    mobileTab: 'list',
    preferredPlacement: 'right',
  },
  {
    id: 'day-itinerary',
    titleKey: 'tour.steps.dayItinerary.title',
    descriptionKey: 'tour.steps.dayItinerary.description',
    selectors: ['[data-tour="day-itinerary"]', '[data-tour="cluster-list"]', '[data-tour="clustering"]'],
    mobileTab: 'list',
    preferredPlacement: 'right',
  },
  {
    id: 'explore',
    titleKey: 'tour.steps.explore.title',
    descriptionKey: 'tour.steps.explore.description',
    selectors: ['[data-tour="explore"]'],
    mobileTab: 'map',
    preferredPlacement: 'bottom',
  },
  {
    id: 'map-controls',
    titleKey: 'tour.steps.mapControls.title',
    descriptionKey: 'tour.steps.mapControls.description',
    selectors: ['[data-tour="map-controls"]'],
    mobileTab: 'map',
    preferredPlacement: 'left',
  },
  {
    id: 'share-trip',
    titleKey: 'tour.steps.shareTrip.title',
    descriptionKey: 'tour.steps.shareTrip.description',
    selectors: ['[data-tour="share-trip"]'],
    mobileTab: 'map',
    preferredPlacement: 'bottom',
  },
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function horizontalBounds(viewport: SizeLike, tooltip: SizeLike, padding: number): {
  min: number;
  max: number;
} {
  return {
    min: padding,
    max: Math.max(padding, viewport.width - tooltip.width - padding),
  };
}

function verticalBounds(viewport: SizeLike, tooltip: SizeLike, padding: number): {
  min: number;
  max: number;
} {
  return {
    min: padding,
    max: Math.max(padding, viewport.height - tooltip.height - padding),
  };
}

function rawPositionFor(
  placement: TooltipPlacement,
  target: RectLike,
  tooltip: SizeLike,
  gap: number,
): { top: number; left: number } {
  switch (placement) {
    case 'right':
      return {
        left: target.left + target.width + gap,
        top: target.top + (target.height - tooltip.height) / 2,
      };
    case 'left':
      return {
        left: target.left - tooltip.width - gap,
        top: target.top + (target.height - tooltip.height) / 2,
      };
    case 'top':
      return {
        left: target.left + (target.width - tooltip.width) / 2,
        top: target.top - tooltip.height - gap,
      };
    case 'bottom':
    default:
      return {
        left: target.left + (target.width - tooltip.width) / 2,
        top: target.top + target.height + gap,
      };
  }
}

export function computeTooltipPlacement(
  target: RectLike,
  tooltip: SizeLike,
  viewport: SizeLike,
  preferred: TooltipPlacement = 'right',
  gap = 14,
  padding = 12,
): ComputedTooltipPosition {
  const horizontal = horizontalBounds(viewport, tooltip, padding);
  const vertical = verticalBounds(viewport, tooltip, padding);

  if (viewport.width < 768) {
    const belowSpace = viewport.height - (target.top + target.height);
    const aboveSpace = target.top;
    const centeredLeft = clamp(
      target.left + (target.width - tooltip.width) / 2,
      horizontal.min,
      horizontal.max,
    );

    if (belowSpace >= tooltip.height + gap + padding) {
      return {
        top: clamp(target.top + target.height + gap, vertical.min, vertical.max),
        left: centeredLeft,
        placement: 'bottom',
      };
    }

    if (aboveSpace >= tooltip.height + gap + padding) {
      return {
        top: clamp(target.top - tooltip.height - gap, vertical.min, vertical.max),
        left: centeredLeft,
        placement: 'top',
      };
    }

    if (belowSpace >= aboveSpace) {
      return {
        top: clamp(viewport.height - tooltip.height - padding, vertical.min, vertical.max),
        left: centeredLeft,
        placement: 'bottom',
      };
    }

    return {
      top: clamp(padding, vertical.min, vertical.max),
      left: centeredLeft,
      placement: 'top',
    };
  }

  const candidateOrder: TooltipPlacement[] = [];
  for (const candidate of [preferred, 'right', 'bottom', 'top', 'left'] as const) {
    if (!candidateOrder.includes(candidate)) {
      candidateOrder.push(candidate);
    }
  }

  for (const candidate of candidateOrder) {
    const position = rawPositionFor(candidate, target, tooltip, gap);
    const fitsHorizontally =
      position.left >= padding &&
      position.left + tooltip.width <= viewport.width - padding;
    const fitsVertically =
      position.top >= padding &&
      position.top + tooltip.height <= viewport.height - padding;
    if (fitsHorizontally && fitsVertically) {
      return {
        top: clamp(position.top, vertical.min, vertical.max),
        left: clamp(position.left, horizontal.min, horizontal.max),
        placement: candidate,
      };
    }
  }

  const fallback = rawPositionFor('bottom', target, tooltip, gap);
  return {
    top: clamp(fallback.top, vertical.min, vertical.max),
    left: clamp(fallback.left, horizontal.min, horizontal.max),
    placement: 'bottom',
  };
}

export function findVisibleTourElement(selectors: readonly string[]): HTMLElement | null {
  if (typeof document === 'undefined') {
    return null;
  }
  for (const selector of selectors) {
    const candidates = document.querySelectorAll<HTMLElement>(selector);
    for (const element of candidates) {
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        continue;
      }
      const style = window.getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden') {
        continue;
      }
      return element;
    }
  }
  return null;
}

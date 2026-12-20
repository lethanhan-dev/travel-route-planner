import { evaluateOpeningHours, type Spot } from '@travel-planner/shared';
import { ALL_CATEGORY_FILTER_ID, countByCategory, matchesCategoryFilter } from './categories';
import type { SpotVisitedFilter } from './spotList';

export interface SpotFilterState {
  category: string;
  visited: SpotVisitedFilter;
  openNowOnly: boolean;
}

export const DEFAULT_SPOT_FILTERS: SpotFilterState = {
  category: ALL_CATEGORY_FILTER_ID,
  visited: 'all',
  openNowOnly: false,
};

export function hasActiveSpotFilters(filters: SpotFilterState): boolean {
  return (
    filters.category !== ALL_CATEGORY_FILTER_ID ||
    filters.visited !== 'all' ||
    filters.openNowOnly
  );
}

export function isSpotOpenAt(spot: Pick<Spot, 'openingHours'>, now?: Date): boolean {
  const evaluation = evaluateOpeningHours(spot.openingHours, now);
  return (
    evaluation.status === 'open' ||
    evaluation.status === 'closing_soon' ||
    evaluation.status === 'always_open'
  );
}

export function filterTripSpots<T extends Pick<Spot, 'category' | 'visited' | 'openingHours'>>(
  spots: readonly T[],
  filters: SpotFilterState,
  now?: Date,
): T[] {
  return spots.filter((spot) => {
    if (!matchesCategoryFilter(spot, filters.category)) {
      return false;
    }
    if (filters.visited === 'pending' && spot.visited === true) {
      return false;
    }
    if (filters.visited === 'visited' && spot.visited !== true) {
      return false;
    }
    if (filters.openNowOnly && !isSpotOpenAt(spot, now)) {
      return false;
    }
    return true;
  });
}

export interface SpotFilterCounts {
  byCategory: Record<string, number>;
  pending: number;
  visited: number;
  openNow: number;
}

export function countSpotFilterOptions(
  spots: readonly Pick<Spot, 'category' | 'visited' | 'openingHours'>[],
  now?: Date,
): SpotFilterCounts {
  const visited = spots.filter((spot) => spot.visited === true).length;
  return {
    byCategory: countByCategory(spots),
    pending: spots.length - visited,
    visited,
    openNow: spots.filter((spot) => isSpotOpenAt(spot, now)).length,
  };
}

import type { Spot } from '@travel-planner/shared';

export type SpotVisitedFilter = 'all' | 'pending' | 'visited';

export interface MasterSpotFilter {
  query: string;
  status: SpotVisitedFilter;
}

/**
 * Normalizes Vietnamese text for accent-insensitive matching:
 * lowercase, NFD-decompose, strip combining diacritics, replace `đ` with `d`,
 * collapse runs of whitespace and trim.
 */
export function normalizeVietnameseText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Filters a spot list by visited status and an accent-insensitive query that
 * matches the spot name or its notes. Order is preserved.
 */
export function filterMasterSpots(spots: readonly Spot[], filter: MasterSpotFilter): Spot[] {
  const query = normalizeVietnameseText(filter.query);
  return spots.filter((spot) => {
    if (filter.status === 'pending' && spot.visited) {
      return false;
    }
    if (filter.status === 'visited' && !spot.visited) {
      return false;
    }
    if (query.length === 0) {
      return true;
    }
    return (
      normalizeVietnameseText(spot.name).includes(query) ||
      normalizeVietnameseText(spot.notes ?? '').includes(query)
    );
  });
}

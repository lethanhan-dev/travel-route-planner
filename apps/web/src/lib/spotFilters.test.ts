import { describe, expect, it } from 'vitest';
import { SpotCategory } from '@travel-planner/shared';
import {
  DEFAULT_SPOT_FILTERS,
  countSpotFilterOptions,
  filterTripSpots,
  hasActiveSpotFilters,
  isSpotOpenAt,
  type SpotFilterState,
} from './spotFilters';

function makeSpot(overrides: Partial<{
  id: string;
  category: string;
  visited: boolean;
  openingHours: string | null;
}> = {}) {
  return {
    id: overrides.id ?? 's1',
    category: overrides.category ?? SpotCategory.FOOD,
    visited: overrides.visited,
    openingHours: overrides.openingHours,
  };
}

describe('hasActiveSpotFilters', () => {
  it('returns false for default filters', () => {
    expect(hasActiveSpotFilters(DEFAULT_SPOT_FILTERS)).toBe(false);
  });

  it('returns true when category is active', () => {
    const filters: SpotFilterState = { ...DEFAULT_SPOT_FILTERS, category: 'food' };
    expect(hasActiveSpotFilters(filters)).toBe(true);
  });

  it('returns true when visited is pending', () => {
    const filters: SpotFilterState = { ...DEFAULT_SPOT_FILTERS, visited: 'pending' };
    expect(hasActiveSpotFilters(filters)).toBe(true);
  });

  it('returns true when visited is visited', () => {
    const filters: SpotFilterState = { ...DEFAULT_SPOT_FILTERS, visited: 'visited' };
    expect(hasActiveSpotFilters(filters)).toBe(true);
  });

  it('returns true when openNowOnly is active', () => {
    const filters: SpotFilterState = { ...DEFAULT_SPOT_FILTERS, openNowOnly: true };
    expect(hasActiveSpotFilters(filters)).toBe(true);
  });

  it('returns true for combined flags', () => {
    const filters: SpotFilterState = { category: 'cafe', visited: 'pending', openNowOnly: true };
    expect(hasActiveSpotFilters(filters)).toBe(true);
  });
});

describe('isSpotOpenAt', () => {
  it('returns true when status is open', () => {
    const now = new Date(2026, 4, 20, 10, 0, 0); // Wed 10:00 local
    expect(isSpotOpenAt({ openingHours: '07:00 - 22:00' }, now)).toBe(true);
  });

  it('returns true when status is closing_soon', () => {
    const now = new Date(2026, 4, 20, 10, 0, 0); // 30 min left before 10:30
    expect(isSpotOpenAt({ openingHours: '07:00 - 10:30' }, now)).toBe(true);
  });

  it('returns true when status is always_open (24/7)', () => {
    const now = new Date(2026, 4, 20, 3, 0, 0);
    expect(isSpotOpenAt({ openingHours: '24/7' }, now)).toBe(true);
  });

  it('returns false when status is closed', () => {
    const now = new Date(2026, 4, 20, 23, 0, 0);
    expect(isSpotOpenAt({ openingHours: '07:00 - 22:00' }, now)).toBe(false);
  });

  it('returns false for null openingHours', () => {
    expect(isSpotOpenAt({ openingHours: null }, new Date(2026, 4, 20, 10, 0, 0))).toBe(false);
  });

  it('returns false for undefined openingHours', () => {
    expect(isSpotOpenAt({ openingHours: undefined }, new Date(2026, 4, 20, 10, 0, 0))).toBe(false);
  });

  it('returns false for empty openingHours', () => {
    expect(isSpotOpenAt({ openingHours: '   ' }, new Date(2026, 4, 20, 10, 0, 0))).toBe(false);
  });

  it('returns false for unparseable openingHours (unknown status)', () => {
    expect(isSpotOpenAt({ openingHours: 'Call for hours' }, new Date(2026, 4, 20, 10, 0, 0))).toBe(false);
  });
});

describe('filterTripSpots', () => {
  const now = new Date(2026, 4, 20, 10, 0, 0); // Wed 10:00 local

  const spots = [
    makeSpot({ id: 'food-open', category: SpotCategory.FOOD, visited: false, openingHours: '07:00 - 22:00' }),
    makeSpot({ id: 'cafe-visited', category: SpotCategory.CAFE, visited: true, openingHours: '07:00 - 22:00' }),
    makeSpot({ id: 'food-closed', category: SpotCategory.FOOD, visited: false, openingHours: '11:00 - 22:00' }),
    makeSpot({ id: 'nature-pending', category: SpotCategory.NATURE, visited: undefined, openingHours: null }),
  ];

  it('returns a copy when no filters are active', () => {
    const result = filterTripSpots(spots, DEFAULT_SPOT_FILTERS, now);
    expect(result).toEqual(spots);
    expect(result).not.toBe(spots);
  });

  it('filters by category', () => {
    const filters: SpotFilterState = { ...DEFAULT_SPOT_FILTERS, category: 'food' };
    expect(filterTripSpots(spots, filters, now).map((s) => s.id)).toEqual(['food-open', 'food-closed']);
  });

  it('filters pending spots (undefined visited treated as pending)', () => {
    const filters: SpotFilterState = { ...DEFAULT_SPOT_FILTERS, visited: 'pending' };
    expect(filterTripSpots(spots, filters, now).map((s) => s.id)).toEqual([
      'food-open',
      'food-closed',
      'nature-pending',
    ]);
  });

  it('filters visited spots', () => {
    const filters: SpotFilterState = { ...DEFAULT_SPOT_FILTERS, visited: 'visited' };
    expect(filterTripSpots(spots, filters, now).map((s) => s.id)).toEqual(['cafe-visited']);
  });

  it('filters by openNowOnly', () => {
    const filters: SpotFilterState = { ...DEFAULT_SPOT_FILTERS, openNowOnly: true };
    expect(filterTripSpots(spots, filters, now).map((s) => s.id)).toEqual(['food-open', 'cafe-visited']);
  });

  it('applies combined AND filters (category + pending + openNowOnly)', () => {
    const filters: SpotFilterState = { category: 'food', visited: 'pending', openNowOnly: true };
    expect(filterTripSpots(spots, filters, now).map((s) => s.id)).toEqual(['food-open']);
  });

  it('does not mutate the original array', () => {
    const original = [...spots];
    filterTripSpots(spots, { category: 'food', visited: 'pending', openNowOnly: true }, now);
    expect(spots).toEqual(original);
  });
});

describe('countSpotFilterOptions', () => {
  it('computes byCategory, pending, visited, and openNow', () => {
    const now = new Date(2026, 4, 20, 10, 0, 0);
    const spots = [
      makeSpot({ id: '1', category: SpotCategory.FOOD, visited: false, openingHours: '07:00 - 22:00' }),
      makeSpot({ id: '2', category: SpotCategory.FOOD, visited: true, openingHours: '07:00 - 22:00' }),
      makeSpot({ id: '3', category: SpotCategory.CAFE, visited: undefined, openingHours: '11:00 - 22:00' }),
      makeSpot({ id: '4', category: SpotCategory.NATURE, visited: true, openingHours: null }),
    ];

    const counts = countSpotFilterOptions(spots, now);

    expect(counts.visited).toBe(2);
    expect(counts.pending).toBe(2);
    expect(counts.openNow).toBe(2); // #1 and #2 are open at 10:00; #3 opens at 11:00; #4 null
    expect(counts.byCategory.all).toBe(4);
    expect(counts.byCategory.food).toBe(2);
    expect(counts.byCategory.cafe).toBe(1);
    expect(counts.byCategory.checkin).toBe(1); // nature maps to checkin filter
    expect(counts.byCategory.stay).toBe(0);
    expect(counts.byCategory.shopping).toBe(0);
    expect(counts.byCategory.other).toBe(0);
  });

  it('returns zeros for empty input', () => {
    const counts = countSpotFilterOptions([], new Date(2026, 4, 20, 10, 0, 0));
    expect(counts.visited).toBe(0);
    expect(counts.pending).toBe(0);
    expect(counts.openNow).toBe(0);
    expect(counts.byCategory.all).toBe(0);
  });
});

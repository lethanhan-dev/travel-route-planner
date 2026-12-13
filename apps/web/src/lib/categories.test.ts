import { describe, expect, it } from 'vitest';
import { SpotCategory } from '@travel-planner/shared';
import {
  ALL_CATEGORY_FILTER_ID,
  CATEGORY_FILTERS,
  categoryLabel,
  countByCategory,
  filterSpotsByCategory,
  findCategoryFilter,
  matchesCategoryFilter,
  SPOT_CATEGORY_OPTIONS,
} from './categories';
import { setAppLocale } from '../i18n';

const spot = (category: SpotCategory): { category: SpotCategory } => ({ category });

describe('category filters', () => {
  it('exposes the filter pills in mockup order with i18n label keys', () => {
    expect(CATEGORY_FILTERS.map((filter) => filter.labelKey)).toEqual([
      'categories.filters.all',
      'categories.filters.checkin',
      'categories.filters.food',
      'categories.filters.cafe',
      'categories.filters.stay',
      'categories.filters.shopping',
      'categories.filters.other',
    ]);
    expect(CATEGORY_FILTERS[0]?.id).toBe(ALL_CATEGORY_FILTER_ID);
  });

  it('keeps the "Tất cả" filter matching every category', () => {
    expect(matchesCategoryFilter(spot(SpotCategory.FOOD), ALL_CATEGORY_FILTER_ID)).toBe(true);
    expect(matchesCategoryFilter(spot(SpotCategory.SHOPPING), ALL_CATEGORY_FILTER_ID)).toBe(true);
  });

  it('groups landmarks and nature under Check-in', () => {
    expect(matchesCategoryFilter(spot(SpotCategory.LANDMARK), 'checkin')).toBe(true);
    expect(matchesCategoryFilter(spot(SpotCategory.NATURE), 'checkin')).toBe(true);
    expect(matchesCategoryFilter(spot(SpotCategory.CAFE), 'checkin')).toBe(false);
  });

  it('matches food, cafe and lodging filters', () => {
    expect(matchesCategoryFilter(spot(SpotCategory.FOOD), 'food')).toBe(true);
    expect(matchesCategoryFilter(spot(SpotCategory.CAFE), 'cafe')).toBe(true);
    expect(matchesCategoryFilter(spot(SpotCategory.LODGING), 'stay')).toBe(true);
    expect(matchesCategoryFilter(spot(SpotCategory.LODGING), 'food')).toBe(false);
  });

  it('filters without mutating the input array', () => {
    const input = [spot(SpotCategory.FOOD), spot(SpotCategory.CAFE), spot(SpotCategory.FOOD)];
    const filtered = filterSpotsByCategory(input, 'food');
    expect(filtered).toHaveLength(2);
    expect(input).toHaveLength(3);
    expect(filtered).not.toBe(input);
  });

  it('returns a copy for the "all" filter so callers can mutate safely', () => {
    const input = [spot(SpotCategory.FOOD)];
    const filtered = filterSpotsByCategory(input, ALL_CATEGORY_FILTER_ID);
    expect(filtered).not.toBe(input);
    expect(filtered).toEqual(input);
  });

  it('counts spots per filter id', () => {
    const counts = countByCategory([
      spot(SpotCategory.LANDMARK),
      spot(SpotCategory.NATURE),
      spot(SpotCategory.FOOD),
      spot(SpotCategory.CAFE),
      spot(SpotCategory.LODGING),
      spot(SpotCategory.SHOPPING),
    ]);
    expect(counts.all).toBe(6);
    expect(counts.checkin).toBe(2);
    expect(counts.food).toBe(1);
    expect(counts.cafe).toBe(1);
    expect(counts.stay).toBe(1);
    expect(counts.shopping).toBe(1);
    expect(counts.other).toBe(0);
  });

  it('keeps `All` equal to the sum of the category pills', () => {
    const spots = [
      spot(SpotCategory.LANDMARK),
      spot(SpotCategory.NATURE),
      spot(SpotCategory.FOOD),
      spot(SpotCategory.CAFE),
      spot(SpotCategory.LODGING),
      spot(SpotCategory.SHOPPING),
      spot(SpotCategory.OTHER),
    ];
    const counts = countByCategory(spots);
    const sum = CATEGORY_FILTERS.filter((filter) => filter.categories !== null).reduce(
      (total, filter) => total + (counts[filter.id] ?? 0),
      0,
    );
    expect(sum).toBe(counts.all);
  });

  it('matches shopping and other spots with their own pills', () => {
    expect(matchesCategoryFilter(spot(SpotCategory.SHOPPING), 'shopping')).toBe(true);
    expect(matchesCategoryFilter(spot(SpotCategory.OTHER), 'other')).toBe(true);
    expect(matchesCategoryFilter(spot(SpotCategory.OTHER), 'shopping')).toBe(false);
  });

  it('falls back to "Tất cả" for an unknown filter id', () => {
    expect(findCategoryFilter('does-not-exist').id).toBe(ALL_CATEGORY_FILTER_ID);
    expect(matchesCategoryFilter(spot(SpotCategory.OTHER), 'does-not-exist')).toBe(true);
  });

  it('labels categories according to the active locale', () => {
    setAppLocale('vi');
    expect(categoryLabel(SpotCategory.FOOD)).toBe('Ăn uống');
    expect(categoryLabel(SpotCategory.NATURE)).toBe('Thiên nhiên');
    expect(categoryLabel(null)).toBe('Khác');
    expect(categoryLabel('unknown-category')).toBe('unknown-category');

    setAppLocale('en');
    expect(categoryLabel(SpotCategory.FOOD)).toBe('Food');
    expect(categoryLabel(SpotCategory.NATURE)).toBe('Nature');
    expect(categoryLabel(null)).toBe('Other');
    setAppLocale('vi');
  });

  it('offers a selectable option for every category', () => {
    const values = SPOT_CATEGORY_OPTIONS.map((option) => option.value);
    for (const category of Object.values(SpotCategory)) {
      expect(values).toContain(category);
    }
  });
});

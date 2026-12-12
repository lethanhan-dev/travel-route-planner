import { SpotCategory, type Spot } from '@travel-planner/shared';

export interface CategoryFilterOption {
  /** Stable identifier used for the active filter state. */
  id: string;
  /** Vietnamese label shown in the pill. */
  label: string;
  /** Categories matched by this filter (`null` matches everything). */
  categories: readonly SpotCategory[] | null;
}

/** Filter pills, in mockup order. `Tất cả` first. */
export const CATEGORY_FILTERS: readonly CategoryFilterOption[] = [
  { id: 'all', label: 'Tất cả', categories: null },
  { id: 'checkin', label: 'Check-in', categories: [SpotCategory.LANDMARK, SpotCategory.NATURE] },
  { id: 'food', label: 'Ăn uống', categories: [SpotCategory.FOOD] },
  { id: 'cafe', label: 'Cafe', categories: [SpotCategory.CAFE] },
  { id: 'stay', label: 'Lưu trú', categories: [SpotCategory.LODGING] },
];

export const ALL_CATEGORY_FILTER_ID = 'all';

/** Vietnamese label for a stored spot category. */
export const CATEGORY_LABELS: Record<string, string> = {
  landmark: 'Check-in',
  food: 'Ăn uống',
  cafe: 'Cafe',
  nature: 'Thiên nhiên',
  lodging: 'Lưu trú',
  shopping: 'Mua sắm',
  other: 'Khác',
};

/** Selectable categories inside the spot modal, ordered for quick picking. */
export const SPOT_CATEGORY_OPTIONS: readonly { value: SpotCategory; label: string }[] = [
  { value: SpotCategory.LANDMARK, label: 'Check-in' },
  { value: SpotCategory.FOOD, label: 'Ăn uống' },
  { value: SpotCategory.CAFE, label: 'Cafe' },
  { value: SpotCategory.NATURE, label: 'Thiên nhiên' },
  { value: SpotCategory.LODGING, label: 'Lưu trú' },
  { value: SpotCategory.SHOPPING, label: 'Mua sắm' },
  { value: SpotCategory.OTHER, label: 'Khác' },
];

export function categoryLabel(category: SpotCategory | string | null | undefined): string {
  if (!category) {
    return CATEGORY_LABELS.other ?? 'Khác';
  }
  return CATEGORY_LABELS[category] ?? String(category);
}

export function findCategoryFilter(id: string): CategoryFilterOption {
  return (
    CATEGORY_FILTERS.find((filter) => filter.id === id) ??
    CATEGORY_FILTERS[0] ?? { id: ALL_CATEGORY_FILTER_ID, label: 'Tất cả', categories: null }
  );
}

/** True when the spot belongs to the selected filter pill. */
export function matchesCategoryFilter(
  spot: Pick<Spot, 'category'>,
  filterId: string,
): boolean {
  const filter = findCategoryFilter(filterId);
  if (filter.categories === null) {
    return true;
  }
  const category = typeof spot.category === 'string' ? spot.category : String(spot.category);
  return filter.categories.some((candidate) => candidate === category);
}

/** Filters a spot list by the active category pill, preserving order. */
export function filterSpotsByCategory<T extends Pick<Spot, 'category'>>(
  spots: readonly T[],
  filterId: string,
): T[] {
  if (filterId === ALL_CATEGORY_FILTER_ID) {
    return [...spots];
  }
  return spots.filter((spot) => matchesCategoryFilter(spot, filterId));
}

/** Counts spots per filter id (used for the pill badges). */
export function countByCategory(spots: readonly Pick<Spot, 'category'>[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const filter of CATEGORY_FILTERS) {
    counts[filter.id] = filterSpotsByCategory(spots, filter.id).length;
  }
  return counts;
}

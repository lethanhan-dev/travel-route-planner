import { SpotCategory, type Spot } from '@travel-planner/shared';
import { i18n } from '../i18n';

export type CategoryFilterLabelKey =
  | 'categories.filters.all'
  | 'categories.filters.checkin'
  | 'categories.filters.food'
  | 'categories.filters.cafe'
  | 'categories.filters.stay'
  | 'categories.filters.shopping'
  | 'categories.filters.other';

export type CategoryLabelKey =
  | 'categories.labels.landmark'
  | 'categories.labels.food'
  | 'categories.labels.cafe'
  | 'categories.labels.nature'
  | 'categories.labels.lodging'
  | 'categories.labels.shopping'
  | 'categories.labels.other';

export interface CategoryFilterOption {
  /** Stable identifier used for the active filter state. */
  id: string;
  /** i18n key for the pill label. */
  labelKey: CategoryFilterLabelKey;
  /** Categories matched by this filter (`null` matches everything). */
  categories: readonly SpotCategory[] | null;
}

/** Filter pills, in mockup order. `All` first. */
export const CATEGORY_FILTERS: readonly CategoryFilterOption[] = [
  { id: 'all', labelKey: 'categories.filters.all', categories: null },
  { id: 'checkin', labelKey: 'categories.filters.checkin', categories: [SpotCategory.LANDMARK, SpotCategory.NATURE] },
  { id: 'food', labelKey: 'categories.filters.food', categories: [SpotCategory.FOOD] },
  { id: 'cafe', labelKey: 'categories.filters.cafe', categories: [SpotCategory.CAFE] },
  { id: 'stay', labelKey: 'categories.filters.stay', categories: [SpotCategory.LODGING] },
  { id: 'shopping', labelKey: 'categories.filters.shopping', categories: [SpotCategory.SHOPPING] },
  { id: 'other', labelKey: 'categories.filters.other', categories: [SpotCategory.OTHER] },
];

export const ALL_CATEGORY_FILTER_ID = 'all';

/** i18n label keys for stored spot categories. */
export const CATEGORY_LABEL_KEYS: Record<string, CategoryLabelKey> = {
  landmark: 'categories.labels.landmark',
  food: 'categories.labels.food',
  cafe: 'categories.labels.cafe',
  nature: 'categories.labels.nature',
  lodging: 'categories.labels.lodging',
  shopping: 'categories.labels.shopping',
  other: 'categories.labels.other',
};

/** Selectable categories inside the spot modal, ordered for quick picking. */
export const SPOT_CATEGORY_OPTIONS: readonly { value: SpotCategory; labelKey: CategoryLabelKey }[] = [
  { value: SpotCategory.LANDMARK, labelKey: 'categories.labels.landmark' },
  { value: SpotCategory.FOOD, labelKey: 'categories.labels.food' },
  { value: SpotCategory.CAFE, labelKey: 'categories.labels.cafe' },
  { value: SpotCategory.NATURE, labelKey: 'categories.labels.nature' },
  { value: SpotCategory.LODGING, labelKey: 'categories.labels.lodging' },
  { value: SpotCategory.SHOPPING, labelKey: 'categories.labels.shopping' },
  { value: SpotCategory.OTHER, labelKey: 'categories.labels.other' },
];

export function categoryLabel(category: SpotCategory | string | null | undefined): string {
  if (!category) {
    return i18n.t('categories.labels.other');
  }
  const key = CATEGORY_LABEL_KEYS[category];
  return key ? i18n.t(key) : String(category);
}

export function findCategoryFilter(id: string): CategoryFilterOption {
  return (
    CATEGORY_FILTERS.find((filter) => filter.id === id) ??
    CATEGORY_FILTERS[0] ?? { id: ALL_CATEGORY_FILTER_ID, labelKey: 'categories.filters.all', categories: null }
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

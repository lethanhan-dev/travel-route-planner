import {
  CORE_CLUSTER_KEY,
  OUTLIER_CLUSTER_KEY,
  UNSCHEDULED_DAY_KEY,
  parseDayClusterKey,
  type Cluster,
  type SpotCategory,
} from '@travel-planner/shared';

/** Deterministic cluster palette, ordered by first appearance. */
export const CLUSTER_PALETTE = [
  '#0D9488',
  '#EA580C',
  '#4F46E5',
  '#0284C7',
  '#DB2777',
] as const;

/** Ten distinct high-contrast colours used for itinerary days. */
export const DAY_PALETTE = [
  '#0D9488',
  '#EA580C',
  '#4F46E5',
  '#0284C7',
  '#DB2777',
  '#16A34A',
  '#D97706',
  '#9333EA',
  '#DC2626',
  '#0891B2',
] as const;

/** Neutral slate used for spots that no cluster claimed. */
export const OUTLIER_COLOR = '#64748B';
/** Purple reserved for the trip base / hotel marker. */
export const BASE_COLOR = '#7C3AED';
/** Deep violet used by the corridor `core` cluster (distinct from `cluster-1` teal). */
export const CORE_COLOR = '#6D28D9';

export interface ClusterTone {
  /** Solid stroke / marker fill. */
  color: string;
  /** Translucent background derived from {@link color}. */
  soft: string;
  /** Readable text colour on top of {@link soft}. */
  text: string;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const normalized = hex.replace('#', '');
  const expanded = normalized.length === 3
    ? normalized.split('').map((char) => `${char}${char}`).join('')
    : normalized;
  const value = Number.parseInt(expanded, 16);
  return {
    r: (value >> 16) & 255,
    g: (value >> 8) & 255,
    b: value & 255,
  };
}

/** Converts `#RRGGBB` into an `rgba()` string with the requested alpha. */
export function withAlpha(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  const clamped = Math.min(Math.max(alpha, 0), 1);
  return `rgba(${r}, ${g}, ${b}, ${clamped})`;
}

function tone(color: string, text: string): ClusterTone {
  return { color, soft: withAlpha(color, 0.12), text };
}

/** Deterministic day colour: 1-indexed into the 10-colour day palette. */
export function dayColorForNumber(dayNumber: number): string {
  if (!Number.isFinite(dayNumber) || dayNumber <= 0) {
    return DAY_PALETTE[0];
  }
  const index = (Math.floor(dayNumber) - 1) % DAY_PALETTE.length;
  return DAY_PALETTE[index] ?? DAY_PALETTE[0];
}

/** Soft + solid tone pair for an itinerary day number. */
export function dayToneForNumber(dayNumber: number): ClusterTone {
  const color = dayColorForNumber(dayNumber);
  return tone(color, color);
}

/** Palette colour for a cluster key; outliers get the neutral slate. */
export function colorForKey(key: string): string {
  if (key === OUTLIER_CLUSTER_KEY || key === UNSCHEDULED_DAY_KEY) {
    return OUTLIER_COLOR;
  }
  if (key === CORE_CLUSTER_KEY) {
    return CORE_COLOR;
  }
  const day = parseDayClusterKey(key);
  if (typeof day === 'number') {
    return dayColorForNumber(day);
  }
  const index = clusterIndexForKey(key);
  if (index === null) {
    return OUTLIER_COLOR;
  }
  const paletteIndex = index > 0 ? index - 1 : 0;
  const size = CLUSTER_PALETTE.length;
  const color = CLUSTER_PALETTE[((paletteIndex % size) + size) % size];
  return color ?? OUTLIER_COLOR;
}

/**
 * Numeric ordinal encoded in a cluster key.
 * `cluster-1` → 1, `day-1` → 1, `core` → 0, anything unrecognised → `null`.
 */
export function clusterIndexForKey(key: string): number | null {
  if (key === CORE_CLUSTER_KEY) {
    return 0;
  }
  const day = parseDayClusterKey(key);
  if (typeof day === 'number') {
    return day;
  }
  const match = /^cluster-(\d+)$/.exec(key);
  if (!match?.[1]) {
    return null;
  }
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Small ordinal badge rendered on markers: `cluster-n` → `n`, `core` → `★`. */
export function clusterBadgeLabel(key: string, fallbackIndex: number): string {
  if (key === CORE_CLUSTER_KEY) {
    return '★';
  }
  const index = clusterIndexForKey(key);
  if (index === null) {
    return '?';
  }
  return String(index > 0 ? index : fallbackIndex);
}

export function toneForKey(key: string): ClusterTone {
  const color = colorForKey(key);
  return tone(color, color === OUTLIER_COLOR ? '#334155' : color);
}

export function baseTone(): ClusterTone {
  return tone(BASE_COLOR, BASE_COLOR);
}

export interface ClusterStyle extends ClusterTone {
  key: string;
  badge: string;
}

function resolveClusterStyle(key: string, position: number): ClusterStyle {
  if (key === OUTLIER_CLUSTER_KEY || key === UNSCHEDULED_DAY_KEY) {
    return { key, badge: '?', ...toneForKey(OUTLIER_CLUSTER_KEY) };
  }
  const index = clusterIndexForKey(key);
  if (index !== null) {
    return {
      key,
      badge: clusterBadgeLabel(key, position >= 0 ? position + 1 : 1),
      ...toneForKey(key),
    };
  }
  if (position >= 0) {
    const size = CLUSTER_PALETTE.length;
    const color = CLUSTER_PALETTE[position % size] ?? OUTLIER_COLOR;
    return {
      key,
      badge: String(position + 1),
      ...tone(color, color === OUTLIER_COLOR ? '#334155' : color),
    };
  }
  return { key, badge: '?', ...toneForKey(OUTLIER_CLUSTER_KEY) };
}

/**
 * Assigns a stable colour to every cluster of a trip.
 * Colours follow the shared palette order so `cluster-1` is always teal.
 */
export function styleClusters(clusters: readonly Cluster[]): ClusterStyle[] {
  return clusters.map((cluster, position) => resolveClusterStyle(cluster.key, position));
}

/** Maps a cluster key to its style, falling back to the outlier tone. */
export function styleForClusterKey(
  key: string | null | undefined,
  clusters: readonly Cluster[],
): ClusterStyle {
  if (!key) {
    const fallback = toneForKey(OUTLIER_CLUSTER_KEY);
    return { key: OUTLIER_CLUSTER_KEY, badge: '?', ...fallback };
  }
  const position = clusters.findIndex((cluster) => cluster.key === key);
  return resolveClusterStyle(key, position);
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(Math.max(value, 0), 1);
}

/** Hex colour per spot category, used for the small dot in list rows. */
export const CATEGORY_COLORS: Record<string, string> = {
  landmark: '#0D9488',
  food: '#EA580C',
  cafe: '#B45309',
  nature: '#16A34A',
  lodging: '#7C3AED',
  shopping: '#0284C7',
  other: '#64748B',
};

export function categoryColor(category: SpotCategory | string): string {
  return CATEGORY_COLORS[category] ?? CATEGORY_COLORS.other ?? OUTLIER_COLOR;
}

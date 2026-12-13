import { haversineKm, type GeoPoint, type RoutePlan, type Spot } from '@travel-planner/shared';
import { i18n } from '../i18n';

/** `2.4` → `2.4 km` style distance, one decimal place by default. */
export function formatKm(value: number | null | undefined, digits = 1): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return '--';
  }
  return `${value.toFixed(digits)} km`;
}

/** Duration in minutes formatted according to the active locale. */
export function formatDuration(minutes: number | null | undefined): string {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes < 0) {
    return '--';
  }
  const total = Math.round(minutes);
  if (total < 60) {
    return i18n.t('format.minutes', { count: total });
  }
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return rest === 0
    ? i18n.t('format.hours', { hours })
    : i18n.t('format.hoursMinutes', { hours, minutes: String(rest).padStart(2, '0') });
}

export function formatDistanceFromBase(spot: Pick<Spot, 'lat' | 'lng'>, base: GeoPoint | null): string {
  if (!base) {
    return i18n.t('common.noBase');
  }
  return formatKm(haversineKm(base, { lat: spot.lat, lng: spot.lng }));
}

export function formatCoordinate(value: number): string {
  return value.toFixed(5);
}

export interface RouteSummary {
  distanceKm: number | null;
  durationMin: number | null;
  source: 'osrm' | 'haversine' | null;
}

export function summarizeRoute(route: RoutePlan | null | undefined): RouteSummary {
  if (!route) {
    return { distanceKm: null, durationMin: null, source: null };
  }
  return {
    distanceKm: route.totalDistanceKm,
    durationMin: route.totalDurationMin,
    source: route.source,
  };
}

/** `3/7` visited counter for the cluster card footer. */
export function visitedCounter(spots: readonly Spot[]): { done: number; total: number; label: string } {
  const total = spots.length;
  const done = spots.filter((spot) => spot.visited === true).length;
  return { done, total, label: i18n.t('format.visitedCounter', { done, total }) };
}

export function percentDone(spots: readonly Spot[]): number {
  if (spots.length === 0) {
    return 0;
  }
  const done = spots.filter((spot) => spot.visited === true).length;
  return Math.round((done / spots.length) * 100);
}

/** Two-letter initials used by the user avatar bubble. */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter((part) => part.length > 0);
  if (parts.length === 0) {
    return '?';
  }
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? parts[parts.length - 1]?.[0] ?? '' : '';
  return `${first}${last}`.toUpperCase();
}

import { haversineKm, type GeoPoint, type RoutePlan, type Spot } from '@travel-planner/shared';

/** `2.4` → `2,4 km` style distance, one decimal place by default. */
export function formatKm(value: number | null | undefined, digits = 1): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return '--';
  }
  return `${value.toFixed(digits)} km`;
}

/** Duration in minutes formatted as `45 phút` or `1 giờ 05 phút`. */
export function formatDuration(minutes: number | null | undefined): string {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes < 0) {
    return '--';
  }
  const total = Math.round(minutes);
  if (total < 60) {
    return `${total} phút`;
  }
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return rest === 0 ? `${hours} giờ` : `${hours} giờ ${String(rest).padStart(2, '0')} phút`;
}

export function formatDistanceFromBase(spot: Pick<Spot, 'lat' | 'lng'>, base: GeoPoint | null): string {
  if (!base) {
    return 'Chưa có Base';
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
  return { done, total, label: `${done}/${total} điểm đã tham quan` };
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

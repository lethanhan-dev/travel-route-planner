import { haversineKm, roundTo } from './geo.js';
import { MessageCode, messageRef, type MessageRef } from './messages.js';
import type { GeoPoint, RoutePlan, RouteStep, Spot } from './types.js';

/** Road-distance factor applied to great-circle distance for the ETA fallback. */
export const HAVERSINE_ROAD_FACTOR = 1.3;
/** Assumed average speed (km/h) for urban/mountain driving in the fallback. */
export const HAVERSINE_AVG_SPEED_KMH = 30;
/** Google Maps directions links become unreliable beyond this waypoint count. */
export const MAX_GOOGLE_WAYPOINTS = 10;

export interface OrderedRoute {
  /** Spots in visit order (base excluded). */
  spots: Spot[];
  /** Leg distances in km, one per visited spot (from the previous waypoint). */
  legKm: number[];
  totalKm: number;
}

/**
 * Greedy nearest-neighbour ordering starting from `base` (or the first spot
 * when no base is set). Ties break on `sortOrder` then on input order.
 */
export function orderRouteNearestNeighbor(
  spots: readonly Spot[],
  base?: GeoPoint | null,
): OrderedRoute {
  if (spots.length === 0) {
    return { spots: [], legKm: [], totalKm: 0 };
  }

  const remaining = spots.map((spot, index) => ({ spot, index }));
  const ordered: Spot[] = [];
  const legKm: number[] = [];
  let cursor: GeoPoint;

  const seed = base ?? null;
  if (seed) {
    cursor = { lat: seed.lat, lng: seed.lng };
  } else {
    const first = remaining.shift();
    if (!first) {
      return { spots: [], legKm: [], totalKm: 0 };
    }
    ordered.push(first.spot);
    legKm.push(0);
    cursor = { lat: first.spot.lat, lng: first.spot.lng };
  }

  while (remaining.length > 0) {
    const anchor: GeoPoint = cursor;
    let bestIndex = 0;
    let bestDistance = Number.POSITIVE_INFINITY;

    for (let index = 0; index < remaining.length; index += 1) {
      const candidate = remaining[index];
      if (!candidate) {
        continue;
      }
      const distance = haversineKm(anchor, {
        lat: candidate.spot.lat,
        lng: candidate.spot.lng,
      });
      const current = remaining[bestIndex];
      const isBetter =
        distance < bestDistance ||
        (distance === bestDistance &&
          current !== undefined &&
          tieBreak(candidate.spot, candidate.index) <
            tieBreak(current.spot, current.index));
      if (isBetter) {
        bestDistance = distance;
        bestIndex = index;
      }
    }

    const [next] = remaining.splice(bestIndex, 1);
    if (!next) {
      break;
    }
    ordered.push(next.spot);
    legKm.push(roundTo(bestDistance === Number.POSITIVE_INFINITY ? 0 : bestDistance, 3));
    cursor = { lat: next.spot.lat, lng: next.spot.lng };
  }

  const totalKm = legKm.reduce((sum, value) => sum + value, 0);
  return { spots: ordered, legKm, totalKm: roundTo(totalKm, 3) };
}

function tieBreak(spot: Spot, inputIndex: number): number {
  return spot.sortOrder * 1_000_000 + inputIndex;
}

/** Builds a Haversine-only route plan (the OSRM fallback). */
export function buildHaversineRoute(
  spots: readonly Spot[],
  base?: GeoPoint | null,
): RoutePlan {
  const ordered = orderRouteNearestNeighbor(spots, base);
  const steps: RouteStep[] = [];
  let cumulativeKm = 0;

  ordered.spots.forEach((spot, index) => {
    const leg = ordered.legKm[index] ?? 0;
    const roadKm = leg * HAVERSINE_ROAD_FACTOR;
    cumulativeKm += roadKm;
    steps.push({
      spotId: spot.id,
      name: spot.name,
      lat: spot.lat,
      lng: spot.lng,
      distanceKm: roundTo(roadKm, 2),
      cumulativeKm: roundTo(cumulativeKm, 2),
      etaMin: Math.round((cumulativeKm / HAVERSINE_AVG_SPEED_KMH) * 60),
    });
  });

  const geometry: Array<[number, number]> = [];
  if (base) {
    geometry.push([base.lat, base.lng]);
  }
  for (const spot of ordered.spots) {
    geometry.push([spot.lat, spot.lng]);
  }

  return {
    profile: 'driving',
    source: 'haversine',
    totalDistanceKm: roundTo(cumulativeKm, 2),
    totalDurationMin: Math.round((cumulativeKm / HAVERSINE_AVG_SPEED_KMH) * 60),
    geometry,
    steps,
  };
}

export interface GoogleMapsUrlResult {
  url: string;
  waypointCount: number;
  warnings: MessageRef[];
}

/** Builds a Google Maps directions URL; flags oversized trips. */
export function buildGoogleMapsUrl(
  spots: readonly Spot[],
  base?: GeoPoint | null,
): GoogleMapsUrlResult {
  const waypoints: GeoPoint[] = [];
  if (base) {
    waypoints.push({ lat: base.lat, lng: base.lng });
  }
  for (const spot of spots) {
    waypoints.push({ lat: spot.lat, lng: spot.lng });
  }

  const warnings: MessageRef[] = [];
  if (waypoints.length > MAX_GOOGLE_WAYPOINTS) {
    warnings.push(
      messageRef(MessageCode.ROUTE_WAYPOINTS_LIMIT, {
        count: waypoints.length,
        max: MAX_GOOGLE_WAYPOINTS,
      }),
    );
  }

  const url =
    waypoints.length === 0
      ? 'https://www.google.com/maps'
      : `https://www.google.com/maps/dir/${waypoints
          .map((point) => `${formatCoord(point.lat)},${formatCoord(point.lng)}`)
          .join('/')}`;

  return { url, waypointCount: waypoints.length, warnings };
}

function formatCoord(value: number): string {
  return String(roundTo(value, 6));
}

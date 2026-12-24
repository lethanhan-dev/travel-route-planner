import {
  HAVERSINE_AVG_SPEED_KMH,
  HAVERSINE_ROAD_FACTOR,
  buildGoogleMapsUrl,
  haversineKm,
  type GeoPoint,
  type RouteManeuver,
  type RoutePlan,
  type Spot,
} from '@travel-planner/shared';

const DEG_TO_RAD = Math.PI / 180;
const NEAR_DESTINATION_KM = 0.025;
const DEFAULT_OFF_ROUTE_THRESHOLD_KM = 0.09;
const DEFAULT_COOLDOWN_MS = 15_000;
const NULL_ROUTE_COOLDOWN_MS = 3_000;
const MIN_HEADING_SPEED_MS = 1.2;
const HEADING_LOOKAHEAD_KM = 0.04;

interface PolylineProjection {
  segmentIndex: number;
  projected: GeoPoint;
  distanceKm: number;
}

function toGeoPoint(vertex: readonly [number, number]): GeoPoint {
  return { lat: vertex[0], lng: vertex[1] };
}

function projectPointOnSegment(
  point: GeoPoint,
  start: readonly [number, number],
  end: readonly [number, number],
): { projected: GeoPoint; distanceKm: number } {
  const [startLat, startLng] = start;
  const [endLat, endLng] = end;
  const avgLatRad = ((point.lat + startLat + endLat) / 3) * DEG_TO_RAD;
  const lngScale = Math.cos(avgLatRad);

  const ax = (startLng - point.lng) * lngScale;
  const ay = startLat - point.lat;
  const bx = (endLng - point.lng) * lngScale;
  const by = endLat - point.lat;
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;

  let t = 0;
  if (lengthSq > 0) {
    t = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / lengthSq));
  }

  const projected: GeoPoint = {
    lat: startLat + (endLat - startLat) * t,
    lng: startLng + (endLng - startLng) * t,
  };
  return { projected, distanceKm: haversineKm(point, projected) };
}

function nearestProjectionOnPolyline(
  point: GeoPoint,
  polyline: readonly [number, number][],
): PolylineProjection | null {
  if (polyline.length < 2) {
    return null;
  }
  let best: PolylineProjection | null = null;
  for (let index = 0; index < polyline.length - 1; index += 1) {
    const start = polyline[index];
    const end = polyline[index + 1];
    if (!start || !end) {
      continue;
    }
    const result = projectPointOnSegment(point, start, end);
    if (best === null || result.distanceKm < best.distanceKm) {
      best = {
        segmentIndex: index,
        projected: result.projected,
        distanceKm: result.distanceKm,
      };
    }
  }
  return best;
}

/** Forward geodesic bearing from `from` to `to`, normalized to `[0, 360)`. */
export function computeBearingDeg(from: GeoPoint, to: GeoPoint): number {
  if (
    !Number.isFinite(from.lat) ||
    !Number.isFinite(from.lng) ||
    !Number.isFinite(to.lat) ||
    !Number.isFinite(to.lng)
  ) {
    return 0;
  }
  const lat1 = from.lat * DEG_TO_RAD;
  const lat2 = to.lat * DEG_TO_RAD;
  const dLng = (to.lng - from.lng) * DEG_TO_RAD;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  if (x === 0 && y === 0) {
    return 0;
  }
  const raw = (Math.atan2(y, x) * 180) / Math.PI;
  return ((raw % 360) + 360) % 360;
}

/**
 * Resolves the compass heading used to orient the live navigation arrow:
 * GPS heading while moving fast enough, otherwise route polyline lookahead,
 * otherwise the direct bearing to the target.
 */
export function resolveNavigationHeading(
  current: GeoPoint & { heading?: number | null; speed?: number | null },
  target: GeoPoint,
  route: RoutePlan | null,
): number {
  if (
    typeof current.heading === 'number' &&
    Number.isFinite(current.heading) &&
    typeof current.speed === 'number' &&
    Number.isFinite(current.speed) &&
    current.speed >= MIN_HEADING_SPEED_MS
  ) {
    return ((current.heading % 360) + 360) % 360;
  }
  if (route && route.source === 'osrm' && route.geometry.length >= 2) {
    const projection = nearestProjectionOnPolyline(current, route.geometry);
    if (projection) {
      let lookaheadPoint = projection.projected;
      let accumulatedKm = 0;
      for (
        let index = projection.segmentIndex + 1;
        index < route.geometry.length;
        index += 1
      ) {
        const vertex = route.geometry[index];
        if (!vertex) {
          continue;
        }
        const nextPoint = toGeoPoint(vertex);
        accumulatedKm += haversineKm(lookaheadPoint, nextPoint);
        lookaheadPoint = nextPoint;
        if (accumulatedKm >= HEADING_LOOKAHEAD_KM) {
          break;
        }
      }
      if (accumulatedKm > 0) {
        return computeBearingDeg(projection.projected, lookaheadPoint);
      }
      return computeBearingDeg(current, target);
    }
  }
  return computeBearingDeg(current, target);
}

function polylineDistanceKm(
  polyline: readonly [number, number][],
  startIndex: number,
  startPt: GeoPoint,
  endIndex: number,
  endPt: GeoPoint,
): number {
  if (endIndex < startIndex) {
    return 0;
  }
  if (endIndex === startIndex) {
    return haversineKm(startPt, endPt);
  }
  const startSegmentEnd = polyline[startIndex + 1];
  if (!startSegmentEnd) {
    return haversineKm(startPt, endPt);
  }
  let totalKm = haversineKm(startPt, toGeoPoint(startSegmentEnd));
  for (let index = startIndex + 1; index < endIndex; index += 1) {
    const start = polyline[index];
    const end = polyline[index + 1];
    if (!start || !end) {
      continue;
    }
    totalKm += haversineKm(toGeoPoint(start), toGeoPoint(end));
  }
  const endSegmentStart = polyline[endIndex];
  if (!endSegmentStart) {
    return totalKm;
  }
  totalKm += haversineKm(toGeoPoint(endSegmentStart), endPt);
  return totalKm;
}

function cumulativePolylineKm(
  polyline: readonly [number, number][],
  segmentIndex: number,
  projected: GeoPoint,
): number {
  const first = polyline[0];
  if (!first) {
    return 0;
  }
  return Math.max(
    0,
    polylineDistanceKm(polyline, 0, toGeoPoint(first), segmentIndex, projected),
  );
}

export interface ActiveManeuver {
  type: string;
  modifier: string | null;
  roadName: string | null;
  exit: number | null;
  /** Distance in meters from current position to this maneuver (`-1` when unknown). */
  distanceM: number;
  isArrival: boolean;
}

function toActiveManeuver(
  maneuver: RouteManeuver,
  distanceM: number,
  target: Spot,
): ActiveManeuver {
  return {
    type: maneuver.type,
    modifier: maneuver.modifier ?? null,
    roadName: maneuver.roadName ?? (maneuver.type === 'arrive' ? target.name : null),
    exit: maneuver.exit ?? null,
    distanceM,
    isArrival: maneuver.type === 'arrive',
  };
}

/** Resolves the next relevant maneuver ahead of `current` along `route`. */
export function resolveNextManeuver(
  current: GeoPoint | null,
  target: Spot,
  route: RoutePlan | null,
): ActiveManeuver | null {
  const maneuvers = route?.maneuvers;
  if (maneuvers && maneuvers.length > 0) {
    if (current === null) {
      const picked =
        maneuvers.find((maneuver) => maneuver.type !== 'depart') ?? maneuvers[0];
      if (!picked) {
        return null;
      }
      const distanceM =
        picked.type === 'depart'
          ? picked.distanceM
          : (maneuvers[0]?.distanceM ?? picked.distanceM);
      return toActiveManeuver(picked, distanceM, target);
    }

    const directDistanceKm = haversineKm(current, target);
    if (directDistanceKm < NEAR_DESTINATION_KM) {
      return {
        type: 'arrive',
        modifier: null,
        roadName: target.name,
        exit: null,
        distanceM: Math.round(directDistanceKm * 1000),
        isArrival: true,
      };
    }

    if (route && route.source === 'osrm' && route.geometry.length >= 2) {
      const currentProjection = nearestProjectionOnPolyline(current, route.geometry);
      if (currentProjection) {
        const currentProgKm = cumulativePolylineKm(
          route.geometry,
          currentProjection.segmentIndex,
          currentProjection.projected,
        );
        for (const maneuver of maneuvers) {
          if (maneuver.type === 'depart') {
            continue;
          }
          const maneuverProjection = nearestProjectionOnPolyline(
            toGeoPoint(maneuver.location),
            route.geometry,
          );
          if (!maneuverProjection) {
            continue;
          }
          const maneuverProgKm = cumulativePolylineKm(
            route.geometry,
            maneuverProjection.segmentIndex,
            maneuverProjection.projected,
          );
          if (maneuverProgKm > currentProgKm + 0.015) {
            const distanceM = Math.max(
              0,
              Math.round((maneuverProgKm - currentProgKm) * 1000),
            );
            return toActiveManeuver(maneuver, distanceM, target);
          }
        }
        const last = maneuvers[maneuvers.length - 1];
        if (last) {
          return toActiveManeuver(
            last,
            Math.max(0, Math.round(directDistanceKm * 1000)),
            target,
          );
        }
      }
    }

    const picked =
      maneuvers.find((maneuver) => maneuver.type !== 'depart') ??
      maneuvers[maneuvers.length - 1];
    if (picked) {
      const distanceM = Math.max(
        0,
        Math.round(haversineKm(current, toGeoPoint(picked.location)) * 1000),
      );
      return toActiveManeuver(picked, distanceM, target);
    }
    return null;
  }

  return {
    type: 'arrive',
    modifier: null,
    roadName: target.name,
    exit: null,
    distanceM: current
      ? Math.max(0, Math.round(haversineKm(current, target) * 1000))
      : -1,
    isArrival: true,
  };
}

/** Formats a maneuver distance in meters as `m` or `km` for navigation UI. */
export function formatManeuverDistance(distanceM: number, locale = 'vi'): string {
  void locale;
  if (!Number.isFinite(distanceM) || distanceM < 0) {
    return '';
  }
  if (distanceM < 50) {
    return `${Math.round(distanceM)} m`;
  }
  if (distanceM < 1000) {
    return `${Math.round(distanceM / 10) * 10} m`;
  }
  const km = distanceM / 1000;
  return `${km >= 10 ? Math.round(km) : km.toFixed(1)} km`;
}

/** Minimum great-circle distance from `point` to any segment of `polyline`, in km. */
export function pointToPolylineDistanceKm(
  point: GeoPoint,
  polyline: readonly [number, number][],
): number {
  const nearest = nearestProjectionOnPolyline(point, polyline);
  return nearest ? nearest.distanceKm : Number.POSITIVE_INFINITY;
}

export interface ShouldRerouteParams {
  current: GeoPoint;
  target: GeoPoint;
  route: RoutePlan | null;
  lastRerouteAt: number;
  now: number;
  offRouteThresholdKm?: number;
  cooldownMs?: number;
}

/** Decides whether the live route to `target` should be recomputed from `current`. */
export function shouldReroute(params: ShouldRerouteParams): boolean {
  const {
    current,
    target,
    route,
    lastRerouteAt,
    now,
    offRouteThresholdKm = DEFAULT_OFF_ROUTE_THRESHOLD_KM,
    cooldownMs = DEFAULT_COOLDOWN_MS,
  } = params;

  if (haversineKm(current, target) < NEAR_DESTINATION_KM) {
    return false;
  }
  if (route === null) {
    return lastRerouteAt === 0 || now - lastRerouteAt >= NULL_ROUTE_COOLDOWN_MS;
  }
  if (now - lastRerouteAt < cooldownMs) {
    return false;
  }
  if (route.source !== 'osrm' || route.geometry.length < 2) {
    return true;
  }
  return pointToPolylineDistanceKm(current, route.geometry) > offRouteThresholdKm;
}

function estimateTravelMinutes(distanceKm: number): number {
  if (!Number.isFinite(distanceKm) || distanceKm <= 0) {
    return 0;
  }
  const roadKm = distanceKm * HAVERSINE_ROAD_FACTOR;
  return Math.max(0, (roadKm / HAVERSINE_AVG_SPEED_KMH) * 60);
}

export interface RemainingMetrics {
  distanceKm: number;
  durationMin: number;
  isEstimated: boolean;
}

/** Estimates remaining distance and duration from `current` to `target`. */
export function estimateRemainingMetrics(
  current: GeoPoint,
  target: GeoPoint,
  route: RoutePlan | null,
): RemainingMetrics {
  if (route && route.source === 'osrm' && route.geometry.length >= 2) {
    const projection = nearestProjectionOnPolyline(current, route.geometry);
    if (projection) {
      let remainingKm = 0;
      const segmentEnd = route.geometry[projection.segmentIndex + 1];
      if (segmentEnd) {
        remainingKm += haversineKm(projection.projected, toGeoPoint(segmentEnd));
      }
      for (let index = projection.segmentIndex + 1; index < route.geometry.length - 1; index += 1) {
        const start = route.geometry[index];
        const end = route.geometry[index + 1];
        if (!start || !end) {
          continue;
        }
        remainingKm += haversineKm(toGeoPoint(start), toGeoPoint(end));
      }
      remainingKm = Math.max(0, remainingKm);
      const rawDuration =
        route.totalDistanceKm > 0
          ? route.totalDurationMin * (remainingKm / route.totalDistanceKm)
          : estimateTravelMinutes(remainingKm);
      return {
        distanceKm: remainingKm,
        durationMin: Math.max(0, rawDuration),
        isEstimated: false,
      };
    }
  }

  const distanceKm = Math.max(0, haversineKm(current, target));
  return {
    distanceKm,
    durationMin: estimateTravelMinutes(distanceKm),
    isEstimated: true,
  };
}

/** Finds the next unvisited spot after `currentSpotId`, wrapping around once. */
export function findNextUnvisitedSpot(
  orderedSpots: readonly Spot[],
  currentSpotId: string,
): Spot | null {
  const currentIndex = orderedSpots.findIndex((spot) => spot.id === currentSpotId);
  if (currentIndex === -1) {
    return orderedSpots.find((spot) => spot.visited !== true) ?? null;
  }
  for (let index = currentIndex + 1; index < orderedSpots.length; index += 1) {
    const spot = orderedSpots[index];
    if (spot && spot.visited !== true) {
      return spot;
    }
  }
  for (let index = 0; index < currentIndex; index += 1) {
    const spot = orderedSpots[index];
    if (spot && spot.visited !== true) {
      return spot;
    }
  }
  return null;
}

/** Builds a one-tap Google Maps URL from the live origin (when known) to `target`. */
export function buildLiveGoogleMapsUrl(origin: GeoPoint | null, target: Spot): string {
  if (origin !== null) {
    return buildGoogleMapsUrl([target], origin).url;
  }
  return `https://www.google.com/maps/search/?api=1&query=${target.lat},${target.lng}`;
}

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

/** Maximum spot count solved to optimality with Held-Karp dynamic programming. */
const EXACT_TSP_MAX_SPOTS = 9;
/** Cost differences within this tolerance are treated as ties. */
const TIE_EPS = 1e-9;

interface OpenPathCandidate {
  cost: number;
  /** Input indices of the spots in visit order. */
  order: number[];
}

function compareTieIndex(spots: readonly Spot[], left: number, right: number): number {
  const leftSpot = spots[left];
  const rightSpot = spots[right];
  if (leftSpot && rightSpot && leftSpot.sortOrder !== rightSpot.sortOrder) {
    return leftSpot.sortOrder - rightSpot.sortOrder;
  }
  return left - right;
}

function compareCandidate(
  spots: readonly Spot[],
  left: OpenPathCandidate,
  right: OpenPathCandidate,
): number {
  if (left.cost < right.cost - TIE_EPS) {
    return -1;
  }
  if (left.cost > right.cost + TIE_EPS) {
    return 1;
  }
  const length = Math.min(left.order.length, right.order.length);
  for (let index = 0; index < length; index += 1) {
    const leftIndex = left.order[index];
    const rightIndex = right.order[index];
    if (leftIndex === undefined || rightIndex === undefined || leftIndex === rightIndex) {
      continue;
    }
    const diff = compareTieIndex(spots, leftIndex, rightIndex);
    if (diff !== 0) {
      return diff;
    }
  }
  return left.order.length - right.order.length;
}

function buildPointDistances(spots: readonly Spot[]): number[][] {
  const points = spots.map(toPoint);
  const distances: number[][] = Array.from({ length: spots.length }, () =>
    new Array<number>(spots.length).fill(0),
  );
  for (let i = 0; i < spots.length; i += 1) {
    for (let j = i + 1; j < spots.length; j += 1) {
      const first = points[i];
      const second = points[j];
      if (!first || !second) {
        continue;
      }
      const distance = haversineKm(first, second);
      const rowI = distances[i];
      const rowJ = distances[j];
      if (rowI) {
        rowI[j] = distance;
      }
      if (rowJ) {
        rowJ[i] = distance;
      }
    }
  }
  return distances;
}

/**
 * Exact open-path Travelling Salesman Problem via Held-Karp dynamic programming.
 * Starts from `base` (any spot may be first) or keeps `spots[0]` fixed when no
 * base is provided. Ties favour lower `sortOrder` then input index.
 */
function orderExactOpenTsp(spots: readonly Spot[], base: GeoPoint | null): OrderedRoute {
  const count = spots.length;
  const distances = buildPointDistances(spots);
  const fullMask = (1 << count) - 1;
  const states: Array<Array<OpenPathCandidate | null>> = Array.from(
    { length: 1 << count },
    () => new Array<OpenPathCandidate | null>(count).fill(null),
  );

  if (base) {
    const points = spots.map(toPoint);
    for (let index = 0; index < count; index += 1) {
      const point = points[index];
      if (!point) {
        continue;
      }
      const row = states[1 << index];
      if (row) {
        row[index] = { cost: haversineKm(base, point), order: [index] };
      }
    }
  } else {
    const row = states[1];
    if (row) {
      row[0] = { cost: 0, order: [0] };
    }
  }

  for (let mask = 1; mask <= fullMask; mask += 1) {
    for (let last = 0; last < count; last += 1) {
      if ((mask & (1 << last)) === 0) {
        continue;
      }
      const current = states[mask]?.[last];
      if (!current) {
        continue;
      }
      for (let next = 0; next < count; next += 1) {
        const bit = 1 << next;
        if ((mask & bit) !== 0) {
          continue;
        }
        const nextMask = mask | bit;
        const nextRow = states[nextMask];
        if (!nextRow) {
          continue;
        }
        const step = distances[last]?.[next] ?? 0;
        const candidate: OpenPathCandidate = {
          cost: current.cost + step,
          order: [...current.order, next],
        };
        const existing = nextRow[next];
        if (existing === null || existing === undefined || compareCandidate(spots, candidate, existing) < 0) {
          nextRow[next] = candidate;
        }
      }
    }
  }

  const finalRow = states[fullMask];
  let best: OpenPathCandidate | null = null;
  if (finalRow) {
    for (const candidate of finalRow) {
      if (candidate === null) {
        continue;
      }
      if (best === null || compareCandidate(spots, candidate, best) < 0) {
        best = candidate;
      }
    }
  }
  const ordered = best ? best.order.map((index) => spots[index]).filter((s): s is Spot => s !== undefined) : [];
  return computeLegs(ordered, base);
}

function orderGreedyNearestNeighbor(spots: readonly Spot[], base?: GeoPoint | null): Spot[] {
  if (spots.length === 0) {
    return [];
  }
  const remaining = spots.map((spot, index) => ({ spot, index }));
  const ordered: Spot[] = [];
  let cursor: GeoPoint;

  const seed = base ?? null;
  if (seed) {
    cursor = { lat: seed.lat, lng: seed.lng };
  } else {
    const first = remaining.shift();
    if (!first) {
      return [];
    }
    ordered.push(first.spot);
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
    cursor = { lat: next.spot.lat, lng: next.spot.lng };
  }

  return ordered;
}

/**
 * Deterministic 2-opt open-path refinement. Keeps index 0 fixed when no base
 * is present (matching the nearest-neighbour seed) and reverses `[i..j]`
 * whenever it shortens the path by more than `TIE_EPS`.
 */
function refineTwoOpt(ordered: readonly Spot[], base: GeoPoint | null): Spot[] {
  const count = ordered.length;
  if (count < 3) {
    return [...ordered];
  }
  const points = ordered.map(toPoint);
  const distances = buildPointDistances(ordered);
  const baseDistances = points.map((point) => (base ? haversineKm(base, point) : 0));
  const route = ordered.map((_, index) => index);
  const start = base ? 0 : 1;

  const distanceToSlot = (slot: number, target: number): number => {
    if (slot === 0) {
      return baseDistances[target] ?? 0;
    }
    const previous = route[slot - 1];
    if (previous === undefined) {
      return 0;
    }
    return distances[previous]?.[target] ?? 0;
  };

  let improved = true;
  while (improved) {
    improved = false;
    for (let i = start; i < count - 1; i += 1) {
      for (let j = i + 1; j < count; j += 1) {
        const first = route[i];
        const last = route[j];
        if (first === undefined || last === undefined) {
          continue;
        }
        const oldIn = distanceToSlot(i, first);
        const newIn = distanceToSlot(i, last);
        let oldOut = 0;
        let newOut = 0;
        const after = route[j + 1];
        if (j < count - 1 && after !== undefined) {
          oldOut = distances[last]?.[after] ?? 0;
          newOut = distances[first]?.[after] ?? 0;
        }
        const delta = newIn + newOut - (oldIn + oldOut);
        if (delta < -TIE_EPS) {
          let left = i;
          let right = j;
          while (left < right) {
            const temp = route[left];
            const swap = route[right];
            if (temp === undefined || swap === undefined) {
              break;
            }
            route[left] = swap;
            route[right] = temp;
            left += 1;
            right -= 1;
          }
          improved = true;
        }
      }
    }
  }

  return route.map((index) => ordered[index]).filter((spot): spot is Spot => spot !== undefined);
}

/**
 * Optimal route ordering: exact Held-Karp open-path TSP for small clusters
 * (<= 9 spots), otherwise greedy nearest-neighbour seeds refined with 2-opt.
 * Starts from `base` when provided, otherwise keeps `spots[0]` fixed first.
 */
export function orderRouteNearestNeighbor(
  spots: readonly Spot[],
  base?: GeoPoint | null,
): OrderedRoute {
  if (spots.length === 0) {
    return { spots: [], legKm: [], totalKm: 0 };
  }
  const seed = base ?? null;
  if (spots.length === 1) {
    return computeLegs(spots, seed);
  }
  if (spots.length <= EXACT_TSP_MAX_SPOTS) {
    return orderExactOpenTsp(spots, seed);
  }
  const greedy = orderGreedyNearestNeighbor(spots, seed);
  const refined = refineTwoOpt(greedy, seed);
  return computeLegs(refined, seed);
}

function tieBreak(spot: Spot, inputIndex: number): number {
  return spot.sortOrder * 1_000_000 + inputIndex;
}

/**
 * True only when a custom order can meaningfully override Nearest Neighbor:
 * the cluster has at least two spots, the custom order is non-empty, and at
 * least two of its unique IDs actually belong to the cluster.
 */
export function hasActiveCustomOrder(
  clusterSpotIds: readonly string[],
  customOrder?: readonly string[] | null,
): boolean {
  if (clusterSpotIds.length < 2) {
    return false;
  }
  if (!customOrder || customOrder.length === 0) {
    return false;
  }
  const present = new Set(clusterSpotIds);
  const seen = new Set<string>();
  let matches = 0;
  for (const id of customOrder) {
    if (seen.has(id) || !present.has(id)) {
      continue;
    }
    seen.add(id);
    matches += 1;
  }
  return matches >= 2;
}

function toPoint(spot: Spot): GeoPoint {
  return { lat: spot.lat, lng: spot.lng };
}

function computeLegs(ordered: readonly Spot[], base: GeoPoint | null): OrderedRoute {
  const legKm: number[] = [];
  let cursor: GeoPoint | null = base;
  for (const spot of ordered) {
    legKm.push(cursor ? roundTo(haversineKm(cursor, toPoint(spot)), 3) : 0);
    cursor = toPoint(spot);
  }
  const totalKm = legKm.reduce((sum, value) => sum + value, 0);
  return { spots: [...ordered], legKm, totalKm: roundTo(totalKm, 3) };
}

/**
 * Orders a cluster's spots using a manual custom order when one is active,
 * otherwise falling back to Nearest Neighbor. Spots not listed in the custom
 * order are appended via Nearest Neighbor from the last matched spot (or base).
 */
export function orderClusterSpots(
  spots: readonly Spot[],
  base?: GeoPoint | null,
  customOrder?: readonly string[] | null,
): OrderedRoute {
  if (!hasActiveCustomOrder(spots.map((spot) => spot.id), customOrder)) {
    return orderRouteNearestNeighbor(spots, base);
  }

  const byId = new Map(spots.map((spot) => [spot.id, spot]));
  const seen = new Set<string>();
  const matched: Spot[] = [];
  for (const id of customOrder ?? []) {
    if (seen.has(id)) {
      continue;
    }
    const spot = byId.get(id);
    if (!spot) {
      continue;
    }
    seen.add(id);
    matched.push(spot);
  }

  const matchedIds = new Set(matched.map((spot) => spot.id));
  const remaining = spots.filter((spot) => !matchedIds.has(spot.id));

  let ordered: Spot[];
  if (remaining.length > 0) {
    const lastMatched = matched[matched.length - 1];
    const anchor = lastMatched ? toPoint(lastMatched) : (base ?? null);
    const appended = orderRouteNearestNeighbor(remaining, anchor).spots;
    ordered = [...matched, ...appended];
  } else {
    ordered = matched;
  }

  return computeLegs(ordered, base ?? null);
}

/** Builds a Haversine-only route plan (the OSRM fallback). */
export function buildHaversineRoute(
  spots: readonly Spot[],
  base?: GeoPoint | null,
  customOrder?: readonly string[] | null,
): RoutePlan {
  const ordered = orderClusterSpots(spots, base, customOrder);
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

  const legGeometries: Array<Array<[number, number]>> = [];
  for (let index = 0; index < geometry.length - 1; index += 1) {
    const start = geometry[index];
    const end = geometry[index + 1];
    if (start && end) {
      legGeometries.push([start, end]);
    }
  }

  return {
    profile: 'driving',
    source: 'haversine',
    totalDistanceKm: roundTo(cumulativeKm, 2),
    totalDurationMin: Math.round((cumulativeKm / HAVERSINE_AVG_SPEED_KMH) * 60),
    geometry,
    legGeometries,
    steps,
  };
}

export interface GoogleMapsSpotTarget {
  name?: string | null;
  address?: string | null;
  lat: number;
  lng: number;
  isCustomName?: boolean;
}

export interface GoogleMapsUrlResult {
  url: string;
  waypointCount: number;
  warnings: MessageRef[];
}

const COORD_NAME_PATTERN = /^\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*$/;

function sanitizeMapsText(value: string | null | undefined): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.replace(/\|/g, ', ').replace(/\s+/g, ' ').trim();
}

function formatGoogleMapsSpotParam(spot: GoogleMapsSpotTarget): string {
  if (spot.isCustomName !== true) {
    const cleanName = sanitizeMapsText(spot.name);
    const cleanAddress = sanitizeMapsText(spot.address);
    if (
      cleanName.length > 0 &&
      cleanAddress.length > 0 &&
      !COORD_NAME_PATTERN.test(cleanName) &&
      !COORD_NAME_PATTERN.test(cleanAddress)
    ) {
      if (cleanAddress.toLocaleLowerCase().includes(cleanName.toLocaleLowerCase())) {
        return cleanAddress;
      }
      return `${cleanName}, ${cleanAddress}`;
    }
  }
  return `${formatCoord(spot.lat)},${formatCoord(spot.lng)}`;
}

/** Builds a Google Maps directions URL; flags oversized trips. */
export function buildGoogleMapsUrl(
  spots: readonly Spot[],
  base?: GeoPoint | null,
): GoogleMapsUrlResult {
  const entries: string[] = [];
  if (base) {
    entries.push(`${formatCoord(base.lat)},${formatCoord(base.lng)}`);
  }
  for (const spot of spots) {
    entries.push(formatGoogleMapsSpotParam(spot));
  }

  const waypointCount = entries.length;
  const warnings: MessageRef[] = [];
  if (waypointCount > MAX_GOOGLE_WAYPOINTS) {
    warnings.push(
      messageRef(MessageCode.ROUTE_WAYPOINTS_LIMIT, {
        count: waypointCount,
        max: MAX_GOOGLE_WAYPOINTS,
      }),
    );
  }

  if (entries.length === 0) {
    return { url: 'https://www.google.com/maps', waypointCount: 0, warnings };
  }

  const params = new URLSearchParams();
  params.set('api', '1');
  if (entries.length === 1) {
    params.set('destination', entries[0]!);
  } else {
    params.set('origin', entries[0]!);
    params.set('destination', entries[entries.length - 1]!);
    if (entries.length > 2) {
      params.set('waypoints', entries.slice(1, -1).join('|'));
    }
  }
  params.set('travelmode', 'driving');

  return {
    url: `https://www.google.com/maps/dir/?${params.toString()}`,
    waypointCount,
    warnings,
  };
}

/** Builds a Google Maps single-place URL using the Universal Link format. */
export function buildGoogleMapsSpotUrl(spot: GoogleMapsSpotTarget): string {
  return `https://www.google.com/maps/search/?${new URLSearchParams({
    api: '1',
    query: formatGoogleMapsSpotParam(spot),
  }).toString()}`;
}

function formatCoord(value: number): string {
  return String(roundTo(value, 6));
}

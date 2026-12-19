import {
  MessageCode,
  OUTLIER_CLUSTER_KEY,
  POI_DEFAULT_LIMIT,
  buildPhotonPoiUrl,
  haversineKm,
  processPhotonFeatures,
  quantizePoiBboxKey,
  type Cluster,
  type GeoPoint,
  type MapPoi,
  type PhotonResponse,
  type Spot,
} from '@travel-planner/shared';
import { ApiError } from './api';

export interface PoiBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

/**
 * Shrinks a viewport bounding box symmetrically around its centre so neither
 * the latitude nor the longitude span exceeds `maxSpanDeg`. Wide desktop
 * monitors at zoom 14 otherwise produce a span larger than the backend limit.
 */
export function clampPoiBbox(bounds: PoiBounds, maxSpanDeg = 0.14): PoiBounds {
  const latSpan = bounds.north - bounds.south;
  const lngSpan = bounds.east - bounds.west;
  if (latSpan <= maxSpanDeg && lngSpan <= maxSpanDeg) {
    return bounds;
  }

  const latCenter = (bounds.south + bounds.north) / 2;
  const lngCenter = (bounds.west + bounds.east) / 2;

  const latHalf = Math.min(latSpan, maxSpanDeg) / 2;
  const lngHalf = Math.min(lngSpan, maxSpanDeg) / 2;

  return {
    south: latCenter - latHalf,
    west: lngCenter - lngHalf,
    north: latCenter + latHalf,
    east: lngCenter + lngHalf,
  };
}

/** Excludes POIs that sit within `thresholdKm` of any existing trip spot. */
export function filterExistingPois(
  pois: readonly MapPoi[],
  spots: readonly Spot[],
  thresholdKm = 0.03,
): MapPoi[] {
  if (spots.length === 0) {
    return [...pois];
  }
  return pois.filter((poi) => {
    const point: GeoPoint = { lat: poi.lat, lng: poi.lng };
    return !spots.some(
      (spot) => haversineKm(point, { lat: spot.lat, lng: spot.lng }) <= thresholdKm,
    );
  });
}

interface NearestCluster {
  cluster: Cluster;
  distanceKm: number;
}

/**
 * Finds the closest cluster to `point`, measuring the minimum Haversine
 * distance to each cluster's spots (falling back to its centroid). Non-outlier
 * clusters are preferred; only when none exist is the outlier cluster used.
 */
export function findNearestCluster(
  point: GeoPoint,
  clusters: readonly Cluster[],
  spotById: ReadonlyMap<string, Spot>,
): NearestCluster | null {
  let bestAny: NearestCluster | null = null;
  let bestNonOutlier: NearestCluster | null = null;

  for (const cluster of clusters) {
    const distance = clusterDistance(cluster, point, spotById);
    if (distance === null) {
      continue;
    }
    if (bestAny === null || distance < bestAny.distanceKm) {
      bestAny = { cluster, distanceKm: distance };
    }
    if (
      cluster.key !== OUTLIER_CLUSTER_KEY &&
      (bestNonOutlier === null || distance < bestNonOutlier.distanceKm)
    ) {
      bestNonOutlier = { cluster, distanceKm: distance };
    }
  }

  return bestNonOutlier ?? bestAny;
}

function clusterDistance(
  cluster: Cluster,
  point: GeoPoint,
  spotById: ReadonlyMap<string, Spot>,
): number | null {
  let min = Number.POSITIVE_INFINITY;
  for (const spotId of cluster.spotIds) {
    const spot = spotById.get(spotId);
    if (!spot) {
      continue;
    }
    const distance = haversineKm(point, { lat: spot.lat, lng: spot.lng });
    if (distance < min) {
      min = distance;
    }
  }
  if (Number.isFinite(min)) {
    return min;
  }
  return cluster.centroid ? haversineKm(point, cluster.centroid) : null;
}

/* --------------------------------------------------- direct Photon fallback */

const POI_CLIENT_CACHE_TTL_MS = 10 * 60 * 1000;
const POI_CLIENT_CACHE_MAX_ENTRIES = 100;
const PHOTON_DIRECT_TIMEOUT_MS = 6_000;

/** How long a failed backend keeps the client on the direct-Photon fallback path. */
export const BACKEND_POI_COOLDOWN_MS = 5 * 60 * 1000;

interface PoiCacheEntry {
  value: MapPoi[];
  expiresAt: number;
}

const poiClientCache = new Map<string, PoiCacheEntry>();
let backendPoiCooldownUntil = 0;

function readClientCache(key: string): MapPoi[] | undefined {
  const entry = poiClientCache.get(key);
  if (!entry) {
    return undefined;
  }
  if (entry.expiresAt <= Date.now()) {
    poiClientCache.delete(key);
    return undefined;
  }
  return entry.value;
}

function writeClientCache(key: string, value: MapPoi[]): void {
  poiClientCache.delete(key);
  if (poiClientCache.size >= POI_CLIENT_CACHE_MAX_ENTRIES) {
    const oldest = poiClientCache.keys().next().value;
    if (oldest !== undefined) {
      poiClientCache.delete(oldest);
    }
  }
  poiClientCache.set(key, {
    value,
    expiresAt: Date.now() + POI_CLIENT_CACHE_TTL_MS,
  });
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

/** True when the backend rejected the POI request with a "service unavailable" style error. */
export function isBackendPoiUnavailableError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.status === 503 || error.message === MessageCode.GEO_POI_UNAVAILABLE)
  );
}

function resolveDirectSignal(signal?: AbortSignal): AbortSignal | undefined {
  const any = AbortSignal.any;
  const timeout = AbortSignal.timeout;
  if (typeof any !== 'function' || typeof timeout !== 'function') {
    return signal;
  }
  return any(signal ? [signal, timeout(PHOTON_DIRECT_TIMEOUT_MS)] : [timeout(PHOTON_DIRECT_TIMEOUT_MS)]);
}

/**
 * Fetches POIs straight from Photon Reverse, bypassing the backend. Results are
 * cached client-side by quantized bbox for 10 minutes.
 */
export async function fetchPhotonPoisDirect(
  bounds: PoiBounds,
  signal?: AbortSignal,
  limit = POI_DEFAULT_LIMIT,
  fetchImpl?: typeof fetch,
): Promise<MapPoi[]> {
  const cacheKey = quantizePoiBboxKey(bounds.south, bounds.west, bounds.north, bounds.east, limit);
  const cached = readClientCache(cacheKey);
  if (cached) {
    return cached;
  }

  const url = buildPhotonPoiUrl(bounds.south, bounds.west, bounds.north, bounds.east);
  const init: RequestInit = {
    headers: { Accept: 'application/json' },
    signal: resolveDirectSignal(signal),
  };
  const response = await (fetchImpl ? fetchImpl(url, init) : fetch(url, init));
  if (!response.ok) {
    throw new ApiError(response.status, MessageCode.GEO_POI_UNAVAILABLE);
  }

  const payload = (await response.json()) as PhotonResponse;
  const pois = processPhotonFeatures(
    payload.features ?? [],
    bounds.south,
    bounds.west,
    bounds.north,
    bounds.east,
    limit,
  );
  writeClientCache(cacheKey, pois);
  return pois;
}

/**
 * Loads POIs through the backend, transparently falling back to a direct Photon
 * call when the backend is unavailable. Once the backend fails it is put on a
 * 5-minute cooldown so the fallback is used immediately on subsequent requests.
 */
export async function loadPoisWithFallback(
  bounds: PoiBounds,
  fetchFromApi: () => Promise<MapPoi[]>,
  signal?: AbortSignal,
  limit = POI_DEFAULT_LIMIT,
  fetchImpl?: typeof fetch,
): Promise<MapPoi[]> {
  if (backendPoiCooldownUntil > Date.now()) {
    try {
      return await fetchPhotonPoisDirect(bounds, signal, limit, fetchImpl);
    } catch (error: unknown) {
      if (isAbortError(error)) {
        throw error;
      }
      backendPoiCooldownUntil = 0;
      return await fetchFromApi();
    }
  }

  try {
    return await fetchFromApi();
  } catch (error: unknown) {
    if (!isBackendPoiUnavailableError(error)) {
      throw error;
    }
    try {
      const direct = await fetchPhotonPoisDirect(bounds, signal, limit, fetchImpl);
      backendPoiCooldownUntil = Date.now() + BACKEND_POI_COOLDOWN_MS;
      return direct;
    } catch (fallbackError: unknown) {
      if (isAbortError(fallbackError)) {
        throw fallbackError;
      }
      throw error;
    }
  }
}

/** Clears the client POI cache and the backend cooldown (used by unit tests). */
export function resetPoiFallbackState(): void {
  poiClientCache.clear();
  backendPoiCooldownUntil = 0;
}

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MessageCode,
  OUTLIER_CLUSTER_KEY,
  SpotCategory,
  type Cluster,
  type MapPoi,
  type Spot,
} from '@travel-planner/shared';
import { ApiError } from './api';
import {
  clampPoiBbox,
  fetchPhotonPoisDirect,
  filterExistingPois,
  findNearestCluster,
  isBackendPoiUnavailableError,
  loadPoisWithFallback,
  resetPoiFallbackState,
} from './poi';

function poi(overrides: Partial<MapPoi> & { name: string; lat: number; lng: number }): MapPoi {
  return {
    id: overrides.id ?? overrides.name,
    name: overrides.name,
    lat: overrides.lat,
    lng: overrides.lng,
    category: overrides.category ?? SpotCategory.FOOD,
    osmTag: overrides.osmTag ?? 'amenity=restaurant',
    address: overrides.address ?? null,
  };
}

function spot(id: string, lat: number, lng: number): Spot {
  return {
    id,
    tripId: 't1',
    name: `Spot ${id}`,
    lat,
    lng,
    category: SpotCategory.FOOD,
    sortOrder: 0,
  };
}

function cluster(key: string, spotIds: string[], centroid: { lat: number; lng: number } | null): Cluster {
  return { key, name: key, spotIds, centroid };
}

describe('clampPoiBbox', () => {
  it('leaves a small bbox unchanged', () => {
    const bounds = { south: 11.9, west: 108.4, north: 11.95, east: 108.45 };
    expect(clampPoiBbox(bounds)).toEqual(bounds);
  });

  it('shrinks an oversized bbox symmetrically around its centre', () => {
    const bounds = { south: 11.0, west: 108.0, north: 12.0, east: 109.0 };
    const clamped = clampPoiBbox(bounds);

    expect(clamped.north - clamped.south).toBeCloseTo(0.14);
    expect(clamped.east - clamped.west).toBeCloseTo(0.14);
    expect((clamped.south + clamped.north) / 2).toBeCloseTo(11.5);
    expect((clamped.west + clamped.east) / 2).toBeCloseTo(108.5);
  });

  it('clamps each axis independently', () => {
    const bounds = { south: 11.0, west: 108.4, north: 12.0, east: 108.45 };
    const clamped = clampPoiBbox(bounds);

    expect(clamped.north - clamped.south).toBeCloseTo(0.14);
    expect(clamped.east - clamped.west).toBeCloseTo(0.05);
  });
});

describe('filterExistingPois', () => {
  it('returns all POIs when the trip has no spots', () => {
    const pois = [poi({ name: 'A', lat: 11.9, lng: 108.4 })];
    expect(filterExistingPois(pois, [])).toEqual(pois);
  });

  it('excludes POIs within the threshold of an existing spot', () => {
    const existing = spot('s1', 11.9, 108.4);
    const nearby = poi({ name: 'nearby', lat: 11.9001, lng: 108.4001 });
    const far = poi({ name: 'far', lat: 11.95, lng: 108.45 });

    const result = filterExistingPois([nearby, far], [existing]);

    expect(result.map((entry) => entry.name)).toEqual(['far']);
  });

  it('does not mutate the input array', () => {
    const pois = [poi({ name: 'A', lat: 11.9, lng: 108.4 })];
    const result = filterExistingPois(pois, []);
    expect(result).not.toBe(pois);
  });
});

describe('findNearestCluster', () => {
  const spotById = new Map<string, Spot>([
    ['a', spot('a', 11.94, 108.44)],
    ['b', spot('b', 11.96, 108.46)],
    ['o', spot('o', 11.99, 108.49)],
  ]);

  it('prefers the nearest non-outlier cluster over a closer outlier', () => {
    const clusters: Cluster[] = [
      cluster('cluster-1', ['a'], null),
      cluster(OUTLIER_CLUSTER_KEY, ['o'], null),
    ];

    const result = findNearestCluster({ lat: 11.9, lng: 108.4 }, clusters, spotById);

    expect(result?.cluster.key).toBe('cluster-1');
    expect(result?.distanceKm).toBeGreaterThan(0);
  });

  it('falls back to the outlier cluster when it is the only non-empty cluster', () => {
    const clusters: Cluster[] = [cluster(OUTLIER_CLUSTER_KEY, ['o'], null)];

    const result = findNearestCluster({ lat: 11.9, lng: 108.4 }, clusters, spotById);

    expect(result?.cluster.key).toBe(OUTLIER_CLUSTER_KEY);
  });

  it('uses the centroid when a cluster has no resolvable spots', () => {
    const clusters: Cluster[] = [
      cluster('cluster-1', ['missing'], { lat: 11.94, lng: 108.44 }),
    ];

    const result = findNearestCluster({ lat: 11.94, lng: 108.44 }, clusters, spotById);

    expect(result?.cluster.key).toBe('cluster-1');
    expect(result?.distanceKm).toBeCloseTo(0);
  });

  it('returns null for an empty trip', () => {
    expect(findNearestCluster({ lat: 11.9, lng: 108.4 }, [], spotById)).toBeNull();
  });

  it('picks the closer of two non-outlier clusters', () => {
    const clusters: Cluster[] = [
      cluster('cluster-1', ['a'], null),
      cluster('cluster-2', ['b'], null),
    ];

    const result = findNearestCluster({ lat: 11.95, lng: 108.45 }, clusters, spotById);

    expect(result?.cluster.key).toBe('cluster-2');
  });
});

const BOUNDS = { south: 11.93, west: 108.42, north: 11.94, east: 108.43 };

function photonFeature(
  osmId: string,
  name: string,
  lng: number,
  lat: number,
  osmKey: string,
  osmValue: string,
): Record<string, unknown> {
  return {
    geometry: { type: 'Point', coordinates: [lng, lat] },
    properties: { osm_type: 'N', osm_id: osmId, name, osm_key: osmKey, osm_value: osmValue },
  };
}

function directResponse(features: unknown[]): Response {
  return new Response(JSON.stringify({ features }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function directFetch(features: unknown[]): { fetchImpl: typeof fetch; calls: ReturnType<typeof vi.fn> } {
  const calls = vi.fn(async () => directResponse(features));
  return { fetchImpl: calls as unknown as typeof fetch, calls };
}

describe('isBackendPoiUnavailableError', () => {
  it('detects 503 and GEO_POI_UNAVAILABLE ApiErrors only', () => {
    expect(isBackendPoiUnavailableError(new ApiError(503, 'boom'))).toBe(true);
    expect(isBackendPoiUnavailableError(new ApiError(200, MessageCode.GEO_POI_UNAVAILABLE))).toBe(true);
    expect(isBackendPoiUnavailableError(new ApiError(401, 'nope'))).toBe(false);
    expect(isBackendPoiUnavailableError(new ApiError(400, 'nope'))).toBe(false);
    expect(isBackendPoiUnavailableError(new Error('nope'))).toBe(false);
  });
});

describe('fetchPhotonPoisDirect', () => {
  it('caches the quantized bbox so a repeated call skips the network', async () => {
    const { fetchImpl, calls } = directFetch([
      photonFeature('1', 'Quán', 108.425, 11.935, 'amenity', 'restaurant'),
    ]);

    const first = await fetchPhotonPoisDirect(BOUNDS, undefined, 60, fetchImpl);
    const second = await fetchPhotonPoisDirect(BOUNDS, undefined, 60, fetchImpl);

    expect(first).toEqual(second);
    expect(calls).toHaveBeenCalledTimes(1);
  });
});

describe('loadPoisWithFallback', () => {
  beforeEach(() => {
    resetPoiFallbackState();
  });

  it('returns backend POIs without calling direct Photon', async () => {
    const backendPois: MapPoi[] = [poi({ name: 'A', lat: 11.935, lng: 108.425 })];
    const backend = vi.fn().mockResolvedValue(backendPois);
    const { fetchImpl, calls } = directFetch([]);

    const result = await loadPoisWithFallback(BOUNDS, backend, undefined, 60, fetchImpl);

    expect(result).toEqual(backendPois);
    expect(backend).toHaveBeenCalledTimes(1);
    expect(calls).not.toHaveBeenCalled();
  });

  it('falls back to direct Photon, caches the bbox, and cools down the backend', async () => {
    const backend = vi.fn().mockRejectedValue(new ApiError(503, MessageCode.GEO_POI_UNAVAILABLE));
    const { fetchImpl, calls } = directFetch([
      photonFeature('1', 'Quán', 108.425, 11.935, 'amenity', 'restaurant'),
    ]);

    const first = await loadPoisWithFallback(BOUNDS, backend, undefined, 60, fetchImpl);
    expect(first).toHaveLength(1);

    const second = await loadPoisWithFallback(BOUNDS, backend, undefined, 60, fetchImpl);
    expect(second).toEqual(first);

    expect(backend).toHaveBeenCalledTimes(1);
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it('rethrows a 401 or 400 without triggering Photon fallback', async () => {
    const unauthorized = vi.fn().mockRejectedValue(new ApiError(401, MessageCode.HTTP_UNAUTHORIZED));
    const { fetchImpl, calls } = directFetch([]);

    await expect(
      loadPoisWithFallback(BOUNDS, unauthorized, undefined, 60, fetchImpl),
    ).rejects.toMatchObject({ status: 401 });

    const badRequest = vi.fn().mockRejectedValue(new ApiError(400, MessageCode.HTTP_BAD_REQUEST));
    await expect(
      loadPoisWithFallback(BOUNDS, badRequest, undefined, 60, fetchImpl),
    ).rejects.toMatchObject({ status: 400 });

    expect(calls).not.toHaveBeenCalled();
  });

  it('rethrows the original 503 when direct Photon also fails without setting cooldown', async () => {
    const backendError = new ApiError(503, MessageCode.GEO_POI_UNAVAILABLE);
    const recoveredPois: MapPoi[] = [poi({ name: 'Recovered', lat: 12.035, lng: 108.525 })];
    const backend = vi
      .fn()
      .mockRejectedValueOnce(backendError)
      .mockResolvedValueOnce(recoveredPois);
    const fetchImpl = vi.fn(async () => {
      throw new Error('photon down');
    }) as unknown as typeof fetch;

    const error = await loadPoisWithFallback(BOUNDS, backend, undefined, 60, fetchImpl).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBe(backendError);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(503);
    expect((error as ApiError).message).toBe(MessageCode.GEO_POI_UNAVAILABLE);

    const bounds2 = { south: 12.03, west: 108.52, north: 12.04, east: 108.53 };
    const next = await loadPoisWithFallback(bounds2, backend, undefined, 60, fetchImpl);
    expect(next).toEqual(recoveredPois);
    expect(backend).toHaveBeenCalledTimes(2);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('clears cooldown and retries backend when direct Photon fails during cooldown', async () => {
    const bounds2 = { south: 12.03, west: 108.52, north: 12.04, east: 108.53 };
    const recoveredPois: MapPoi[] = [poi({ name: 'From Backend', lat: 12.035, lng: 108.525 })];
    const backend = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(503, MessageCode.GEO_POI_UNAVAILABLE))
      .mockResolvedValueOnce(recoveredPois)
      .mockResolvedValueOnce(recoveredPois);
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        directResponse([photonFeature('1', 'Quán', 108.425, 11.935, 'amenity', 'restaurant')]),
      )
      .mockRejectedValueOnce(new Error('photon down')) as unknown as typeof fetch;

    const first = await loadPoisWithFallback(BOUNDS, backend, undefined, 60, fetchImpl);
    expect(first).toHaveLength(1);

    const second = await loadPoisWithFallback(bounds2, backend, undefined, 60, fetchImpl);
    expect(second).toEqual(recoveredPois);

    const bounds3 = { south: 12.13, west: 108.62, north: 12.14, east: 108.63 };
    const third = await loadPoisWithFallback(bounds3, backend, undefined, 60, fetchImpl);
    expect(third).toEqual(recoveredPois);
    expect(backend).toHaveBeenCalledTimes(3);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

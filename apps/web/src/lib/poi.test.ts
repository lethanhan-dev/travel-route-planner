import { describe, expect, it } from 'vitest';
import {
  OUTLIER_CLUSTER_KEY,
  SpotCategory,
  type Cluster,
  type MapPoi,
  type Spot,
} from '@travel-planner/shared';
import { clampPoiBbox, filterExistingPois, findNearestCluster } from './poi';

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

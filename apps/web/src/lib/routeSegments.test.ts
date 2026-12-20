import { describe, expect, it } from 'vitest';
import type { Cluster, RoutePlan, Spot } from '@travel-planner/shared';
import { buildClusterLegSegments, resolveSpotRouteFocus } from './routeSegments';

const BASE = { lat: 11.9404, lng: 108.4583 };

function makeSpot(id: string, lat: number, lng: number): Spot {
  return {
    id,
    tripId: 'trip-1',
    name: id,
    lat,
    lng,
    category: 'landmark',
    sortOrder: 0,
  };
}

function makeRoute(overrides: Partial<RoutePlan>): RoutePlan {
  return {
    profile: 'driving',
    source: 'haversine',
    totalDistanceKm: 1,
    totalDurationMin: 2,
    geometry: [],
    steps: [],
    ...overrides,
  };
}

describe('buildClusterLegSegments', () => {
  it('returns empty array when there are no transitions (no base, 0 or 1 spot)', () => {
    expect(buildClusterLegSegments(null, null, [])).toEqual([]);
    expect(buildClusterLegSegments(null, null, [makeSpot('a', 1, 2)])).toEqual([]);
  });

  it('returns empty array when base is present but there are no spots', () => {
    expect(buildClusterLegSegments(null, BASE, [])).toEqual([]);
  });

  it('uses route legGeometries when present with expected length (with base)', () => {
    const a = makeSpot('a', 11.95, 108.46);
    const b = makeSpot('b', 11.96, 108.47);
    const route = makeRoute({
      source: 'osrm',
      legGeometries: [
        [
          [BASE.lat, BASE.lng],
          [11.945, 108.459],
          [a.lat, a.lng],
        ],
        [
          [a.lat, a.lng],
          [b.lat, b.lng],
        ],
      ],
    });

    const segments = buildClusterLegSegments(route, BASE, [a, b]);

    expect(segments).toEqual([
      {
        legIndex: 0,
        fromSpotId: 'base',
        toSpotId: 'a',
        positions: [
          [BASE.lat, BASE.lng],
          [11.945, 108.459],
          [a.lat, a.lng],
        ],
      },
      {
        legIndex: 1,
        fromSpotId: 'a',
        toSpotId: 'b',
        positions: [
          [a.lat, a.lng],
          [b.lat, b.lng],
        ],
      },
    ]);
  });

  it('uses route legGeometries when present with expected length (without base)', () => {
    const a = makeSpot('a', 11.95, 108.46);
    const b = makeSpot('b', 11.96, 108.47);
    const c = makeSpot('c', 11.97, 108.48);
    const route = makeRoute({
      source: 'osrm',
      legGeometries: [
        [
          [a.lat, a.lng],
          [b.lat, b.lng],
        ],
        [
          [b.lat, b.lng],
          [11.965, 108.475],
          [c.lat, c.lng],
        ],
      ],
    });

    const segments = buildClusterLegSegments(route, null, [a, b, c]);

    expect(segments).toEqual([
      {
        legIndex: 0,
        fromSpotId: 'a',
        toSpotId: 'b',
        positions: [
          [a.lat, a.lng],
          [b.lat, b.lng],
        ],
      },
      {
        legIndex: 1,
        fromSpotId: 'b',
        toSpotId: 'c',
        positions: [
          [b.lat, b.lng],
          [11.965, 108.475],
          [c.lat, c.lng],
        ],
      },
    ]);
  });

  it('returns null for OSRM route without usable legGeometries so merged polyline can be used', () => {
    const a = makeSpot('a', 11.95, 108.46);
    const b = makeSpot('b', 11.96, 108.47);
    const route = makeRoute({
      source: 'osrm',
      geometry: [
        [a.lat, a.lng],
        [11.955, 108.465],
        [b.lat, b.lng],
      ],
    });

    expect(buildClusterLegSegments(route, null, [a, b])).toBeNull();
  });

  it('returns null for OSRM route when legGeometries length mismatches', () => {
    const a = makeSpot('a', 11.95, 108.46);
    const b = makeSpot('b', 11.96, 108.47);
    const route = makeRoute({
      source: 'osrm',
      geometry: [
        [a.lat, a.lng],
        [b.lat, b.lng],
      ],
      legGeometries: [
        [
          [a.lat, a.lng],
          [b.lat, b.lng],
        ],
        [
          [b.lat, b.lng],
          [a.lat, a.lng],
        ],
      ],
    });

    expect(buildClusterLegSegments(route, null, [a, b])).toBeNull();
  });

  it('returns null for OSRM route when any leg has fewer than 2 points', () => {
    const a = makeSpot('a', 11.95, 108.46);
    const b = makeSpot('b', 11.96, 108.47);
    const route = makeRoute({
      source: 'osrm',
      geometry: [
        [a.lat, a.lng],
        [b.lat, b.lng],
      ],
      legGeometries: [[[a.lat, a.lng]]],
    });

    expect(buildClusterLegSegments(route, null, [a, b])).toBeNull();
  });

  it('builds straight 2-point segments when there is no route (with base)', () => {
    const a = makeSpot('a', 11.95, 108.46);
    const b = makeSpot('b', 11.96, 108.47);

    expect(buildClusterLegSegments(null, BASE, [a, b])).toEqual([
      {
        legIndex: 0,
        fromSpotId: 'base',
        toSpotId: 'a',
        positions: [
          [BASE.lat, BASE.lng],
          [a.lat, a.lng],
        ],
      },
      {
        legIndex: 1,
        fromSpotId: 'a',
        toSpotId: 'b',
        positions: [
          [a.lat, a.lng],
          [b.lat, b.lng],
        ],
      },
    ]);
  });

  it('builds straight 2-point segments when there is no route (without base)', () => {
    const a = makeSpot('a', 11.95, 108.46);
    const b = makeSpot('b', 11.96, 108.47);
    const c = makeSpot('c', 11.97, 108.48);

    expect(buildClusterLegSegments(null, null, [a, b, c])).toEqual([
      {
        legIndex: 0,
        fromSpotId: 'a',
        toSpotId: 'b',
        positions: [
          [a.lat, a.lng],
          [b.lat, b.lng],
        ],
      },
      {
        legIndex: 1,
        fromSpotId: 'b',
        toSpotId: 'c',
        positions: [
          [b.lat, b.lng],
          [c.lat, c.lng],
        ],
      },
    ]);
  });

  it('falls back to straight segments for a non-OSRM route without legGeometries', () => {
    const a = makeSpot('a', 11.95, 108.46);
    const b = makeSpot('b', 11.96, 108.47);
    const route = makeRoute({
      source: 'haversine',
      geometry: [
        [a.lat, a.lng],
        [b.lat, b.lng],
      ],
    });

    expect(buildClusterLegSegments(route, null, [a, b])).toEqual([
      {
        legIndex: 0,
        fromSpotId: 'a',
        toSpotId: 'b',
        positions: [
          [a.lat, a.lng],
          [b.lat, b.lng],
        ],
      },
    ]);
  });
});

describe('resolveSpotRouteFocus', () => {
  const a = makeSpot('a', 11.95, 108.46);
  const b = makeSpot('b', 11.96, 108.47);
  const c = makeSpot('c', 11.97, 108.48);
  const cluster: Cluster = {
    key: 'cluster-1',
    name: 'Cluster 1',
    spotIds: ['a', 'b', 'c'],
    centroid: { lat: 11.96, lng: 108.47 },
  };
  const orderedByCluster = new Map<string, readonly Spot[]>([['cluster-1', [a, b, c]]]);

  it('returns null when selectedSpotId is null', () => {
    expect(resolveSpotRouteFocus(null, [cluster], orderedByCluster, BASE)).toBeNull();
  });

  it('returns null when selected spot is not in any visible cluster', () => {
    expect(resolveSpotRouteFocus('missing', [cluster], orderedByCluster, BASE)).toBeNull();
  });

  it('skips clusters without an ordered entry', () => {
    const clusters: Cluster[] = [
      { key: 'empty', name: 'Empty', spotIds: ['a'], centroid: null },
      cluster,
    ];
    const result = resolveSpotRouteFocus('b', clusters, new Map([['cluster-1', [a, b, c]]]), BASE);
    expect(result?.clusterKey).toBe('cluster-1');
  });

  it('highlights Base -> first spot when base exists and first spot is selected', () => {
    const result = resolveSpotRouteFocus('a', [cluster], orderedByCluster, BASE);

    expect(result).toEqual({
      spotId: 'a',
      clusterKey: 'cluster-1',
      highlightedLegIndex: 0,
      vividSpotIds: new Set(['a']),
      highlightBase: true,
    });
  });

  it('highlights previous spot -> selected spot when base exists and a later spot is selected', () => {
    const result = resolveSpotRouteFocus('c', [cluster], orderedByCluster, BASE);

    expect(result).toEqual({
      spotId: 'c',
      clusterKey: 'cluster-1',
      highlightedLegIndex: 2,
      vividSpotIds: new Set(['b', 'c']),
      highlightBase: false,
    });
  });

  it('highlights previous spot -> selected spot when no base and selected is not first', () => {
    const result = resolveSpotRouteFocus('b', [cluster], orderedByCluster, null);

    expect(result).toEqual({
      spotId: 'b',
      clusterKey: 'cluster-1',
      highlightedLegIndex: 0,
      vividSpotIds: new Set(['a', 'b']),
      highlightBase: false,
    });
  });

  it('falls back to outgoing first leg when no base and first spot is selected in a multi-spot cluster', () => {
    const result = resolveSpotRouteFocus('a', [cluster], orderedByCluster, null);

    expect(result).toEqual({
      spotId: 'a',
      clusterKey: 'cluster-1',
      highlightedLegIndex: 0,
      vividSpotIds: new Set(['a', 'b']),
      highlightBase: false,
    });
  });

  it('returns a no-leg focus when no base and cluster has a single spot', () => {
    const singleCluster: Cluster = {
      key: 'cluster-solo',
      name: 'Solo',
      spotIds: ['a'],
      centroid: { lat: a.lat, lng: a.lng },
    };
    const result = resolveSpotRouteFocus('a', [singleCluster], new Map([['cluster-solo', [a]]]), null);

    expect(result).toEqual({
      spotId: 'a',
      clusterKey: 'cluster-solo',
      highlightedLegIndex: null,
      vividSpotIds: new Set(['a']),
      highlightBase: false,
    });
  });

  it('finds the selected spot in the matching visible cluster', () => {
    const otherCluster: Cluster = {
      key: 'cluster-2',
      name: 'Cluster 2',
      spotIds: ['x'],
      centroid: null,
    };
    const x = makeSpot('x', 12, 109);
    const map = new Map<string, readonly Spot[]>([
      ['cluster-2', [x]],
      ['cluster-1', [a, b, c]],
    ]);

    const result = resolveSpotRouteFocus('b', [otherCluster, cluster], map, BASE);

    expect(result?.clusterKey).toBe('cluster-1');
    expect(result?.spotId).toBe('b');
  });
});

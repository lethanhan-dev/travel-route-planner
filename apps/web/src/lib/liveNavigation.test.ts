import {
  SpotCategory,
  buildGoogleMapsUrl,
  haversineKm,
  type GeoPoint,
  type RoutePlan,
  type Spot,
} from '@travel-planner/shared';
import { describe, expect, it } from 'vitest';
import {
  buildLiveGoogleMapsUrl,
  estimateRemainingMetrics,
  findNextUnvisitedSpot,
  pointToPolylineDistanceKm,
  shouldReroute,
} from './liveNavigation';

function makeSpot(id: string, overrides: Partial<Spot> = {}): Spot {
  return {
    id,
    tripId: 'trip-1',
    name: `Spot ${id}`,
    lat: 10,
    lng: 106,
    category: SpotCategory.LANDMARK,
    sortOrder: 0,
    ...overrides,
  };
}

function makeRoute(overrides: Partial<RoutePlan> = {}): RoutePlan {
  return {
    profile: 'driving',
    source: 'osrm',
    totalDistanceKm: 2.224,
    totalDurationMin: 10,
    geometry: [
      [0, 0],
      [0, 0.01],
      [0, 0.02],
    ],
    steps: [],
    ...overrides,
  };
}

describe('pointToPolylineDistanceKm', () => {
  it('returns Infinity for polylines with fewer than two points', () => {
    const point: GeoPoint = { lat: 10, lng: 106 };
    expect(pointToPolylineDistanceKm(point, [])).toBe(Number.POSITIVE_INFINITY);
    expect(pointToPolylineDistanceKm(point, [[10, 106]])).toBe(Number.POSITIVE_INFINITY);
  });

  it('returns approximately zero for a point on a segment', () => {
    const point: GeoPoint = { lat: 10, lng: 106.005 };
    const distance = pointToPolylineDistanceKm(point, [
      [10, 106],
      [10, 106.01],
    ]);
    expect(distance).toBeLessThan(1e-6);
  });

  it('projects a point perpendicularly onto the closest segment', () => {
    const point: GeoPoint = { lat: 10.001, lng: 106.005 };
    const projected: GeoPoint = { lat: 10, lng: 106.005 };
    const distance = pointToPolylineDistanceKm(point, [
      [10, 106],
      [10, 106.01],
    ]);
    expect(distance).toBeCloseTo(haversineKm(point, projected), 4);
  });

  it('clamps projections to segment endpoints', () => {
    const point: GeoPoint = { lat: 0, lng: 0.01 };
    const endpoint: GeoPoint = { lat: 0, lng: 0.001 };
    const distance = pointToPolylineDistanceKm(point, [
      [0, 0],
      [0, 0.001],
    ]);
    expect(distance).toBeCloseTo(haversineKm(point, endpoint), 4);
  });

  it('returns the minimum distance across all segments', () => {
    const point: GeoPoint = { lat: 0.001, lng: 1.002 };
    const nearest: GeoPoint = { lat: 0.001, lng: 1 };
    const distance = pointToPolylineDistanceKm(point, [
      [0, 0],
      [0, 1],
      [1, 1],
    ]);
    expect(distance).toBeCloseTo(haversineKm(point, nearest), 4);
  });
});

describe('shouldReroute', () => {
  const current: GeoPoint = { lat: 10.001, lng: 106.0 };
  const target: GeoPoint = { lat: 10.001, lng: 106.01 };
  const now = 100_000;

  it('returns false when the current position is within 25m of the target', () => {
    const near: GeoPoint = { lat: 10.0001, lng: 106.0 };
    expect(
      shouldReroute({
        current: near,
        target: { lat: 10.0, lng: 106.0 },
        route: null,
        lastRerouteAt: 0,
        now,
      }),
    ).toBe(false);
  });

  it('allows an initial null route and enforces a short null-route cooldown', () => {
    expect(
      shouldReroute({ current, target, route: null, lastRerouteAt: 0, now }),
    ).toBe(true);
    expect(
      shouldReroute({ current, target, route: null, lastRerouteAt: now - 2_999, now }),
    ).toBe(false);
    expect(
      shouldReroute({ current, target, route: null, lastRerouteAt: now - 3_000, now }),
    ).toBe(true);
  });

  it('does not reroute while the 15s cooldown is active', () => {
    const route = makeRoute({
      geometry: [
        [10, 106],
        [10, 106.01],
      ],
    });
    expect(
      shouldReroute({
        current: { lat: 10.01, lng: 106.0 },
        target,
        route,
        lastRerouteAt: now - 14_999,
        now,
      }),
    ).toBe(false);
  });

  it('returns false when the current position is on the OSRM route', () => {
    const onRouteCurrent: GeoPoint = { lat: 10.0005, lng: 106.003 };
    const route = makeRoute({
      geometry: [
        [10, 106],
        [10, 106.01],
      ],
    });
    expect(
      shouldReroute({
        current: onRouteCurrent,
        target,
        route,
        lastRerouteAt: now - 15_000,
        now,
      }),
    ).toBe(false);
  });

  it('returns true when the current position is off the OSRM route', () => {
    const route = makeRoute({
      geometry: [
        [10, 106],
        [10, 106.01],
      ],
    });
    expect(
      shouldReroute({
        current: { lat: 10.002, lng: 106.003 },
        target,
        route,
        lastRerouteAt: now - 15_000,
        now,
      }),
    ).toBe(true);
  });

  it('honors custom off-route threshold and cooldown options', () => {
    const route = makeRoute({
      geometry: [
        [10, 106],
        [10, 106.01],
      ],
    });
    expect(
      shouldReroute({
        current: { lat: 10.001, lng: 106.003 },
        target,
        route,
        lastRerouteAt: now - 15_000,
        now,
        offRouteThresholdKm: 0.2,
      }),
    ).toBe(false);
    expect(
      shouldReroute({
        current: { lat: 10.001, lng: 106.003 },
        target,
        route,
        lastRerouteAt: now - 5_000,
        now,
        cooldownMs: 2_000,
      }),
    ).toBe(true);
  });

  it('returns true for non-OSRM routes or OSRM routes without a polyline', () => {
    expect(
      shouldReroute({
        current,
        target,
        route: makeRoute({ source: 'haversine' }),
        lastRerouteAt: now - 15_000,
        now,
      }),
    ).toBe(true);
    expect(
      shouldReroute({
        current,
        target,
        route: makeRoute({ geometry: [[10, 106]] }),
        lastRerouteAt: now - 15_000,
        now,
      }),
    ).toBe(true);
  });
});

describe('estimateRemainingMetrics', () => {
  it('measures remaining OSRM distance from the nearest projection to the route end', () => {
    const route = makeRoute();
    const current: GeoPoint = { lat: 0, lng: 0.005 };
    const metrics = estimateRemainingMetrics(current, { lat: 0, lng: 0.02 }, route);

    const firstHalf = haversineKm({ lat: 0, lng: 0.005 }, { lat: 0, lng: 0.01 });
    const secondSegment = haversineKm({ lat: 0, lng: 0.01 }, { lat: 0, lng: 0.02 });
    const expectedKm = firstHalf + secondSegment;

    expect(metrics.isEstimated).toBe(false);
    expect(metrics.distanceKm).toBeCloseTo(expectedKm, 4);
    expect(metrics.durationMin).toBeCloseTo(10 * (expectedKm / route.totalDistanceKm), 4);
  });

  it('returns zero remaining metrics when at the route destination', () => {
    const route = makeRoute();
    const metrics = estimateRemainingMetrics({ lat: 0, lng: 0.03 }, { lat: 0, lng: 0.02 }, route);
    expect(metrics.isEstimated).toBe(false);
    expect(metrics.distanceKm).toBeCloseTo(0, 6);
    expect(metrics.durationMin).toBeCloseTo(0, 6);
  });

  it('uses the Haversine estimator when the OSRM route has zero total distance', () => {
    const route = makeRoute({ totalDistanceKm: 0, totalDurationMin: 0 });
    const metrics = estimateRemainingMetrics({ lat: 0, lng: 0.005 }, { lat: 0, lng: 0.02 }, route);
    expect(metrics.isEstimated).toBe(false);
    expect(metrics.distanceKm).toBeGreaterThan(0);
    expect(metrics.durationMin).toBeCloseTo((metrics.distanceKm * 1.3 * 60) / 30, 4);
  });

  it('falls back to Haversine when the route is null', () => {
    const current: GeoPoint = { lat: 10, lng: 106 };
    const target: GeoPoint = { lat: 10, lng: 106.01 };
    const metrics = estimateRemainingMetrics(current, target, null);
    const expectedKm = haversineKm(current, target);
    expect(metrics.isEstimated).toBe(true);
    expect(metrics.distanceKm).toBeCloseTo(expectedKm, 6);
    expect(metrics.durationMin).toBeCloseTo((expectedKm * 1.3 * 60) / 30, 4);
  });

  it('falls back to Haversine for a Haversine route or a route with too few geometry points', () => {
    const current: GeoPoint = { lat: 10, lng: 106 };
    const target: GeoPoint = { lat: 10, lng: 106.01 };
    const expectedKm = haversineKm(current, target);

    const haversineRoute = makeRoute({ source: 'haversine' });
    const fromHaversine = estimateRemainingMetrics(current, target, haversineRoute);
    expect(fromHaversine.isEstimated).toBe(true);
    expect(fromHaversine.distanceKm).toBeCloseTo(expectedKm, 6);

    const shortRoute = makeRoute({ geometry: [[10, 106]] });
    const fromShort = estimateRemainingMetrics(current, target, shortRoute);
    expect(fromShort.isEstimated).toBe(true);
    expect(fromShort.distanceKm).toBeCloseTo(expectedKm, 6);
  });
});

describe('findNextUnvisitedSpot', () => {
  const a = makeSpot('a');
  const b = makeSpot('b');
  const c = makeSpot('c');

  it('returns the next unvisited spot later in the order', () => {
    expect(findNextUnvisitedSpot([a, b, c], 'a')).toBe(b);
  });

  it('skips visited spots', () => {
    const visitedB = makeSpot('b', { visited: true });
    expect(findNextUnvisitedSpot([a, visitedB, c], 'a')).toBe(c);
  });

  it('wraps around to earlier unvisited spots', () => {
    const visitedB = makeSpot('b', { visited: true });
    const visitedC = makeSpot('c', { visited: true });
    expect(findNextUnvisitedSpot([a, visitedB, visitedC], 'c')).toBe(a);
  });

  it('returns null when every spot is visited', () => {
    const all = [
      makeSpot('a', { visited: true }),
      makeSpot('b', { visited: true }),
      makeSpot('c', { visited: true }),
    ];
    expect(findNextUnvisitedSpot(all, 'b')).toBeNull();
  });

  it('returns the first unvisited spot when the current id is not in the list', () => {
    const visitedA = makeSpot('a', { visited: true });
    expect(findNextUnvisitedSpot([visitedA, b, c], 'missing')).toBe(b);
    expect(findNextUnvisitedSpot([visitedA], 'missing')).toBeNull();
  });

  it('returns null for an empty list', () => {
    expect(findNextUnvisitedSpot([], 'a')).toBeNull();
  });
});

describe('buildLiveGoogleMapsUrl', () => {
  const target = makeSpot('a', { lat: 10.772, lng: 106.698 });

  it('builds a directions URL from the live origin when available', () => {
    const origin: GeoPoint = { lat: 10.7, lng: 106.7 };
    expect(buildLiveGoogleMapsUrl(origin, target)).toBe(buildGoogleMapsUrl([target], origin).url);
  });

  it('builds a maps search URL when the origin is null', () => {
    expect(buildLiveGoogleMapsUrl(null, target)).toBe(
      'https://www.google.com/maps/search/?api=1&query=10.772,106.698',
    );
  });
});

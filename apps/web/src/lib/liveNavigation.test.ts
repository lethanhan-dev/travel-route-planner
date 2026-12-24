import {
  SpotCategory,
  buildGoogleMapsSpotUrl,
  buildGoogleMapsUrl,
  haversineKm,
  type GeoPoint,
  type RouteManeuver,
  type RoutePlan,
  type Spot,
} from '@travel-planner/shared';
import { describe, expect, it } from 'vitest';
import {
  buildLiveGoogleMapsUrl,
  computeBearingDeg,
  estimateRemainingMetrics,
  findNextUnvisitedSpot,
  formatManeuverDistance,
  pointToPolylineDistanceKm,
  resolveNavigationHeading,
  resolveNextManeuver,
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

function makeManeuver(
  overrides: Partial<RouteManeuver> & Pick<RouteManeuver, 'location' | 'type'>,
): RouteManeuver {
  return {
    distanceM: 0,
    durationSec: 0,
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

describe('computeBearingDeg', () => {
  const origin: GeoPoint = { lat: 0, lng: 0 };

  it('returns cardinal bearings normalized to [0, 360)', () => {
    expect(computeBearingDeg(origin, { lat: 1, lng: 0 })).toBeCloseTo(0, 5);
    expect(computeBearingDeg(origin, { lat: 0, lng: 1 })).toBeCloseTo(90, 5);
    expect(computeBearingDeg(origin, { lat: -1, lng: 0 })).toBeCloseTo(180, 5);
    expect(computeBearingDeg(origin, { lat: 0, lng: -1 })).toBeCloseTo(270, 5);
  });

  it('returns 0 for identical or non-finite points', () => {
    expect(computeBearingDeg(origin, origin)).toBe(0);
    expect(computeBearingDeg({ lat: Number.NaN, lng: 0 }, { lat: 1, lng: 0 })).toBe(0);
    expect(
      computeBearingDeg(origin, { lat: 1, lng: Number.POSITIVE_INFINITY }),
    ).toBe(0);
  });
});

describe('resolveNavigationHeading', () => {
  it('uses and normalizes GPS heading when speed is at least 1.2 m/s', () => {
    expect(
      resolveNavigationHeading(
        { lat: 0, lng: 0, heading: 450, speed: 1.2 },
        { lat: 1, lng: 0 },
        null,
      ),
    ).toBe(90);
    expect(
      resolveNavigationHeading(
        { lat: 0, lng: 0, heading: -90, speed: 5 },
        { lat: 1, lng: 0 },
        null,
      ),
    ).toBe(270);
  });

  it('ignores GPS heading when stationary or slow and follows route lookahead', () => {
    const route = makeRoute({
      geometry: [
        [0, 0],
        [0, 0.05],
      ],
    });
    const heading = resolveNavigationHeading(
      { lat: 0, lng: 0.005, heading: 180, speed: 0.4 },
      { lat: 0.05, lng: 0.005 },
      route,
    );
    expect(heading).toBeCloseTo(90, 2);
  });

  it('ignores GPS heading just below the speed threshold', () => {
    const heading = resolveNavigationHeading(
      { lat: 0, lng: 0, heading: 45, speed: 1.19 },
      { lat: 1, lng: 0 },
      null,
    );
    expect(heading).toBeCloseTo(0, 5);
  });

  it('falls back to the direct bearing to target without an OSRM route', () => {
    expect(
      resolveNavigationHeading(
        { lat: 0, lng: 0, heading: 180, speed: 0 },
        { lat: 1, lng: 0 },
        null,
      ),
    ).toBeCloseTo(0, 5);
    expect(
      resolveNavigationHeading(
        { lat: 0, lng: 0, heading: 180, speed: 0 },
        { lat: 1, lng: 0 },
        makeRoute({
          source: 'haversine',
          geometry: [
            [0, 0],
            [0, 0.05],
          ],
        }),
      ),
    ).toBeCloseTo(0, 5);
  });
});

describe('resolveNextManeuver', () => {
  it('picks the upcoming maneuver and skips passed maneuvers', () => {
    const target = makeSpot('t', { lat: 0, lng: 0.02 });
    const route = makeRoute({
      geometry: [
        [0, 0],
        [0, 0.01],
        [0, 0.02],
      ],
      maneuvers: [
        makeManeuver({ location: [0, 0], type: 'depart' }),
        makeManeuver({
          location: [0, 0.004],
          type: 'turn',
          modifier: 'left',
          roadName: 'Passed St',
        }),
        makeManeuver({
          location: [0, 0.012],
          type: 'turn',
          modifier: 'right',
          roadName: 'Main St',
          exit: 2,
        }),
        makeManeuver({ location: [0, 0.02], type: 'arrive', roadName: null }),
      ],
    });

    const active = resolveNextManeuver({ lat: 0, lng: 0.005 }, target, route);
    expect(active).not.toBeNull();
    expect(active?.type).toBe('turn');
    expect(active?.modifier).toBe('right');
    expect(active?.roadName).toBe('Main St');
    expect(active?.exit).toBe(2);
    expect(active?.isArrival).toBe(false);
    expect(active?.distanceM).toBeGreaterThan(0);
  });

  it('falls back to target name for the upcoming arrival maneuver', () => {
    const target = makeSpot('t', { name: 'Ben Thanh', lat: 0, lng: 0.02 });
    const route = makeRoute({
      geometry: [
        [0, 0],
        [0, 0.02],
      ],
      maneuvers: [
        makeManeuver({ location: [0, 0], type: 'depart' }),
        makeManeuver({ location: [0, 0.02], type: 'arrive', roadName: null }),
      ],
    });

    const active = resolveNextManeuver({ lat: 0, lng: 0.005 }, target, route);
    expect(active).toMatchObject({
      type: 'arrive',
      roadName: 'Ben Thanh',
      isArrival: true,
    });
    expect(active?.distanceM).toBeGreaterThan(0);
  });

  it('returns an arrival maneuver when within 25m of the target', () => {
    const target = makeSpot('t', { name: 'Dest', lat: 0, lng: 0.01 });
    const route = makeRoute({
      geometry: [
        [0, 0],
        [0, 0.01],
      ],
      maneuvers: [
        makeManeuver({ location: [0, 0], type: 'depart' }),
        makeManeuver({ location: [0, 0.01], type: 'arrive' }),
      ],
    });
    const current: GeoPoint = { lat: 0, lng: 0.0099 };

    expect(resolveNextManeuver(current, target, route)).toEqual({
      type: 'arrive',
      modifier: null,
      roadName: 'Dest',
      exit: null,
      distanceM: Math.round(haversineKm(current, target) * 1000),
      isArrival: true,
    });
  });

  it('picks the first non-depart maneuver when current position is unknown', () => {
    const target = makeSpot('t', { name: 'Dest', lat: 0, lng: 0.02 });
    const route = makeRoute({
      maneuvers: [
        makeManeuver({ location: [0, 0], type: 'depart', distanceM: 30 }),
        makeManeuver({
          location: [0, 0.01],
          type: 'turn',
          modifier: 'left',
          roadName: 'Main St',
          exit: 1,
          distanceM: 250,
        }),
        makeManeuver({ location: [0, 0.02], type: 'arrive', distanceM: 100 }),
      ],
    });

    expect(resolveNextManeuver(null, target, route)).toEqual({
      type: 'turn',
      modifier: 'left',
      roadName: 'Main St',
      exit: 1,
      distanceM: 30,
      isArrival: false,
    });
  });

  it('handles a route with only a depart maneuver when current is unknown', () => {
    const target = makeSpot('t', { lat: 0, lng: 0.02 });
    const route = makeRoute({
      maneuvers: [
        makeManeuver({ location: [0, 0], type: 'depart', distanceM: 12 }),
      ],
    });

    expect(resolveNextManeuver(null, target, route)).toEqual({
      type: 'depart',
      modifier: null,
      roadName: null,
      exit: null,
      distanceM: 12,
      isArrival: false,
    });
  });

  it('returns a synthetic arrival maneuver when maneuvers are missing', () => {
    const target = makeSpot('t', { name: 'Dest', lat: 0, lng: 0.01 });
    const current: GeoPoint = { lat: 0, lng: 0 };

    expect(resolveNextManeuver(current, target, makeRoute())).toEqual({
      type: 'arrive',
      modifier: null,
      roadName: 'Dest',
      exit: null,
      distanceM: Math.round(haversineKm(current, target) * 1000),
      isArrival: true,
    });
    expect(resolveNextManeuver(null, target, makeRoute({ maneuvers: [] }))).toEqual({
      type: 'arrive',
      modifier: null,
      roadName: 'Dest',
      exit: null,
      distanceM: -1,
      isArrival: true,
    });
  });

  it('uses straight-line distance to maneuver location for non-OSRM routes', () => {
    const target = makeSpot('t', { lat: 0, lng: 0.02 });
    const turnLocation: [number, number] = [0, 0.015];
    const route = makeRoute({
      source: 'haversine',
      geometry: [],
      maneuvers: [
        makeManeuver({ location: [0, 0], type: 'depart' }),
        makeManeuver({ location: turnLocation, type: 'turn', roadName: 'Main St' }),
      ],
    });
    const current: GeoPoint = { lat: 0, lng: 0.005 };

    expect(resolveNextManeuver(current, target, route)).toEqual({
      type: 'turn',
      modifier: null,
      roadName: 'Main St',
      exit: null,
      distanceM: Math.max(
        0,
        Math.round(haversineKm(current, { lat: turnLocation[0], lng: turnLocation[1] }) * 1000),
      ),
      isArrival: false,
    });
  });
});

describe('formatManeuverDistance', () => {
  it('formats distances under 50m in meters', () => {
    expect(formatManeuverDistance(0)).toBe('0 m');
    expect(formatManeuverDistance(12.4)).toBe('12 m');
    expect(formatManeuverDistance(49)).toBe('49 m');
  });

  it('rounds distances from 50m to 999m to the nearest 10m', () => {
    expect(formatManeuverDistance(50)).toBe('50 m');
    expect(formatManeuverDistance(84)).toBe('80 m');
    expect(formatManeuverDistance(86)).toBe('90 m');
    expect(formatManeuverDistance(999)).toBe('1000 m');
  });

  it('formats distances of at least 1km in kilometers', () => {
    expect(formatManeuverDistance(1000)).toBe('1.0 km');
    expect(formatManeuverDistance(1200)).toBe('1.2 km');
    expect(formatManeuverDistance(9999)).toBe('10.0 km');
    expect(formatManeuverDistance(10_000)).toBe('10 km');
    expect(formatManeuverDistance(15_400)).toBe('15 km');
  });

  it('returns an empty string for negative or non-finite values', () => {
    expect(formatManeuverDistance(-1)).toBe('');
    expect(formatManeuverDistance(Number.NaN)).toBe('');
    expect(formatManeuverDistance(Number.POSITIVE_INFINITY)).toBe('');
  });
});

describe('buildLiveGoogleMapsUrl', () => {
  const target = makeSpot('a', { lat: 10.772, lng: 106.698 });

  it('builds a directions URL from the live origin when available', () => {
    const origin: GeoPoint = { lat: 10.7, lng: 106.7 };
    expect(buildLiveGoogleMapsUrl(origin, target)).toBe(buildGoogleMapsUrl([target], origin).url);
  });

  it('builds a maps search URL when the origin is null', () => {
    const addressedTarget = makeSpot('named', {
      name: 'Ben Thanh Market',
      address: 'District 1, Ho Chi Minh City',
      lat: 10.772,
      lng: 106.698,
    });
    expect(buildLiveGoogleMapsUrl(null, addressedTarget)).toBe(
      buildGoogleMapsSpotUrl(addressedTarget),
    );
    expect(buildLiveGoogleMapsUrl(null, addressedTarget)).toBe(
      'https://www.google.com/maps/search/?api=1&query=Ben+Thanh+Market%2C+District+1%2C+Ho+Chi+Minh+City',
    );

    const noAddressTarget = makeSpot('no-addr', {
      name: 'Hồ Xuân Hương',
      lat: 11.9428,
      lng: 108.4465,
    });
    expect(buildLiveGoogleMapsUrl(null, noAddressTarget)).toBe(
      'https://www.google.com/maps/search/?api=1&query=11.9428%2C108.4465',
    );

    const customTarget = makeSpot('custom', {
      name: 'My pin',
      address: 'District 1, Ho Chi Minh City',
      lat: 10.772,
      lng: 106.698,
      isCustomName: true,
    });
    expect(buildLiveGoogleMapsUrl(null, customTarget)).toBe(buildGoogleMapsSpotUrl(customTarget));
    expect(buildLiveGoogleMapsUrl(null, customTarget)).toBe(
      'https://www.google.com/maps/search/?api=1&query=10.772%2C106.698',
    );
  });
});

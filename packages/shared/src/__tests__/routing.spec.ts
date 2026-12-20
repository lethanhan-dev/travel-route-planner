import { describe, expect, it } from 'vitest';
import {
  buildGoogleMapsUrl,
  buildHaversineRoute,
  hasActiveCustomOrder,
  HAVERSINE_AVG_SPEED_KMH,
  HAVERSINE_ROAD_FACTOR,
  MAX_GOOGLE_WAYPOINTS,
  orderClusterSpots,
  orderRouteNearestNeighbor,
} from '../routing.js';
import type { Spot } from '../types.js';
import { MessageCode } from '../messages.js';

const BASE = { lat: 11.9404, lng: 108.4583 };

function spot(id: string, lat: number, lng: number, sortOrder = 0): Spot {
  return {
    id,
    tripId: 'trip-1',
    name: id,
    lat,
    lng,
    category: 'landmark',
    sortOrder,
  };
}

describe('routing', () => {
  it('returns an empty route for an empty spot list', () => {
    const ordered = orderRouteNearestNeighbor([], BASE);
    expect(ordered.spots).toEqual([]);
    expect(ordered.totalKm).toBe(0);
  });

  it('starts at the base and picks the nearest unvisited spot', () => {
    const ordered = orderRouteNearestNeighbor(
      [spot('far', 12.02, 108.5), spot('near', 11.945, 108.46)],
      BASE,
    );
    expect(ordered.spots.map((item) => item.id)).toEqual(['near', 'far']);
    expect(ordered.legKm).toHaveLength(2);
  });

  it('starts at the first spot when no base is provided', () => {
    const ordered = orderRouteNearestNeighbor([
      spot('a', 11.95, 108.46),
      spot('b', 11.96, 108.47),
    ]);
    expect(ordered.spots[0]?.id).toBe('a');
    expect(ordered.legKm[0]).toBe(0);
  });

  it('visits a single spot with a zero first leg', () => {
    const ordered = orderRouteNearestNeighbor([spot('only', 11.95, 108.46)], BASE);
    expect(ordered.spots).toHaveLength(1);
    expect(ordered.legKm).toEqual([ordered.legKm[0]]);
    expect(ordered.legKm[0]).toBeGreaterThan(0);
  });

  it('builds a Haversine fallback plan with road factor and 30 km/h ETA', () => {
    const plan = buildHaversineRoute([spot('a', 11.95, 108.46)], BASE);
    const straight = orderRouteNearestNeighbor([spot('a', 11.95, 108.46)], BASE).legKm[0] ?? 0;
    const expectedRoadKm = straight * HAVERSINE_ROAD_FACTOR;

    expect(plan.source).toBe('haversine');
    expect(plan.totalDistanceKm).toBeCloseTo(expectedRoadKm, 1);
    expect(plan.totalDurationMin).toBe(
      Math.round((expectedRoadKm / HAVERSINE_AVG_SPEED_KMH) * 60),
    );
    expect(plan.geometry[0]).toEqual([BASE.lat, BASE.lng]);
    expect(plan.geometry).toHaveLength(2);
  });

  it('builds a Google Maps directions URL with base first', () => {
    const result = buildGoogleMapsUrl([spot('a', 11.95, 108.46)], BASE);
    expect(result.url).toBe('https://www.google.com/maps/dir/11.9404,108.4583/11.95,108.46');
    expect(result.waypointCount).toBe(2);
    expect(result.warnings).toEqual([]);
  });

  it('warns when waypoints exceed the Google Maps limit', () => {
    const spots = Array.from({ length: MAX_GOOGLE_WAYPOINTS + 1 }, (_, index) =>
      spot(`s${index}`, 11.9 + index / 1000, 108.4),
    );
    const result = buildGoogleMapsUrl(spots);
    expect(result.waypointCount).toBe(MAX_GOOGLE_WAYPOINTS + 1);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toEqual({
      code: MessageCode.ROUTE_WAYPOINTS_LIMIT,
      params: { count: MAX_GOOGLE_WAYPOINTS + 1, max: MAX_GOOGLE_WAYPOINTS },
    });
  });
});

describe('buildHaversineRoute legGeometries', () => {
  it('builds one leg per spot when base is provided', () => {
    const a = spot('a', 11.95, 108.46);
    const b = spot('b', 11.96, 108.47);
    const plan = buildHaversineRoute([b, a], BASE);

    expect(plan.legGeometries).toHaveLength(2);
    expect(plan.steps.map((step) => step.spotId)).toEqual(['a', 'b']);
    expect(plan.legGeometries?.[0]).toEqual([
      [BASE.lat, BASE.lng],
      [a.lat, a.lng],
    ]);
    expect(plan.legGeometries?.[1]).toEqual([
      [a.lat, a.lng],
      [b.lat, b.lng],
    ]);
  });

  it('builds N-1 legs when no base is provided', () => {
    const a = spot('a', 11.95, 108.46);
    const b = spot('b', 11.96, 108.47);
    const c = spot('c', 11.97, 108.48);
    const plan = buildHaversineRoute([a, b, c]);

    expect(plan.legGeometries).toHaveLength(2);
    expect(plan.legGeometries?.[0]).toEqual([
      [a.lat, a.lng],
      [b.lat, b.lng],
    ]);
    expect(plan.legGeometries?.[1]).toEqual([
      [b.lat, b.lng],
      [c.lat, c.lng],
    ]);
  });

  it('returns an empty legGeometries array for a single spot without base', () => {
    const plan = buildHaversineRoute([spot('only', 11.95, 108.46)]);

    expect(plan.geometry).toEqual([[11.95, 108.46]]);
    expect(plan.legGeometries).toEqual([]);
  });

  it('returns one leg for a single spot with base', () => {
    const only = spot('only', 11.95, 108.46);
    const plan = buildHaversineRoute([only], BASE);

    expect(plan.legGeometries).toEqual([[[BASE.lat, BASE.lng], [only.lat, only.lng]]]);
  });
});

describe('hasActiveCustomOrder', () => {
  it('is false when the cluster has fewer than two spots', () => {
    expect(hasActiveCustomOrder(['a'], ['a', 'b'])).toBe(false);
    expect(hasActiveCustomOrder([], ['a'])).toBe(false);
  });

  it('is false when the custom order is empty', () => {
    expect(hasActiveCustomOrder(['a', 'b'], [])).toBe(false);
    expect(hasActiveCustomOrder(['a', 'b'], null)).toBe(false);
    expect(hasActiveCustomOrder(['a', 'b'], undefined)).toBe(false);
  });

  it('is false when fewer than two unique IDs are present in the cluster', () => {
    expect(hasActiveCustomOrder(['a', 'b'], ['a', 'ghost'])).toBe(false);
    expect(hasActiveCustomOrder(['a', 'b'], ['a', 'a', 'a'])).toBe(false);
  });

  it('is true when at least two unique IDs are present', () => {
    expect(hasActiveCustomOrder(['a', 'b', 'c'], ['c', 'a'])).toBe(true);
    expect(hasActiveCustomOrder(['a', 'b'], ['b', 'a', 'b'])).toBe(true);
  });
});

describe('orderClusterSpots', () => {
  const spots = [
    spot('a', 11.0, 108.0),
    spot('b', 11.1, 108.1),
    spot('c', 11.2, 108.2),
    spot('d', 11.3, 108.3),
  ];

  it('falls back to Nearest Neighbor when no active custom order exists', () => {
    const ordered = orderClusterSpots([spots[0]!, spots[1]!], BASE, ['a']);
    expect(ordered.spots.map((item) => item.id)).toEqual(['b', 'a']);
  });

  it('honours a full custom order', () => {
    const ordered = orderClusterSpots(spots, null, ['c', 'a', 'b', 'd']);
    expect(ordered.spots.map((item) => item.id)).toEqual(['c', 'a', 'b', 'd']);
    expect(ordered.legKm).toHaveLength(4);
    expect(ordered.legKm[0]).toBe(0);
    expect(ordered.totalKm).toBeGreaterThan(0);
  });

  it('deduplicates the custom order preserving first-seen sequence', () => {
    const ordered = orderClusterSpots(spots, null, ['d', 'd', 'a', 'd']);
    expect(ordered.spots.map((item) => item.id)).toEqual(['d', 'a', 'b', 'c']);
  });

  it('appends unlisted spots via Nearest Neighbor from the last matched spot', () => {
    const ordered = orderClusterSpots(spots, null, ['c', 'a']);
    expect(ordered.spots.map((item) => item.id)).toEqual(['c', 'a', 'b', 'd']);
  });

  it('ignores deleted or moved-out spot IDs', () => {
    const ordered = orderClusterSpots(spots, null, ['ghost', 'a', 'b']);
    expect(ordered.spots.map((item) => item.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('starts the first leg from the base when one is provided', () => {
    const ordered = orderClusterSpots([spots[0]!, spots[1]!], BASE, ['b', 'a']);
    expect(ordered.spots.map((item) => item.id)).toEqual(['b', 'a']);
    expect(ordered.legKm[0]).toBeCloseTo(
      orderClusterSpots([spots[1]!], BASE, null).legKm[0] ?? 0,
      3,
    );
  });

  it('respects customOrder when building a Haversine route', () => {
    const plan = buildHaversineRoute(spots, BASE, ['d', 'c', 'b', 'a']);
    expect(plan.steps.map((step) => step.spotId)).toEqual(['d', 'c', 'b', 'a']);
    expect(plan.geometry).toHaveLength(5);
    expect(plan.geometry[0]).toEqual([BASE.lat, BASE.lng]);
  });
});

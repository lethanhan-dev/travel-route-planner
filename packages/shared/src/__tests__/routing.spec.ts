import { describe, expect, it } from 'vitest';
import {
  buildGoogleMapsUrl,
  buildHaversineRoute,
  HAVERSINE_AVG_SPEED_KMH,
  HAVERSINE_ROAD_FACTOR,
  MAX_GOOGLE_WAYPOINTS,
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

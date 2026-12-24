import { describe, expect, it } from 'vitest';
import { haversineKm } from '../geo.js';
import {
  buildGoogleMapsSpotUrl,
  buildGoogleMapsUrl,
  buildHaversineRoute,
  hasActiveCustomOrder,
  HAVERSINE_AVG_SPEED_KMH,
  HAVERSINE_ROAD_FACTOR,
  MAX_GOOGLE_WAYPOINTS,
  orderClusterSpots,
  orderRouteNearestNeighbor,
} from '../routing.js';
import type { GeoPoint, Spot } from '../types.js';
import { MessageCode } from '../messages.js';

const BASE = { lat: 11.9404, lng: 108.4583 };

function spot(
  id: string,
  lat: number,
  lng: number,
  sortOrder = 0,
  overrides: Partial<Spot> = {},
): Spot {
  return {
    id,
    tripId: 'trip-1',
    name: id,
    lat,
    lng,
    category: 'landmark',
    sortOrder,
    ...overrides,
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

  it('builds a Google Maps directions URL with base first and falls back to coords without address', () => {
    const result = buildGoogleMapsUrl([spot('a', 11.95, 108.46)], BASE);
    expect(result.url).toBe(
      'https://www.google.com/maps/dir/?api=1&origin=11.9404%2C108.4583&destination=11.95%2C108.46&travelmode=driving',
    );
    expect(result.waypointCount).toBe(2);
    expect(result.warnings).toEqual([]);
  });

  it('builds a Universal Link with base + one spot combining name and address', () => {
    const result = buildGoogleMapsUrl(
      [spot('a', 11.9428, 108.4465, 0, { name: 'Hồ Xuân Hương', address: 'Phường 1, Đà Lạt, Lâm Đồng' })],
      BASE,
    );
    const params = new URL(result.url).searchParams;
    expect(result.url).toContain('https://www.google.com/maps/dir/?');
    expect(params.get('api')).toBe('1');
    expect(params.get('origin')).toBe('11.9404,108.4583');
    expect(params.get('destination')).toBe('Hồ Xuân Hương, Phường 1, Đà Lạt, Lâm Đồng');
    expect(params.get('travelmode')).toBe('driving');
  });

  it('does not duplicate the spot name when address already includes it', () => {
    const result = buildGoogleMapsUrl(
      [
        spot('a', 11.948, 108.435, 0, {
          name: 'Lẩu Bò Hạnh',
          address: 'Lẩu Bò Hạnh, 167 Bùi Thị Xuân, Đà Lạt, Lâm Đồng',
        }),
      ],
      BASE,
    );
    const params = new URL(result.url).searchParams;
    expect(params.get('destination')).toBe('Lẩu Bò Hạnh, 167 Bùi Thị Xuân, Đà Lạt, Lâm Đồng');
  });

  it('builds a Universal Link with base + three addressed spots and encoded waypoints', () => {
    const result = buildGoogleMapsUrl(
      [
        spot('a', 11.95, 108.46, 0, { name: 'Alpha', address: 'Da Lat' }),
        spot('b', 11.96, 108.47, 1, { name: 'Beta', address: 'Da Lat' }),
        spot('c', 11.97, 108.48, 2, { name: 'Gamma', address: 'Da Lat' }),
      ],
      BASE,
    );
    const params = new URL(result.url).searchParams;
    expect(params.get('origin')).toBe('11.9404,108.4583');
    expect(params.get('destination')).toBe('Gamma, Da Lat');
    expect(params.get('waypoints')).toBe('Alpha, Da Lat|Beta, Da Lat');
    expect(params.get('travelmode')).toBe('driving');
    expect(result.url).toContain('waypoints=Alpha%2C+Da+Lat%7CBeta%2C+Da+Lat');
  });

  it('omits origin for a single addressed spot without a base', () => {
    const result = buildGoogleMapsUrl([
      spot('a', 10.7725, 106.698, 0, { name: 'Ben Thanh', address: 'District 1, HCMC' }),
    ]);
    const params = new URL(result.url).searchParams;
    expect(params.has('origin')).toBe(false);
    expect(params.get('destination')).toBe('Ben Thanh, District 1, HCMC');
    expect(params.get('travelmode')).toBe('driving');
  });

  it('falls back to coordinates when the spot name is custom even if address is present', () => {
    const result = buildGoogleMapsUrl([
      spot('a', 11.95, 108.46, 0, { name: 'My pin', address: 'Da Lat', isCustomName: true }),
    ]);
    const params = new URL(result.url).searchParams;
    expect(params.get('destination')).toBe('11.95,108.46');
  });

  it('falls back to coordinates when the spot name or address looks like coordinates', () => {
    const result = buildGoogleMapsUrl([
      spot('a', 10.772, 106.698, 0, { name: '10.772, 106.698', address: 'District 1' }),
      spot('b', 10.773, 106.699, 1, { name: 'Ben Thanh', address: '10.773, 106.699' }),
    ]);
    const params = new URL(result.url).searchParams;
    expect(params.get('origin')).toBe('10.772,106.698');
    expect(params.get('destination')).toBe('10.773,106.699');
  });

  it('sanitizes pipes inside spot names and addresses before joining waypoints', () => {
    const result = buildGoogleMapsUrl(
      [
        spot('a', 11.95, 108.46, 0, { name: 'First|Stop', address: 'Ward 1|Da Lat' }),
        spot('b', 11.96, 108.47, 1, { name: 'Second', address: 'Da Lat' }),
        spot('c', 11.97, 108.48, 2, { name: 'Third', address: 'Da Lat' }),
      ],
      BASE,
    );
    const params = new URL(result.url).searchParams;
    expect(params.get('waypoints')).toBe('First, Stop, Ward 1, Da Lat|Second, Da Lat');
    expect(result.url).toContain('First%2C+Stop%2C+Ward+1%2C+Da+Lat%7CSecond%2C+Da+Lat');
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

describe('buildGoogleMapsSpotUrl', () => {
  it('combines name and address for a disambiguated map spot', () => {
    expect(
      buildGoogleMapsSpotUrl({
        name: '  Ben Thanh Market  ',
        address: 'District 1, Ho Chi Minh City',
        lat: 10.772,
        lng: 106.698,
      }),
    ).toBe(
      'https://www.google.com/maps/search/?api=1&query=Ben+Thanh+Market%2C+District+1%2C+Ho+Chi+Minh+City',
    );
  });

  it('falls back to coordinates when address is missing', () => {
    expect(
      buildGoogleMapsSpotUrl({ name: 'Hồ Xuân Hương', lat: 11.9428, lng: 108.4465 }),
    ).toBe('https://www.google.com/maps/search/?api=1&query=11.9428%2C108.4465');
  });

  it('falls back to coordinates when the spot name is custom', () => {
    expect(
      buildGoogleMapsSpotUrl({
        name: 'My pin',
        address: 'District 1, Ho Chi Minh City',
        lat: 10.772,
        lng: 106.698,
        isCustomName: true,
      }),
    ).toBe('https://www.google.com/maps/search/?api=1&query=10.772%2C106.698');
  });

  it('falls back to coordinates when the spot name looks like coordinates', () => {
    expect(
      buildGoogleMapsSpotUrl({
        name: '10.772, 106.698',
        address: 'District 1, Ho Chi Minh City',
        lat: 10.772,
        lng: 106.698,
      }),
    ).toBe('https://www.google.com/maps/search/?api=1&query=10.772%2C106.698');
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

function routeDistanceKm(route: readonly Spot[], base: GeoPoint | null): number {
  let total = 0;
  let cursor: GeoPoint | null = base;
  for (const item of route) {
    if (cursor) {
      total += haversineKm(cursor, { lat: item.lat, lng: item.lng });
    }
    cursor = { lat: item.lat, lng: item.lng };
  }
  return total;
}

function greedyRoute(spots: readonly Spot[], base: GeoPoint | null): Spot[] {
  const remaining = [...spots];
  const ordered: Spot[] = [];
  let cursor: GeoPoint;
  if (base) {
    cursor = { lat: base.lat, lng: base.lng };
  } else {
    const first = remaining.shift();
    if (!first) {
      return ordered;
    }
    ordered.push(first);
    cursor = { lat: first.lat, lng: first.lng };
  }
  while (remaining.length > 0) {
    let bestIndex = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let index = 0; index < remaining.length; index += 1) {
      const candidate = remaining[index];
      if (!candidate) {
        continue;
      }
      const distance = haversineKm(cursor, { lat: candidate.lat, lng: candidate.lng });
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    }
    const [next] = remaining.splice(bestIndex, 1);
    if (!next) {
      break;
    }
    ordered.push(next);
    cursor = { lat: next.lat, lng: next.lng };
  }
  return ordered;
}

describe('orderRouteNearestNeighbor optimal ordering', () => {
  const TRAP_BASE = { lat: 10, lng: 10 };
  const trapSpots = [
    spot('east-near', 10, 10.02, 0),
    spot('east-mid', 10, 10.03, 1),
    spot('east-far', 10, 10.04, 2),
    spot('west', 10, 9.979, 3),
  ];

  it('finds a shorter open-TSP path than greedy on a 4-spot backtracking trap', () => {
    const optimal = orderRouteNearestNeighbor(trapSpots, TRAP_BASE);
    const greedy = greedyRoute(trapSpots, TRAP_BASE);
    const greedyKm = routeDistanceKm(greedy, TRAP_BASE);

    expect(greedy[0]?.id).toBe('east-near');
    expect(optimal.spots.map((item) => item.id)).toEqual([
      'west',
      'east-near',
      'east-mid',
      'east-far',
    ]);
    expect(optimal.totalKm).toBeLessThan(greedyKm);
  });

  it('keeps spots[0] first without base while optimizing the remaining stops', () => {
    const start = spot('start', 10, 10, 0);
    const spots = [start, ...trapSpots];
    const optimal = orderRouteNearestNeighbor(spots, null);
    const greedy = greedyRoute(spots, null);
    const greedyKm = routeDistanceKm(greedy, null);

    expect(optimal.spots[0]?.id).toBe('start');
    expect(optimal.legKm[0]).toBe(0);
    expect(optimal.spots.map((item) => item.id)).toEqual([
      'start',
      'west',
      'east-near',
      'east-mid',
      'east-far',
    ]);
    expect(optimal.totalKm).toBeLessThan(greedyKm);
  });

  it('improves a 10+ spot zig-zag layout with 2-opt refinement', () => {
    const zigzagSpots: Spot[] = [];
    for (let index = 0; index < 10; index += 1) {
      const lat = 10 + (index % 2 === 0 ? 0.0005 : -0.0005);
      const lng = 10 + (index + 1) * 0.01;
      zigzagSpots.push(spot(`e${index}`, lat, lng, index));
    }
    zigzagSpots.push(spot('west', 10, 9.978, 10));

    const optimized = orderRouteNearestNeighbor(zigzagSpots, TRAP_BASE);
    const greedy = greedyRoute(zigzagSpots, TRAP_BASE);
    const greedyKm = routeDistanceKm(greedy, TRAP_BASE);

    expect(optimized.spots).toHaveLength(zigzagSpots.length);
    expect(new Set(optimized.spots.map((item) => item.id)).size).toBe(zigzagSpots.length);
    expect(optimized.totalKm).toBeLessThan(greedyKm);
  });
});

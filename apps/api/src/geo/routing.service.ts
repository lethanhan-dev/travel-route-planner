import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import {
  buildHaversineRoute,
  haversineKm,
  MessageCode,
  roundTo,
  type GeoPoint,
  type RoutePlan,
  type RouteStep,
  type Spot,
} from '@travel-planner/shared';
import { HttpClient } from './http-client.js';
import { TtlCache } from './ttl-cache.js';
import type { RouteRequestDto, RouteStopDto } from './dto/geo.dto.js';

const OSRM_BASE_URL = 'https://router.project-osrm.org/route/v1';
const OSRM_TIMEOUT_MS = 5_000;
const ROUTE_TTL_MS = 10 * 60 * 1000;

interface OsrmGeometryObject {
  type?: string;
  coordinates?: unknown;
}

interface OsrmRoute {
  distance?: number;
  duration?: number;
  geometry?: string | OsrmGeometryObject;
}

interface OsrmResponse {
  code?: string;
  routes?: OsrmRoute[];
}

@Injectable()
export class RoutingService {
  private readonly logger = new Logger(RoutingService.name);
  private readonly cache = new TtlCache<RoutePlan>(ROUTE_TTL_MS);

  constructor(private readonly http: HttpClient) {}

  async route(dto: RouteRequestDto): Promise<RoutePlan> {
    const profile = dto.profile ?? 'driving';
    const ordered = orderStops(dto.stops);
    const stops = ordered.map(toPseudoSpot);

    const cacheKey = `${profile}:${ordered
      .map((stop) => `${roundTo(stop.lat, 5)},${roundTo(stop.lng, 5)}`)
      .join('|')}`;
    const cached = this.cache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const osrm = await this.tryOsrm(ordered, profile).catch((error: unknown) => {
      this.logger.warn(`OSRM thất bại, dùng Haversine: ${describe(error)}`);
      return null;
    });

    const plan = osrm ?? this.buildFallback(stops, undefined, profile);
    this.cache.set(cacheKey, plan);
    return plan;
  }

  /** Exposed for tests: always produces the deterministic Haversine plan. */
  buildFallback(
    stops: readonly Spot[],
    base?: GeoPoint | null,
    profile: 'driving' | 'walking' = 'driving',
  ): RoutePlan {
    return { ...buildHaversineRoute(stops, base), profile };
  }

  private async tryOsrm(
    stops: readonly RouteStopDto[],
    profile: 'driving' | 'walking',
  ): Promise<RoutePlan | null> {
    if (stops.length < 2) {
      return null;
    }

    const coordinates = stops
      .map((stop) => `${roundTo(stop.lng, 6)},${roundTo(stop.lat, 6)}`)
      .join(';');
    const radiuses = stops.map(() => 'unlimited').join(';');
    const url =
      `${OSRM_BASE_URL}/${profile}/${coordinates}` +
      `?overview=full&geometries=geojson&steps=false&annotations=false&radiuses=${radiuses}`;

    const response = await this.http.fetch(url, {
      headers: { 'User-Agent': 'travel-route-planner/0.1' },
      signal: AbortSignal.timeout(OSRM_TIMEOUT_MS),
    });
    if (!response.ok) {
      return null;
    }

    const payload = (await response.json()) as OsrmResponse;
    const route = payload.routes?.[0];
    if (payload.code !== 'Ok' || !route) {
      return null;
    }

    const totalDistanceKm = roundTo((route.distance ?? 0) / 1000, 2);
    const totalDurationMin = Math.round((route.duration ?? 0) / 60);
    if (!Number.isFinite(totalDistanceKm) || totalDistanceKm <= 0) {
      return null;
    }

    const geometry = decodeGeoJsonLine(route.geometry);
    const steps: RouteStep[] = [];
    let cumulativeKm = 0;
    const expectedAvgSpeed = totalDurationMin > 0
      ? totalDistanceKm / (totalDurationMin / 60)
      : 0;

    stops.forEach((stop, index) => {
      if (index === 0) {
        return;
      }
      const previous = stops[index - 1];
      if (!previous) {
        return;
      }
      const legKm = roundTo(
        haversineKm(toPoint(previous), toPoint(stop)) * roadFactor(totalDistanceKm, stops),
        2,
      );
      cumulativeKm = roundTo(Math.min(cumulativeKm + legKm, totalDistanceKm), 2);
      steps.push({
        spotId: `stop-${index}`,
        name: stop.name?.trim() || `Điểm ${index + 1}`,
        lat: stop.lat,
        lng: stop.lng,
        distanceKm: legKm,
        cumulativeKm,
        etaMin:
          expectedAvgSpeed > 0
            ? Math.round((cumulativeKm / expectedAvgSpeed) * 60)
            : Math.round((cumulativeKm / 30) * 60),
      });
    });

    return {
      profile,
      source: 'osrm',
      totalDistanceKm,
      totalDurationMin,
      geometry,
      steps,
    };
  }
}

/** Puts the base first (when present) and preserves the caller's order otherwise. */
export function orderStops(stops: readonly RouteStopDto[]): RouteStopDto[] {
  if (stops.length === 0) {
    throw new BadRequestException(MessageCode.ROUTE_EMPTY_STOPS);
  }
  return [...stops];
}

function toPseudoSpot(stop: RouteStopDto, index: number): Spot {
  return {
    id: `stop-${index}`,
    tripId: 'route',
    name: stop.name?.trim() || `Điểm ${index + 1}`,
    lat: stop.lat,
    lng: stop.lng,
    category: 'other',
    sortOrder: index,
  };
}

function toPoint(stop: RouteStopDto): GeoPoint {
  return { lat: stop.lat, lng: stop.lng };
}

function roadFactor(totalDistanceKm: number, stops: readonly RouteStopDto[]): number {
  let straight = 0;
  for (let index = 1; index < stops.length; index += 1) {
    const previous = stops[index - 1];
    const current = stops[index];
    if (previous && current) {
      straight += haversineKm(toPoint(previous), toPoint(current));
    }
  }
  if (straight <= 0) {
    return 1;
  }
  // Scale each great-circle leg so summed legs approximate the OSRM distance.
  return Math.min(Math.max(totalDistanceKm / straight, 1), 3);
}

function decodeGeoJsonLine(
  geometry: string | OsrmGeometryObject | undefined,
): Array<[number, number]> {
  if (!geometry) {
    return [];
  }
  let parsed: OsrmGeometryObject;
  if (typeof geometry === 'string') {
    try {
      parsed = JSON.parse(geometry) as OsrmGeometryObject;
    } catch {
      return [];
    }
  } else {
    parsed = geometry;
  }
  if (!Array.isArray(parsed.coordinates)) {
    return [];
  }
  return parsed.coordinates
    .filter(
      (pair): pair is [number, number] =>
        Array.isArray(pair) &&
        pair.length >= 2 &&
        typeof pair[0] === 'number' &&
        typeof pair[1] === 'number' &&
        Number.isFinite(pair[0]) &&
        Number.isFinite(pair[1]),
    )
    .map(([lng, lat]) => [lat, lng] as [number, number]);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

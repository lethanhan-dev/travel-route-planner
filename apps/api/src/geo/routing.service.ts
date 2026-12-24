import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  buildHaversineRoute,
  haversineKm,
  MessageCode,
  roundTo,
  type GeoPoint,
  type RouteManeuver,
  type RoutePlan,
  type RouteStep,
  type Spot,
} from '@travel-planner/shared';
import { HttpClient } from './http-client.js';
import { TtlCache } from './ttl-cache.js';
import type { RouteRequestDto, RouteStopDto } from './dto/geo.dto.js';

const DEFAULT_OSRM_BASE_URL = 'https://router.project-osrm.org/route/v1';
const OSRM_TIMEOUT_MS = 8_000;
const OSRM_MAX_ATTEMPTS = 2;
const OSRM_RETRY_BASE_MS = 300;
const OSRM_MAX_CONCURRENT = 2;
const ROUTE_TTL_MS = 10 * 60 * 1000;

interface OsrmGeometryObject {
  type?: string;
  coordinates?: unknown;
}

interface OsrmManeuver {
  location?: unknown;
  type?: string;
  modifier?: string;
  bearing_after?: number;
  exit?: number;
}

interface OsrmStep {
  geometry?: string | OsrmGeometryObject;
  name?: string;
  ref?: string;
  distance?: number;
  duration?: number;
  maneuver?: OsrmManeuver;
}

interface OsrmLeg {
  distance?: number;
  duration?: number;
  steps?: OsrmStep[];
}

interface OsrmRoute {
  distance?: number;
  duration?: number;
  geometry?: string | OsrmGeometryObject;
  legs?: OsrmLeg[];
}

interface OsrmResponse {
  code?: string;
  routes?: OsrmRoute[];
}

@Injectable()
export class RoutingService {
  private readonly logger = new Logger(RoutingService.name);
  private readonly cache = new TtlCache<RoutePlan>(ROUTE_TTL_MS);
  private readonly inFlight = new Map<string, Promise<RoutePlan>>();
  private activeRequests = 0;
  private readonly waitQueue: Array<() => void> = [];

  constructor(
    private readonly http: HttpClient,
    @Optional() private readonly config?: ConfigService,
  ) {}

  private getOsrmBaseUrl(): string {
    const configured = this.config?.get<string>('OSRM_BASE_URL')?.trim();
    return configured ? configured.replace(/\/+$/, '') : DEFAULT_OSRM_BASE_URL;
  }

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

    const existing = this.inFlight.get(cacheKey);
    if (existing) {
      return existing;
    }

    const promise = (async (): Promise<RoutePlan> => {
      const osrm = await this.tryOsrm(ordered, profile).catch((error: unknown) => {
        this.logger.warn(`OSRM thất bại, dùng Haversine: ${describe(error)}`);
        return null;
      });

      const plan = osrm ?? this.buildFallback(stops, undefined, profile);
      if (plan.source === 'osrm') {
        this.cache.set(cacheKey, plan);
      }
      return plan;
    })();

    this.inFlight.set(cacheKey, promise);
    try {
      return await promise;
    } finally {
      this.inFlight.delete(cacheKey);
    }
  }

  /** Exposed for tests: always produces the deterministic Haversine plan. */
  buildFallback(
    stops: readonly Spot[],
    base?: GeoPoint | null,
    profile: 'driving' | 'walking' = 'driving',
  ): RoutePlan {
    return { ...buildHaversineRoute(stops, base), profile };
  }

  private async runWithConcurrencyLimit<T>(fn: () => Promise<T>): Promise<T> {
    if (this.activeRequests < OSRM_MAX_CONCURRENT) {
      this.activeRequests += 1;
    } else {
      await new Promise<void>((resolve) => {
        this.waitQueue.push(resolve);
      });
    }
    try {
      return await fn();
    } finally {
      const next = this.waitQueue.shift();
      if (next) {
        next();
      } else {
        this.activeRequests -= 1;
      }
    }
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
      `${this.getOsrmBaseUrl()}/${profile}/${coordinates}` +
      `?overview=full&geometries=geojson&steps=true&annotations=false&radiuses=${radiuses}`;

    for (let attempt = 1; attempt <= OSRM_MAX_ATTEMPTS; attempt += 1) {
      try {
        const response = await this.runWithConcurrencyLimit(() =>
          this.http.fetch(url, {
            headers: { 'User-Agent': 'travel-route-planner/0.1' },
            signal: AbortSignal.timeout(OSRM_TIMEOUT_MS),
          }),
        );

        if (response.ok) {
          let payload: OsrmResponse;
          try {
            payload = (await response.json()) as OsrmResponse;
          } catch {
            return null;
          }
          return this.buildOsrmPlan(payload, stops, profile);
        }

        const retryable = response.status === 429 || response.status >= 500;
        if (!retryable || attempt >= OSRM_MAX_ATTEMPTS) {
          return null;
        }
      } catch (error) {
        if (attempt >= OSRM_MAX_ATTEMPTS) {
          throw error;
        }
      }

      await delay(OSRM_RETRY_BASE_MS * attempt);
    }

    return null;
  }

  private buildOsrmPlan(
    payload: OsrmResponse,
    stops: readonly RouteStopDto[],
    profile: 'driving' | 'walking',
  ): RoutePlan | null {
    const route = payload.routes?.[0];
    if (payload.code !== 'Ok' || !route) {
      return null;
    }

    const totalDistanceKm = roundTo((route.distance ?? 0) / 1000, 2);
    const totalDurationMin = Math.round((route.duration ?? 0) / 60);
    if (!Number.isFinite(totalDistanceKm) || totalDistanceKm < 0) {
      return null;
    }

    const geometry = decodeGeoJsonLine(route.geometry);
    const legGeometries = extractLegGeometries(route.legs, stops);
    const maneuvers = extractManeuvers(route.legs);
    const steps: RouteStep[] = [];
    let cumulativeKm = 0;
    let cumulativeDurationSec = 0;
    const expectedAvgSpeed = totalDurationMin > 0
      ? totalDistanceKm / (totalDurationMin / 60)
      : 0;
    const hasExactLegs = Array.isArray(route.legs) && route.legs.length === stops.length - 1;

    stops.forEach((stop, index) => {
      if (index === 0) {
        return;
      }
      const previous = stops[index - 1];
      if (!previous) {
        return;
      }

      const leg = hasExactLegs ? route.legs?.[index - 1] : undefined;
      const distance = leg?.distance;
      const duration = leg?.duration;
      const hasExactLeg =
        typeof distance === 'number' &&
        Number.isFinite(distance) &&
        distance >= 0 &&
        typeof duration === 'number' &&
        Number.isFinite(duration) &&
        duration >= 0;

      let legKm: number;
      let etaMin: number;
      if (hasExactLeg) {
        legKm = roundTo(distance / 1000, 2);
        cumulativeKm = roundTo(cumulativeKm + legKm, 2);
        cumulativeDurationSec += duration;
        etaMin = Math.round(cumulativeDurationSec / 60);
      } else {
        legKm = roundTo(
          haversineKm(toPoint(previous), toPoint(stop)) * roadFactor(totalDistanceKm, stops),
          2,
        );
        cumulativeKm = roundTo(Math.min(cumulativeKm + legKm, totalDistanceKm), 2);
        etaMin =
          expectedAvgSpeed > 0
            ? Math.round((cumulativeKm / expectedAvgSpeed) * 60)
            : Math.round((cumulativeKm / 30) * 60);
      }

      steps.push({
        spotId: `stop-${index}`,
        name: stop.name?.trim() || `Điểm ${index + 1}`,
        lat: stop.lat,
        lng: stop.lng,
        distanceKm: legKm,
        cumulativeKm,
        etaMin,
      });
    });

    return {
      profile,
      source: 'osrm',
      totalDistanceKm,
      totalDurationMin,
      geometry,
      ...(legGeometries ? { legGeometries } : {}),
      ...(maneuvers ? { maneuvers } : {}),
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

function extractLegGeometries(
  legs: readonly OsrmLeg[] | undefined,
  stops: readonly RouteStopDto[],
): Array<Array<[number, number]>> | undefined {
  if (!Array.isArray(legs) || legs.length !== stops.length - 1) {
    return undefined;
  }

  return legs.map((leg, index) => {
    const points: Array<[number, number]> = [];
    for (const step of leg.steps ?? []) {
      const decoded = decodeGeoJsonLine(step.geometry);
      for (const point of decoded) {
        const previous = points[points.length - 1];
        if (previous && previous[0] === point[0] && previous[1] === point[1]) {
          continue;
        }
        points.push(point);
      }
    }

    if (points.length < 2) {
      const from = stops[index];
      const to = stops[index + 1];
      if (!from || !to) {
        return [];
      }
      return [
        [from.lat, from.lng],
        [to.lat, to.lng],
      ];
    }

    return points;
  });
}

function extractManeuvers(
  legs: readonly OsrmLeg[] | undefined,
): RouteManeuver[] | undefined {
  if (!Array.isArray(legs) || legs.length === 0) {
    return undefined;
  }

  const maneuvers: RouteManeuver[] = [];
  for (const leg of legs) {
    for (const step of leg.steps ?? []) {
      const maneuver = step.maneuver;
      if (!maneuver) {
        continue;
      }
      if (typeof maneuver.type !== 'string' || maneuver.type.trim().length === 0) {
        continue;
      }
      const rawLocation = maneuver.location;
      if (!Array.isArray(rawLocation) || rawLocation.length < 2) {
        continue;
      }
      const coords = rawLocation as unknown[];
      const lng = coords[0];
      const lat = coords[1];
      if (
        typeof lng !== 'number' ||
        typeof lat !== 'number' ||
        !Number.isFinite(lng) ||
        !Number.isFinite(lat)
      ) {
        continue;
      }

      const modifier =
        typeof maneuver.modifier === 'string' && maneuver.modifier.trim().length > 0
          ? maneuver.modifier.trim()
          : null;
      const roadName =
        (typeof step.name === 'string' && step.name.trim()) ||
        (typeof step.ref === 'string' && step.ref.trim()) ||
        null;
      const exit =
        typeof maneuver.exit === 'number' &&
        Number.isInteger(maneuver.exit) &&
        maneuver.exit > 0
          ? maneuver.exit
          : null;
      const distanceM =
        typeof step.distance === 'number' &&
        Number.isFinite(step.distance) &&
        step.distance >= 0
          ? Math.round(step.distance)
          : 0;
      const durationSec =
        typeof step.duration === 'number' &&
        Number.isFinite(step.duration) &&
        step.duration >= 0
          ? Math.round(step.duration)
          : 0;
      const bearingAfter =
        typeof maneuver.bearing_after === 'number' &&
        Number.isFinite(maneuver.bearing_after) &&
        maneuver.bearing_after >= 0 &&
        maneuver.bearing_after <= 360
          ? Math.round(maneuver.bearing_after)
          : null;

      maneuvers.push({
        location: [lat, lng],
        type: maneuver.type.trim(),
        modifier,
        roadName,
        exit,
        distanceM,
        durationSec,
        bearingAfter,
      });
    }
  }

  return maneuvers.length > 0 ? maneuvers : undefined;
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

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import {
  buildPhotonPoiUrl,
  clampNumber,
  classifyOsmTags,
  dedupePois,
  MessageCode,
  normalizeOpeningHours,
  POI_DEFAULT_LIMIT,
  POI_MAX_BBOX_SPAN_DEG,
  processPhotonFeatures,
  quantizePoiBboxKey,
  sortPois,
  type MapPoi,
  type PhotonResponse,
} from '@travel-planner/shared';
import { HttpClient } from './http-client.js';
import { TtlCache } from './ttl-cache.js';
import type { PoiQueryDto } from './dto/geo.dto.js';

const USER_AGENT = 'TravelRoutePlanner/1.0 (+https://github.com/lethanhan-dev/travel-route-planner)';
const PHOTON_TIMEOUT_MS = 6_000;
const OVERPASS_TIMEOUT_MS = 7_000;
const POI_TTL_MS = 10 * 60 * 1000;
const POI_CACHE_MAX_ENTRIES = 200;
const PROVIDER_COOLDOWN_MS = 3 * 60 * 1000;

type PoiProvider =
  | { readonly id: string; readonly kind: 'photon' }
  | { readonly id: string; readonly kind: 'overpass'; readonly url: string };

const POI_PROVIDERS: readonly PoiProvider[] = [
  { id: 'overpass-fr', kind: 'overpass', url: 'https://overpass.openstreetmap.fr/api/interpreter' },
  { id: 'photon', kind: 'photon' },
  { id: 'overpass-de', kind: 'overpass', url: 'https://overpass-api.de/api/interpreter' },
  {
    id: 'overpass-private-coffee',
    kind: 'overpass',
    url: 'https://overpass.private.coffee/api/interpreter',
  },
];

interface OverpassElement {
  type?: string;
  id?: number | string;
  lat?: number;
  lon?: number;
  center?: { lat?: number; lon?: number };
  tags?: Record<string, string>;
}

interface OverpassResponse {
  elements?: OverpassElement[];
}

@Injectable()
export class PoiService {
  private readonly logger = new Logger(PoiService.name);
  private readonly cache = new TtlCache<MapPoi[]>(POI_TTL_MS, POI_CACHE_MAX_ENTRIES);
  private readonly inFlight = new Map<string, Promise<MapPoi[]>>();
  private readonly providerCooldownUntil = new Map<string, number>();

  constructor(private readonly http: HttpClient) {}

  async listPois(query: PoiQueryDto): Promise<MapPoi[]> {
    const { south, west, north, east } = query;
    if (
      !Number.isFinite(south) ||
      !Number.isFinite(west) ||
      !Number.isFinite(north) ||
      !Number.isFinite(east) ||
      south >= north ||
      west >= east ||
      north - south > POI_MAX_BBOX_SPAN_DEG ||
      east - west > POI_MAX_BBOX_SPAN_DEG
    ) {
      throw new BadRequestException(MessageCode.GEO_POI_BBOX_INVALID);
    }

    const limit = clampNumber(query.limit ?? POI_DEFAULT_LIMIT, 1, 100);
    const cacheKey = quantizePoiBboxKey(south, west, north, east, limit);

    const cached = this.cache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const existing = this.inFlight.get(cacheKey);
    if (existing) {
      return existing;
    }

    const pending = this.loadPois(south, west, north, east, limit)
      .then((result) => {
        this.cache.set(cacheKey, result);
        return result;
      })
      .finally(() => {
        this.inFlight.delete(cacheKey);
      });
    this.inFlight.set(cacheKey, pending);
    return pending;
  }

  private async loadPois(
    south: number,
    west: number,
    north: number,
    east: number,
    limit: number,
  ): Promise<MapPoi[]> {
    const now = Date.now();
    const healthy: PoiProvider[] = [];
    const cooledDown: PoiProvider[] = [];
    for (const provider of POI_PROVIDERS) {
      if ((this.providerCooldownUntil.get(provider.id) ?? 0) <= now) {
        healthy.push(provider);
      } else {
        cooledDown.push(provider);
      }
    }

    let ql: string | null = null;
    for (const provider of [...healthy, ...cooledDown]) {
      try {
        let result: MapPoi[];
        if (provider.kind === 'photon') {
          result = await this.queryPhoton(south, west, north, east, limit);
        } else {
          if (ql === null) {
            ql = buildOverpassQuery(south, west, north, east);
          }
          result = await this.queryMirror(provider.url, ql, south, west, north, east, limit);
        }
        this.providerCooldownUntil.delete(provider.id);
        return result;
      } catch (error: unknown) {
        this.providerCooldownUntil.set(provider.id, Date.now() + PROVIDER_COOLDOWN_MS);
        const target = provider.kind === 'photon' ? 'photon.komoot.io/reverse' : provider.url;
        this.logger.warn(
          `POI provider thất bại (${provider.id}: ${target}): ${describe(error)}`,
        );
      }
    }

    throw new ServiceUnavailableException(MessageCode.GEO_POI_UNAVAILABLE);
  }

  private async queryPhoton(
    south: number,
    west: number,
    north: number,
    east: number,
    limit: number,
  ): Promise<MapPoi[]> {
    const response = await this.http.fetch(buildPhotonPoiUrl(south, west, north, east), {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(PHOTON_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`Photon HTTP ${response.status}`);
    }

    const payload = (await response.json()) as PhotonResponse;
    const features = payload.features ?? [];
    return processPhotonFeatures(features, south, west, north, east, limit);
  }

  private async queryMirror(
    mirror: string,
    ql: string,
    south: number,
    west: number,
    north: number,
    east: number,
    limit: number,
  ): Promise<MapPoi[]> {
    const response = await this.http.fetch(mirror, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
      body: `data=${encodeURIComponent(ql)}`,
      signal: AbortSignal.timeout(OVERPASS_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`Overpass HTTP ${response.status}`);
    }

    const contentType = response.headers.get('content-type');
    if (contentType && !contentType.toLowerCase().includes('json')) {
      throw new Error(`Overpass non-JSON response (${contentType})`);
    }

    const payload = (await response.json()) as OverpassResponse;
    const elements = payload.elements ?? [];
    return processElements(elements, south, west, north, east, limit);
  }
}

function buildOverpassQuery(south: number, west: number, north: number, east: number): string {
  const bbox = `${south},${west},${north},${east}`;
  return (
    '[out:json][timeout:5];(' +
    `nw[name]["amenity"~"^(restaurant|fast_food|food_court|ice_cream|bakery|bar|pub|cafe|marketplace)$"](${bbox});` +
    `nw[name]["tourism"~"^(hotel|hostel|guest_house|motel|resort|apartment|chalet|attraction|museum|viewpoint|artwork|gallery)$"](${bbox});` +
    `nw[name]["historic"](${bbox});` +
    `nw[name]["leisure"~"^(park|garden|nature_reserve)$"](${bbox});` +
    `nw[name]["natural"~"^(peak|waterfall|beach)$"](${bbox});` +
    `nw[name]["shop"~"^(mall|supermarket|department_store|gift|souvenir)$"](${bbox});` +
    ');out center tags 120;'
  );
}

function processElements(
  elements: readonly OverpassElement[],
  south: number,
  west: number,
  north: number,
  east: number,
  limit: number,
): MapPoi[] {
  const center = { lat: (south + north) / 2, lng: (west + east) / 2 };
  const pois: MapPoi[] = [];
  for (const element of elements) {
    const poi = toPoi(element);
    if (poi) {
      pois.push(poi);
    }
  }
  return dedupePois(sortPois(pois, center)).slice(0, limit);
}

function toPoi(element: OverpassElement): MapPoi | null {
  const name = (element.tags?.name ?? '').trim();
  if (name.length === 0) {
    return null;
  }

  const coordinate = elementCoordinate(element);
  if (!coordinate) {
    return null;
  }

  const classified = classifyOsmTags(element.tags ?? {});
  if (!classified) {
    return null;
  }

  const openingHours = normalizeOpeningHours(element.tags?.opening_hours);

  return {
    id: elementId(element),
    name,
    lat: coordinate.lat,
    lng: coordinate.lng,
    category: classified.category,
    osmTag: classified.osmTag,
    address: extractAddress(element.tags),
    ...(openingHours ? { openingHours } : {}),
  };
}

function elementId(element: OverpassElement): string {
  return `${element.type ?? 'nwr'}-${String(element.id ?? '')}`;
}

function elementCoordinate(element: OverpassElement): { lat: number; lng: number } | null {
  const lat = Number(element.lat);
  const lng = Number(element.lon);
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    return { lat, lng };
  }
  const centerLat = Number(element.center?.lat);
  const centerLng = Number(element.center?.lon);
  if (Number.isFinite(centerLat) && Number.isFinite(centerLng)) {
    return { lat: centerLat, lng: centerLng };
  }
  return null;
}

function extractAddress(tags: Record<string, string> | undefined): string | null {
  if (!tags) {
    return null;
  }
  const full = tags['addr:full']?.trim();
  if (full) {
    return full;
  }
  const parts = [
    tags['addr:housenumber'],
    tags['addr:street'],
    tags['addr:suburb'] ?? tags['addr:city'],
  ]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value));
  return parts.length > 0 ? parts.join(', ') : null;
}

function describe(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const cause = error.cause;
  if (cause === undefined || cause === null) {
    return error.message;
  }
  if (cause instanceof Error) {
    const code = (cause as Error & { code?: unknown }).code;
    const parts: string[] = [];
    if (typeof code === 'string' && code.length > 0) {
      parts.push(`code=${code}`);
    }
    if (cause.message.length > 0) {
      parts.push(cause.message);
    }
    return parts.length > 0 ? `${error.message} (cause: ${parts.join(', ')})` : error.message;
  }
  if (typeof cause === 'object') {
    const record = cause as Record<string, unknown>;
    const code = typeof record.code === 'string' ? record.code : null;
    const message = typeof record.message === 'string' ? record.message : null;
    const parts: string[] = [];
    if (code) {
      parts.push(`code=${code}`);
    }
    if (message) {
      parts.push(`message=${message}`);
    }
    if (parts.length > 0) {
      return `${error.message} (cause: ${parts.join(', ')})`;
    }
  }
  return error.message;
}

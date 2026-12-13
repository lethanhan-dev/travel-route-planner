import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import {
  clampNumber,
  haversineKm,
  MessageCode,
  POI_DEFAULT_LIMIT,
  POI_MAX_BBOX_SPAN_DEG,
  roundTo,
  SpotCategory,
  type MapPoi,
} from '@travel-planner/shared';
import { HttpClient } from './http-client.js';
import { TtlCache } from './ttl-cache.js';
import type { PoiQueryDto } from './dto/geo.dto.js';

const USER_AGENT = 'travel-route-planner/0.1 (+https://localhost)';
const PHOTON_REVERSE_URL = 'https://photon.komoot.io/reverse';
const PHOTON_TIMEOUT_MS = 6_000;
const OVERPASS_TIMEOUT_MS = 6_000;
const POI_TTL_MS = 10 * 60 * 1000;
const POI_CACHE_MAX_ENTRIES = 200;
const POI_QUANTIZE_FACTOR = 200;
const POI_DEDUP_KM = 0.03;

const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
] as const;

const PHOTON_OSM_TAGS = [
  'amenity:restaurant',
  'amenity:fast_food',
  'amenity:food_court',
  'amenity:bakery',
  'amenity:bar',
  'amenity:pub',
  'amenity:cafe',
  'amenity:marketplace',
  'tourism:hotel',
  'tourism:hostel',
  'tourism:guest_house',
  'tourism:resort',
  'tourism:attraction',
  'tourism:museum',
  'tourism:viewpoint',
  'leisure:park',
  'leisure:garden',
  'shop:mall',
  'shop:supermarket',
] as const;

const AMENITY_FOOD = new Set([
  'restaurant',
  'fast_food',
  'food_court',
  'ice_cream',
  'bakery',
  'bar',
  'pub',
]);

const TOURISM_LODGING = new Set([
  'hotel',
  'hostel',
  'guest_house',
  'motel',
  'resort',
  'apartment',
  'chalet',
]);

const TOURISM_LANDMARK = new Set([
  'attraction',
  'museum',
  'viewpoint',
  'artwork',
  'gallery',
]);

const LEISURE_NATURE = new Set(['park', 'garden', 'nature_reserve']);
const NATURAL_NATURE = new Set(['peak', 'waterfall', 'beach']);
const SHOP_SHOPPING = new Set([
  'mall',
  'supermarket',
  'department_store',
  'gift',
  'souvenir',
]);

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

interface PhotonPoiProperties {
  osm_type?: string;
  osm_id?: number | string;
  osm_key?: string;
  osm_value?: string;
  name?: string;
  housenumber?: string;
  street?: string;
  district?: string;
  city?: string;
}

interface PhotonPoiFeature {
  geometry?: { coordinates?: unknown };
  properties?: PhotonPoiProperties;
}

interface PhotonResponse {
  features?: PhotonPoiFeature[];
}

interface PoiCategory {
  category: SpotCategory;
  osmTag: string;
}

@Injectable()
export class PoiService {
  private readonly logger = new Logger(PoiService.name);
  private readonly cache = new TtlCache<MapPoi[]>(POI_TTL_MS, POI_CACHE_MAX_ENTRIES);
  private readonly inFlight = new Map<string, Promise<MapPoi[]>>();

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
    const cacheKey = cacheKeyFor(south, west, north, east, limit);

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
    try {
      return await this.queryPhoton(south, west, north, east, limit);
    } catch (error: unknown) {
      this.logger.warn(`Photon reverse thất bại: ${describe(error)}`);
    }

    const ql = buildOverpassQuery(south, west, north, east);

    for (const mirror of OVERPASS_MIRRORS) {
      try {
        return await this.queryMirror(mirror, ql, south, west, north, east, limit);
      } catch (error: unknown) {
        this.logger.warn(`Overpass mirror thất bại (${mirror}): ${describe(error)}`);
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
    const center = { lat: (south + north) / 2, lng: (west + east) / 2 };
    const radius = clampNumber(
      roundTo(haversineKm(center, { lat: north, lng: east }), 2),
      0.5,
      8,
    );

    const params = new URLSearchParams();
    params.set('lat', String(center.lat));
    params.set('lon', String(center.lng));
    params.set('radius', String(radius));
    params.set('limit', '50');
    for (const tag of PHOTON_OSM_TAGS) {
      params.append('osm_tag', tag);
    }

    const response = await this.http.fetch(`${PHOTON_REVERSE_URL}?${params.toString()}`, {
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

    const payload = (await response.json()) as OverpassResponse;
    const elements = payload.elements ?? [];
    return processElements(elements, south, west, north, east, limit);
  }
}

function cacheKeyFor(
  south: number,
  west: number,
  north: number,
  east: number,
  limit: number,
): string {
  const quantize = (value: number): number =>
    Math.round(value * POI_QUANTIZE_FACTOR) / POI_QUANTIZE_FACTOR;
  return `${quantize(south)},${quantize(west)},${quantize(north)},${quantize(east)}:${limit}`;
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

function processPhotonFeatures(
  features: readonly PhotonPoiFeature[],
  south: number,
  west: number,
  north: number,
  east: number,
  limit: number,
): MapPoi[] {
  const center = { lat: (south + north) / 2, lng: (west + east) / 2 };
  const pois: MapPoi[] = [];
  for (const feature of features) {
    const poi = photonToPoi(feature, south, west, north, east);
    if (poi) {
      pois.push(poi);
    }
  }
  return dedupePois(sortPois(pois, center)).slice(0, limit);
}

function photonToPoi(
  feature: PhotonPoiFeature,
  south: number,
  west: number,
  north: number,
  east: number,
): MapPoi | null {
  const coords = feature.geometry?.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) {
    return null;
  }
  const [lngRaw, latRaw] = coords as [unknown, unknown];
  const lng = Number(lngRaw);
  const lat = Number(latRaw);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < south ||
    lat > north ||
    lng < west ||
    lng > east
  ) {
    return null;
  }

  const props = feature.properties ?? {};
  const name = (props.name ?? '').trim();
  if (name.length === 0) {
    return null;
  }

  const osmKey = (props.osm_key ?? '').trim();
  const osmValue = (props.osm_value ?? '').trim();
  if (osmKey.length === 0 || osmValue.length === 0) {
    return null;
  }
  const classified = classify({ [osmKey]: osmValue });
  if (!classified) {
    return null;
  }

  return {
    id: photonId(props, lat, lng),
    name,
    lat,
    lng,
    category: classified.category,
    osmTag: classified.osmTag,
    address: photonAddress(props),
  };
}

function photonId(props: PhotonPoiProperties, lat: number, lng: number): string {
  const osmId = props.osm_id;
  if (osmId !== undefined && osmId !== null && String(osmId).trim().length > 0) {
    return `photon-${props.osm_type ?? 'N'}-${String(osmId)}`;
  }
  return `photon-${roundTo(lat, 6)}-${roundTo(lng, 6)}`;
}

function photonAddress(props: PhotonPoiProperties): string | null {
  const parts = [props.housenumber, props.street, props.district ?? props.city]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value));
  return parts.length > 0 ? parts.join(', ') : null;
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

  const classified = classify(element.tags ?? {});
  if (!classified) {
    return null;
  }

  return {
    id: elementId(element),
    name,
    lat: coordinate.lat,
    lng: coordinate.lng,
    category: classified.category,
    osmTag: classified.osmTag,
    address: extractAddress(element.tags),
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

function classify(tags: Record<string, string>): PoiCategory | null {
  const amenity = tags.amenity;
  const tourism = tags.tourism;
  const historic = tags.historic;
  const leisure = tags.leisure;
  const natural = tags.natural;
  const shop = tags.shop;

  if (amenity === 'cafe') {
    return { category: SpotCategory.CAFE, osmTag: 'amenity=cafe' };
  }
  if (amenity && AMENITY_FOOD.has(amenity)) {
    return { category: SpotCategory.FOOD, osmTag: `amenity=${amenity}` };
  }
  if (tourism && TOURISM_LODGING.has(tourism)) {
    return { category: SpotCategory.LODGING, osmTag: `tourism=${tourism}` };
  }
  if (tourism && TOURISM_LANDMARK.has(tourism)) {
    return { category: SpotCategory.LANDMARK, osmTag: `tourism=${tourism}` };
  }
  if (historic) {
    return { category: SpotCategory.LANDMARK, osmTag: `historic=${historic}` };
  }
  if (leisure && LEISURE_NATURE.has(leisure)) {
    return { category: SpotCategory.NATURE, osmTag: `leisure=${leisure}` };
  }
  if (natural && NATURAL_NATURE.has(natural)) {
    return { category: SpotCategory.NATURE, osmTag: `natural=${natural}` };
  }
  if (shop && SHOP_SHOPPING.has(shop)) {
    return { category: SpotCategory.SHOPPING, osmTag: `shop=${shop}` };
  }
  if (amenity === 'marketplace') {
    return { category: SpotCategory.SHOPPING, osmTag: 'amenity=marketplace' };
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

function sortPois(pois: readonly MapPoi[], center: { lat: number; lng: number }): MapPoi[] {
  return pois.slice().sort((a, b) => {
    const addressA = a.address ? 1 : 0;
    const addressB = b.address ? 1 : 0;
    if (addressB !== addressA) {
      return addressB - addressA;
    }
    const distanceA = haversineKm(center, { lat: a.lat, lng: a.lng });
    const distanceB = haversineKm(center, { lat: b.lat, lng: b.lng });
    if (distanceA !== distanceB) {
      return distanceA - distanceB;
    }
    const nameCompare = a.name.localeCompare(b.name);
    if (nameCompare !== 0) {
      return nameCompare;
    }
    return a.osmTag.localeCompare(b.osmTag);
  });
}

function dedupePois(pois: readonly MapPoi[]): MapPoi[] {
  const kept: MapPoi[] = [];
  for (const poi of pois) {
    const name = poi.name.trim().toLowerCase();
    const duplicate = kept.some(
      (existing) =>
        existing.name.trim().toLowerCase() === name &&
        haversineKm({ lat: existing.lat, lng: existing.lng }, { lat: poi.lat, lng: poi.lng }) <=
          POI_DEDUP_KM,
    );
    if (!duplicate) {
      kept.push(poi);
    }
  }
  return kept;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

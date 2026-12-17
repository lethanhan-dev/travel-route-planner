import { clampNumber, haversineKm, roundTo } from './geo.js';
import { SpotCategory, type MapPoi } from './types.js';

/** Photon Reverse API used as the primary POI source (also called by browsers directly). */
export const PHOTON_REVERSE_URL = 'https://photon.komoot.io/reverse';
/** Resolution used to quantize POI bounding boxes into stable cache keys (~5.5 m). */
export const POI_QUANTIZE_FACTOR = 200;
/** Same-name POIs closer than this distance are treated as duplicates. */
export const POI_DEDUP_KM = 0.03;

/** The 19 OSM tags queried from Photon Reverse for the map POI explorer. */
export const PHOTON_OSM_TAGS = [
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

export interface PhotonPoiProperties {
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

export interface PhotonPoiFeature {
  geometry?: { coordinates?: unknown };
  properties?: PhotonPoiProperties;
}

export interface PhotonResponse {
  features?: PhotonPoiFeature[];
}

/** A resolved POI category plus the raw OSM tag used to classify it. */
export interface PoiClassification {
  category: SpotCategory;
  osmTag: string;
}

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

/** Builds a deterministic, quantized cache key for a POI bounding box. */
export function quantizePoiBboxKey(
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

/** Maps raw OSM tags to one of the app's POI categories (or `null` if unrelated). */
export function classifyOsmTags(tags: Record<string, string>): PoiClassification | null {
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

/** Sorts POIs by address presence, then distance from `center`, then name and OSM tag. */
export function sortPois(pois: readonly MapPoi[], center: { lat: number; lng: number }): MapPoi[] {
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

/** Removes same-name POIs within `POI_DEDUP_KM` of an already-kept entry. */
export function dedupePois(pois: readonly MapPoi[]): MapPoi[] {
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

/**
 * Builds the Photon Reverse URL for a bounding box: the centre as the origin,
 * the corner-to-centre distance clamped to `[0.5, 8]` km as the radius, a fixed
 * limit of 50 and every supported `osm_tag`.
 */
export function buildPhotonPoiUrl(
  south: number,
  west: number,
  north: number,
  east: number,
): string {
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

  return `${PHOTON_REVERSE_URL}?${params.toString()}`;
}

/** Filters, classifies, sorts, deduplicates and truncates Photon GeoJSON features. */
export function processPhotonFeatures(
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
  const classified = classifyOsmTags({ [osmKey]: osmValue });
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

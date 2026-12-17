import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { MessageCode, roundTo, type GeoSearchResult } from '@travel-planner/shared';
import { HttpClient } from './http-client.js';
import { TtlCache } from './ttl-cache.js';

const PHOTON_URL = 'https://photon.komoot.io/api';
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const SEARCH_TTL_MS = 5 * 60 * 1000;
const SEARCH_TIMEOUT_MS = 5_000;
const DEFAULT_LIMIT = 8;
const USER_AGENT = 'TravelRoutePlanner/1.0 (+https://github.com/lethanhan-dev/travel-route-planner)';

/** Vietnam bounding box: west, south, east, north. */
const VN_BBOX = { minLng: 102.14, minLat: 8.18, maxLng: 109.47, maxLat: 23.39 };

interface PhotonFeature {
  geometry?: { coordinates?: unknown };
  properties?: {
    name?: string;
    street?: string;
    city?: string;
    state?: string;
    country?: string;
    osm_value?: string;
    osm_key?: string;
  };
}

interface NominatimPlace {
  display_name?: string;
  lat?: string;
  lon?: string;
  type?: string;
  class?: string;
}

@Injectable()
export class GeocodingService {
  private readonly logger = new Logger(GeocodingService.name);
  private readonly cache = new TtlCache<GeoSearchResult[]>(SEARCH_TTL_MS);

  constructor(private readonly http: HttpClient) {}

  async search(
    query: string,
    options: { lat?: number; lng?: number; limit?: number } = {},
  ): Promise<GeoSearchResult[]> {
    const text = query.trim();
    if (text.length < 2) {
      return [];
    }

    const limit = Math.min(Math.max(options.limit ?? DEFAULT_LIMIT, 1), 20);
    const bias = typeof options.lat === 'number' && typeof options.lng === 'number'
      ? { lat: options.lat, lng: options.lng }
      : null;
    const cacheKey = JSON.stringify([text.toLowerCase(), bias, limit]);
    const cached = this.cache.get(cacheKey);
    if (cached) {
      return cached;
    }

    let photonFailed = false;
    const photon = await this.searchPhoton(text, bias, limit).catch((error: unknown) => {
      photonFailed = true;
      this.logger.warn(`Photon thất bại: ${describe(error)}`);
      return [] as GeoSearchResult[];
    });
    if (photon.length > 0) {
      this.cache.set(cacheKey, photon);
      return photon;
    }

    let nominatimFailed = false;
    const nominatim = await this.searchNominatim(text, limit).catch((error: unknown) => {
      nominatimFailed = true;
      this.logger.warn(`Nominatim thất bại: ${describe(error)}`);
      return [] as GeoSearchResult[];
    });
    if (nominatim.length === 0 && photonFailed && nominatimFailed) {
      throw new ServiceUnavailableException(MessageCode.GEO_SEARCH_UNAVAILABLE);
    }

    this.cache.set(cacheKey, nominatim);
    return nominatim;
  }

  private async searchPhoton(
    query: string,
    bias: { lat: number; lng: number } | null,
    limit: number,
  ): Promise<GeoSearchResult[]> {
    const params = new URLSearchParams({
      q: query,
      limit: String(limit),
      bbox: `${VN_BBOX.minLng},${VN_BBOX.minLat},${VN_BBOX.maxLng},${VN_BBOX.maxLat}`,
    });
    if (bias) {
      params.set('lat', String(bias.lat));
      params.set('lon', String(bias.lng));
    }

    const response = await this.http.fetch(`${PHOTON_URL}?${params.toString()}`, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`Photon HTTP ${response.status}`);
    }

    const payload = (await response.json()) as { features?: PhotonFeature[] };
    const features = payload.features ?? [];
    return features.flatMap((feature): GeoSearchResult[] => {
      const coords = feature.geometry?.coordinates;
      if (!Array.isArray(coords) || coords.length < 2) {
        return [];
      }
      const [lngRaw, latRaw] = coords as [unknown, unknown];
      const lat = Number(latRaw);
      const lng = Number(lngRaw);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        return [];
      }
      const props = feature.properties ?? {};
      const name = props.name ?? props.street ?? query;
      const displayName = [props.name, props.street, props.city, props.state, props.country]
        .filter((part): part is string => Boolean(part))
        .join(', ');
      return [
        {
          name,
          displayName: displayName || name,
          lat: roundTo(lat, 6),
          lng: roundTo(lng, 6),
          category: props.osm_value ?? props.osm_key ?? null,
          source: 'photon',
        },
      ];
    });
  }

  private async searchNominatim(
    query: string,
    limit: number,
  ): Promise<GeoSearchResult[]> {
    const params = new URLSearchParams({
      q: query,
      format: 'jsonv2',
      addressdetails: '0',
      countrycodes: 'vn',
      limit: String(limit),
    });

    const response = await this.http.fetch(`${NOMINATIM_URL}?${params.toString()}`, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`Nominatim HTTP ${response.status}`);
    }

    const payload = (await response.json()) as NominatimPlace[];
    if (!Array.isArray(payload)) {
      return [];
    }
    return payload.flatMap((place): GeoSearchResult[] => {
      const lat = Number(place.lat);
      const lng = Number(place.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        return [];
      }
      const displayName = place.display_name ?? query;
      const name = displayName.split(',')[0]?.trim() || query;
      return [
        {
          name,
          displayName,
          lat: roundTo(lat, 6),
          lng: roundTo(lng, 6),
          category: place.type ?? place.class ?? null,
          source: 'nominatim',
        },
      ];
    });
  }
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

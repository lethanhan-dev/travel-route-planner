import {
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  haversineKm,
  MessageCode,
  normalizeOpeningHours,
  roundTo,
  type GeoSearchResult,
} from '@travel-planner/shared';
import { HttpClient } from './http-client.js';
import { TtlCache } from './ttl-cache.js';
import { VietmapPlacesService } from './vietmap-places.service.js';

const PHOTON_URL = 'https://photon.komoot.io/api';
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const GOONG_AUTOCOMPLETE_URL = 'https://rsapi.goong.io/Place/AutoComplete';
const GOONG_DETAIL_URL = 'https://rsapi.goong.io/Place/Detail';
const SEARCH_TTL_MS = 5 * 60 * 1000;
const SEARCH_TIMEOUT_MS = 5_000;
const DEFAULT_LIMIT = 8;
const USER_AGENT = 'TravelRoutePlanner/1.0 (+https://github.com/lethanhan-dev/travel-route-planner)';

/** Vietnam bounding box: west, south, east, north. */
const VN_BBOX = { minLng: 102.14, minLat: 8.18, maxLng: 109.47, maxLat: 23.39 };

/** Merge dedupe radius: same-name or within this distance are treated as one. */
const DEDUP_KM = 0.05;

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
  address?: {
    city?: string;
    state?: string;
    province?: string;
    county?: string;
  };
  extratags?: {
    opening_hours?: string;
  };
}

interface GoongPrediction {
  place_id?: string;
  description?: string;
  structured_formatting?: { main_text?: string; secondary_text?: string };
  compound?: { province?: string; district?: string; commune?: string };
}

interface GoongAutoCompleteResponse {
  predictions?: GoongPrediction[];
}

interface GoongOpeningHours {
  weekday_text?: string[];
  periods?: Array<{
    open?: { day?: number; time?: string };
    close?: { day?: number; time?: string };
  }>;
}

interface GoongDetailResponse {
  result?: {
    name?: string;
    formatted_address?: string;
    geometry?: { location?: { lat?: number; lng?: number } };
    compound?: { province?: string };
    opening_hours?: GoongOpeningHours;
  };
}

const VENUE_PREFIXES = [
  'tòa nhà',
  'toà nhà',
  'tòa',
  'toà',
  'chung cư',
  'khu đô thị',
  'kđt',
  'căn hộ',
  'quán cà phê',
  'quán cafe',
  'quán ăn',
  'quán',
  'tiệm',
  'cửa hàng',
  'nhà hàng',
  'khách sạn',
] as const;

@Injectable()
export class GeocodingService {
  private readonly logger = new Logger(GeocodingService.name);
  private readonly cache = new TtlCache<GeoSearchResult[]>(SEARCH_TTL_MS);

  constructor(
    private readonly http: HttpClient,
    @Optional() private readonly config?: ConfigService,
    @Optional() private readonly vietmapPlaces?: VietmapPlacesService,
  ) {}

  async search(
    query: string,
    options: { lat?: number; lng?: number; limit?: number; sessionToken?: string } = {},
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

    if (this.vietmapPlaces?.isConfigured()) {
      const vietmap = await this.vietmapPlaces.autocomplete(text, {
        lat: bias?.lat,
        lng: bias?.lng,
        limit,
      });
      if (vietmap.length > 0) {
        this.cache.set(cacheKey, vietmap);
        return vietmap;
      }
    }

    const goongKey = this.config?.get<string>('GOONG_API_KEY')?.trim() || '';
    if (goongKey.length > 0) {
      const goong = await this.searchGoong(text, bias, limit, goongKey).catch((error: unknown) => {
        this.logger.warn(`Goong thất bại: ${sanitizeLog(describe(error))}`);
        return [] as GeoSearchResult[];
      });
      if (goong.length > 0) {
        this.cache.set(cacheKey, goong);
        return goong;
      }
    }

    const results = await this.searchOsm(text, bias, limit);
    this.cache.set(cacheKey, results);
    return results;
  }

  /** Step A — optional Goong Places (only invoked when an API key is configured). */
  private async searchGoong(
    query: string,
    bias: { lat: number; lng: number } | null,
    limit: number,
    apiKey: string,
  ): Promise<GeoSearchResult[]> {
    const acParams = new URLSearchParams({
      api_key: apiKey,
      input: query,
      limit: String(Math.min(limit, 5)),
    });
    if (bias) {
      acParams.set('location', `${bias.lat},${bias.lng}`);
    }

    const acResponse = await this.http.fetch(
      `${GOONG_AUTOCOMPLETE_URL}?${acParams.toString()}`,
      {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
      },
    );
    if (!acResponse.ok) {
      throw new Error(`Goong AutoComplete HTTP ${acResponse.status}`);
    }

    const payload = (await acResponse.json()) as GoongAutoCompleteResponse;
    const predictions = (payload.predictions ?? [])
      .filter(
        (prediction): prediction is GoongPrediction & { place_id: string } =>
          typeof prediction.place_id === 'string' && prediction.place_id.length > 0,
      )
      .slice(0, Math.min(limit, 5));

    const details = await Promise.allSettled(
      predictions.map((prediction) => this.fetchGoongDetail(prediction.place_id, apiKey)),
    );

    return details.flatMap((settled): GeoSearchResult[] =>
      settled.status === 'fulfilled' && settled.value !== null ? [settled.value] : [],
    );
  }

  private async fetchGoongDetail(
    placeId: string,
    apiKey: string,
  ): Promise<GeoSearchResult | null> {
    const params = new URLSearchParams({ place_id: placeId, api_key: apiKey });
    const response = await this.http.fetch(`${GOONG_DETAIL_URL}?${params.toString()}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`Goong Detail HTTP ${response.status}`);
    }

    const payload = (await response.json()) as GoongDetailResponse;
    const result = payload.result;
    const lat = result?.geometry?.location?.lat;
    const lng = result?.geometry?.location?.lng;
    if (
      typeof lat !== 'number' ||
      typeof lng !== 'number' ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng)
    ) {
      return null;
    }

    const displayName = result?.formatted_address?.trim() || '';
    const name = result?.name?.trim() || displayName.split(',')[0]?.trim() || null;
    if (name === null) {
      return null;
    }

    const openingHours = extractGoongOpeningHours(result?.opening_hours);

    return {
      name,
      displayName: displayName || name,
      lat: roundTo(lat, 6),
      lng: roundTo(lng, 6),
      region: normalizeRegion(result?.compound?.province),
      source: 'goong',
      ...(openingHours ? { openingHours } : {}),
    };
  }

  /** Step B — parallel Photon + Nominatim search across query variants. */
  private async searchOsm(
    query: string,
    bias: { lat: number; lng: number } | null,
    limit: number,
  ): Promise<GeoSearchResult[]> {
    const variants = buildQueryVariants(query);
    let attempts = 0;
    let errors = 0;
    let merged: GeoSearchResult[] = [];

    for (const variant of variants) {
      const [photon, nominatim] = await Promise.allSettled([
        this.searchPhoton(variant, bias, limit),
        this.searchNominatim(variant, limit),
      ]);

      attempts += 2;
      if (photon.status === 'rejected') {
        errors += 1;
        this.logger.warn(`Photon thất bại: ${describe(photon.reason)}`);
      } else {
        merged = mergeResults(merged, photon.value);
      }
      if (nominatim.status === 'rejected') {
        errors += 1;
        this.logger.warn(`Nominatim thất bại: ${describe(nominatim.reason)}`);
      } else {
        merged = mergeResults(merged, nominatim.value);
      }

      if (merged.length > 0) {
        break;
      }
    }

    if (merged.length > 0) {
      return rankResults(merged, query, bias).slice(0, limit);
    }
    if (attempts > 0 && errors === attempts) {
      throw new ServiceUnavailableException(MessageCode.GEO_SEARCH_UNAVAILABLE);
    }
    return [];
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
          region: normalizeRegion(props.state ?? props.city),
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
      addressdetails: '1',
      extratags: '1',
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
      const address = place.address;
      const region = normalizeRegion(
        address?.city ?? address?.state ?? address?.province ?? address?.county,
      );
      const openingHours = normalizeOpeningHours(place.extratags?.opening_hours);
      return [
        {
          name,
          displayName,
          lat: roundTo(lat, 6),
          lng: roundTo(lng, 6),
          category: place.type ?? place.class ?? null,
          region,
          source: 'nominatim',
          ...(openingHours ? { openingHours } : {}),
        },
      ];
    });
  }
}

/**
 * Builds query variants: the raw query, plus a stripped version when it starts
 * with a common Vietnamese venue/building prefix.
 */
export function buildQueryVariants(raw: string): string[] {
  const trimmed = raw.trim();
  const variants = [trimmed];
  if (trimmed.length === 0) {
    return variants;
  }
  const normalized = normalizeText(trimmed.toLowerCase());
  for (const prefix of VENUE_PREFIXES) {
    if (normalized.startsWith(`${normalizeText(prefix)} `)) {
      const remainder = trimmed.slice(prefix.length).trim();
      if (remainder.length >= 2 && remainder !== trimmed && !variants.includes(remainder)) {
        variants.push(remainder);
      }
      break;
    }
  }
  return variants;
}

/** Normalizes a raw region string into a concise Vietnamese label (or `null`). */
export function normalizeRegion(raw?: string | null): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const value = raw.trim();
  if (value.length === 0) {
    return null;
  }
  const normalized = normalizeText(value.toLowerCase());
  if (
    normalized === 'thanh pho ho chi minh' ||
    normalized === 'ho chi minh city' ||
    normalized === 'ho chi minh'
  ) {
    return 'TP.HCM';
  }
  if (normalized === 'thanh pho ha noi' || normalized === 'hanoi' || normalized === 'ha noi') {
    return 'Hà Nội';
  }
  if (normalized === 'thanh pho da nang' || normalized === 'da nang') {
    return 'Đà Nẵng';
  }

  const stripped = value
    .replace(/^Tỉnh\s+/i, '')
    .replace(/^Thành phố\s+/i, '')
    .trim();
  return stripped.length > 0 ? stripped : null;
}

/** Formats a Goong `HHmm` (or `HH:mm`) time token as `HH:mm`. */
function formatGoongTime(time: string): string {
  const value = time.trim();
  if (/^\d{4}$/.test(value)) {
    return `${value.slice(0, 2)}:${value.slice(2)}`;
  }
  return value;
}

/** Strips a leading weekday label (e.g. `Thứ Hai: `, `Monday: `) from Goong weekday text. */
function stripWeekdayPrefix(entry: string): string {
  return entry
    .replace(/^(?:Thứ\s+\S+|Chủ\s+Nhật|[A-Za-z]+day)\s*:\s*/i, '')
    .trim();
}

/** Extracts a concise opening-hours string from a Goong Place/Detail `opening_hours`. */
function extractGoongOpeningHours(
  openingHours: GoongOpeningHours | undefined,
): string | null {
  if (!openingHours) {
    return null;
  }

  const periods = openingHours.periods;
  if (Array.isArray(periods) && periods.length > 0) {
    if (
      periods.some(
        (period) =>
          typeof period.open?.time === 'string' &&
          period.open.time === '0000' &&
          period.close === undefined,
      )
    ) {
      return '24/7';
    }

    const times = periods
      .map((period) => ({ open: period.open?.time, close: period.close?.time }))
      .filter(
        (entry): entry is { open: string; close: string } =>
          typeof entry.open === 'string' &&
          entry.open.length > 0 &&
          typeof entry.close === 'string' &&
          entry.close.length > 0,
      );

    const first = times[0];
    if (
      first !== undefined &&
      times.every((entry) => entry.open === first.open && entry.close === first.close)
    ) {
      return `${formatGoongTime(first.open)} – ${formatGoongTime(first.close)}`;
    }
  }

  const weekdayText = openingHours.weekday_text;
  if (Array.isArray(weekdayText)) {
    const entry = weekdayText.find(
      (line) => typeof line === 'string' && line.trim().length > 0,
    );
    if (entry) {
      return normalizeOpeningHours(stripWeekdayPrefix(entry));
    }
  }

  return null;
}

/** Merges two result lists, deduping same-name or <50m entries, keeping the richer one. */
function mergeResults(existing: GeoSearchResult[], incoming: GeoSearchResult[]): GeoSearchResult[] {
  const merged = [...existing];
  for (const item of incoming) {
    const duplicateIndex = merged.findIndex((kept) => isDuplicate(kept, item));
    if (duplicateIndex === -1) {
      merged.push(item);
    } else if (isRicher(item, merged[duplicateIndex] as GeoSearchResult)) {
      merged[duplicateIndex] = item;
    }
  }
  return merged;
}

function isDuplicate(a: GeoSearchResult, b: GeoSearchResult): boolean {
  const nameA = normalizeText(a.name).toLowerCase().trim();
  const nameB = normalizeText(b.name).toLowerCase().trim();
  if (nameA.length > 0 && nameA === nameB) {
    return true;
  }
  return haversineKm(a, b) <= DEDUP_KM;
}

function isRicher(candidate: GeoSearchResult, current: GeoSearchResult): boolean {
  const candidateScore = candidate.displayName.length + (candidate.region ? 10 : 0);
  const currentScore = current.displayName.length + (current.region ? 10 : 0);
  return candidateScore > currentScore;
}

/** Sorts results so those matching more query tokens (and closer to bias) come first. */
function rankResults(
  items: GeoSearchResult[],
  query: string,
  bias: { lat: number; lng: number } | null,
): GeoSearchResult[] {
  const tokens = queryTokens(query);
  return items
    .map((item) => {
      const haystack = `${item.name} ${item.displayName}`.toLowerCase();
      const matches = tokens.reduce(
        (count, token) => count + (haystack.includes(token) ? 1 : 0),
        0,
      );
      const distance = bias ? haversineKm(bias, item) : null;
      return { item, matches, distance };
    })
    .sort((a, b) => {
      if (b.matches !== a.matches) {
        return b.matches - a.matches;
      }
      if (a.distance !== null && b.distance !== null && a.distance !== b.distance) {
        return a.distance - b.distance;
      }
      return 0;
    })
    .map(({ item }) => item);
}

function queryTokens(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[\s,.;/|\\()]+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
}

/** Removes Vietnamese diacritics for case/accent-insensitive comparisons. */
function normalizeText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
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

/** Removes any embedded API key / query credentials from a log line. */
function sanitizeLog(message: string): string {
  return message.replace(/(api_key|apikey|key)=[^&\s]+/gi, '$1=REDACTED');
}

import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  MessageCode,
  roundTo,
  type GeoSearchResult,
  type PlaceDetailsResult,
} from '@travel-planner/shared';
import { HttpClient } from './http-client.js';
import { TtlCache } from './ttl-cache.js';

export const VIETMAP_AUTOCOMPLETE_URL = 'https://maps.vietmap.vn/api/autocomplete/v4';
export const VIETMAP_PLACE_URL = 'https://maps.vietmap.vn/api/place/v4';
export const AUTOCOMPLETE_TTL_MS = 5 * 60 * 1000;
export const DETAILS_TTL_MS = 24 * 60 * 60 * 1000;
export const REQUEST_TIMEOUT_MS = 5_000;
export const DEFAULT_DAILY_LIMIT = 500;
export const REF_ID_REGEX = /^[A-Za-z0-9_.:=-]{4,512}$/;

const DEFAULT_LIMIT = 8;
const MAX_LIMIT = 10;

type QuotaSku = 'autocomplete' | 'details';

@Injectable()
export class VietmapPlacesService {
  private readonly logger = new Logger(VietmapPlacesService.name);
  private readonly autocompleteCache = new TtlCache<GeoSearchResult[]>(AUTOCOMPLETE_TTL_MS);
  private readonly detailsCache = new TtlCache<PlaceDetailsResult>(DETAILS_TTL_MS);
  private readonly apiKey: string;
  private readonly dailyLimit: number;
  private quotaDate = '';
  private readonly quotaCounts: Record<QuotaSku, number> = {
    autocomplete: 0,
    details: 0,
  };

  constructor(
    private readonly http: HttpClient,
    @Optional() private readonly config?: ConfigService,
  ) {
    const rawKey = config?.get<unknown>('VIETMAP_API_KEY');
    this.apiKey = typeof rawKey === 'string' ? rawKey.trim() : '';
    this.dailyLimit = parseDailyLimit(config?.get<unknown>('VIETMAP_DAILY_LIMIT'));
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  async autocomplete(
    query: string,
    options: { lat?: number; lng?: number; limit?: number } = {},
  ): Promise<GeoSearchResult[]> {
    const text = query.trim();
    if (!this.isConfigured() || text.length < 2) {
      return [];
    }

    const rawLimit = options.limit ?? DEFAULT_LIMIT;
    const limit = Number.isFinite(rawLimit)
      ? Math.min(Math.max(Math.trunc(rawLimit), 1), MAX_LIMIT)
      : DEFAULT_LIMIT;
    const lat = options.lat;
    const lng = options.lng;
    const focus =
      typeof lat === 'number' &&
      typeof lng === 'number' &&
      Number.isFinite(lat) &&
      Number.isFinite(lng)
        ? `${lat},${lng}`
        : null;

    const cacheKey = JSON.stringify([text.toLowerCase(), focus, limit]);
    const cached = this.autocompleteCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    if (!this.consumeQuota('autocomplete')) {
      this.logger.warn(
        `VietMap autocomplete daily quota exceeded (${this.dailyLimit}/day)`,
      );
      return [];
    }

    const params = new URLSearchParams({
      apikey: this.apiKey,
      text,
      display_type: '5',
    });
    if (focus !== null) {
      params.set('focus', focus);
    }

    let payload: unknown;
    try {
      const response = await this.http.fetch(
        `${VIETMAP_AUTOCOMPLETE_URL}?${params.toString()}`,
        {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        },
      );
      if (!response.ok) {
        throw new Error(`VietMap autocomplete HTTP ${response.status}`);
      }
      payload = await response.json();
    } catch (error: unknown) {
      this.logger.warn(`VietMap autocomplete failed: ${sanitizeLog(describeError(error))}`);
      return [];
    }

    if (!Array.isArray(payload)) {
      this.logger.warn('VietMap autocomplete failed: invalid JSON payload');
      return [];
    }

    const results: GeoSearchResult[] = [];
    for (const entry of payload) {
      if (typeof entry !== 'object' || entry === null) {
        continue;
      }
      const item = entry as Record<string, unknown>;
      const refId = item.ref_id;
      if (typeof refId !== 'string' || !REF_ID_REGEX.test(refId)) {
        continue;
      }
      const name = readText(item.name);
      const display = readText(item.display);
      if (name.length === 0 && display.length === 0) {
        continue;
      }
      const address = typeof item.address === 'string' ? item.address : undefined;
      results.push({
        name: name || display,
        displayName: display || name,
        lat: 0,
        lng: 0,
        region: extractVietmapRegion(address),
        placeId: refId,
        pendingDetails: true,
        source: 'vietmap',
      });
      if (results.length >= limit) {
        break;
      }
    }

    if (results.length > 0) {
      this.autocompleteCache.set(cacheKey, results);
    }
    return results;
  }

  async getPlaceDetails(refId: string): Promise<PlaceDetailsResult> {
    const cleanRefId = refId.trim();
    if (!REF_ID_REGEX.test(cleanRefId)) {
      throw new BadRequestException(MessageCode.VALIDATION_INVALID_INPUT);
    }

    const cached = this.detailsCache.get(cleanRefId);
    if (cached) {
      return cached;
    }

    if (!this.isConfigured()) {
      throw new ServiceUnavailableException(MessageCode.GEO_SEARCH_UNAVAILABLE);
    }

    if (!this.consumeQuota('details')) {
      this.logger.warn(`VietMap place details daily quota exceeded (${this.dailyLimit}/day)`);
      throw new ServiceUnavailableException(MessageCode.GEO_SEARCH_UNAVAILABLE);
    }

    const params = new URLSearchParams({
      apikey: this.apiKey,
      refid: cleanRefId,
    });

    try {
      const response = await this.http.fetch(`${VIETMAP_PLACE_URL}?${params.toString()}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(`VietMap place details HTTP ${response.status}`);
      }
      const payload: unknown = await response.json();
      if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
        throw new Error('VietMap place details invalid payload');
      }
      const data = payload as Record<string, unknown>;
      const lat = data.lat;
      const lng = data.lng;
      if (
        typeof lat !== 'number' ||
        typeof lng !== 'number' ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lng)
      ) {
        throw new Error('VietMap place details missing coordinates');
      }

      const details: PlaceDetailsResult = {
        placeId: cleanRefId,
        lat: roundTo(lat, 6),
        lng: roundTo(lng, 6),
        formattedAddress: buildFormattedAddress(data),
      };
      this.detailsCache.set(cleanRefId, details);
      return details;
    } catch (error: unknown) {
      this.logger.warn(
        `VietMap place details failed: ${sanitizeLog(describeError(error))}`,
      );
      throw new ServiceUnavailableException(MessageCode.GEO_SEARCH_UNAVAILABLE);
    }
  }

  private consumeQuota(sku: QuotaSku): boolean {
    const today = new Date().toISOString().slice(0, 10);
    if (today !== this.quotaDate) {
      this.quotaDate = today;
      this.quotaCounts.autocomplete = 0;
      this.quotaCounts.details = 0;
    }
    if (this.quotaCounts[sku] >= this.dailyLimit) {
      return false;
    }
    this.quotaCounts[sku] += 1;
    return true;
  }
}

function parseDailyLimit(raw: unknown): number {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0) {
    return raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number.parseInt(trimmed, 10);
      if (Number.isSafeInteger(parsed) && parsed >= 0) {
        return parsed;
      }
    }
  }
  return DEFAULT_DAILY_LIMIT;
}

/** Picks the last address segment as a concise region label, or `null`. */
export function extractVietmapRegion(address?: string | null): string | null {
  if (typeof address !== 'string') {
    return null;
  }
  const segments = address
    .split(',')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
  const last = segments[segments.length - 1];
  if (last === undefined) {
    return null;
  }
  const stripped = last.replace(/^(?:thành phố|tỉnh|tp\.?)\s*/iu, '').trim();
  if (stripped.length === 0) {
    return null;
  }
  const key = normalizeText(stripped.toLowerCase());
  if (key === 'ho chi minh' || key === 'ho chi minh city' || key === 'sai gon') {
    return 'TP.HCM';
  }
  if (key === 'ha noi' || key === 'hanoi') {
    return 'Hà Nội';
  }
  if (key === 'da nang' || key === 'danang') {
    return 'Đà Nẵng';
  }
  return stripped;
}

function buildFormattedAddress(data: Record<string, unknown>): string {
  const display = readText(data.display);
  if (display.length > 0) {
    return display;
  }
  const parts = [data.line, data.ward, data.district, data.city]
    .map((value) => readText(value))
    .filter((value) => value.length > 0);
  if (parts.length > 0) {
    return parts.join(', ');
  }
  return readText(data.name);
}

function readText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const cause = error.cause;
  if (cause instanceof Error && cause.message.length > 0) {
    return `${error.message} (cause: ${cause.message})`;
  }
  return error.message;
}

/** Removes embedded API keys from log lines. */
export function sanitizeLog(message: string): string {
  return message.replace(/(api_key|apikey|key)=[^&\s]+/gi, '$1=REDACTED');
}

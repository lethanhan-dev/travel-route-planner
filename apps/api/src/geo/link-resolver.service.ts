import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  extractGoogleMapsPlaceName,
  parseMapLink,
  MessageCode,
  type ResolvedMapLink,
} from '@travel-planner/shared';
import { HttpClient } from './http-client.js';
import { assertSafeMapUrl, MAX_REDIRECTS } from './ssrf-guard.js';

const COORD_PATTERNS = [
  /!3d(-?\d{1,3}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/,
  /@(-?\d{1,3}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/,
  /[?&](?:q|ll|destination|center)=(-?\d{1,3}(?:\.\d+)?)(?:,|%2C)(-?\d{1,3}(?:\.\d+)?)/,
];

const RAW_DECIMAL_COORDS_PATTERN = /^\s*-?\d{1,3}(?:\.\d+)?\s*,\s*-?\d{1,3}(?:\.\d+)?\s*$/;
const DMS_COORDS_PATTERN = /°.*[NSEW]/i;

@Injectable()
export class LinkResolverService {
  private readonly logger = new Logger(LinkResolverService.name);

  constructor(private readonly http: HttpClient) {}

  /**
   * Follows up to `MAX_REDIRECTS` manually, re-validating each hop against the
   * host allowlist so a shortlink can never be redirected to an internal host.
   */
  async resolve(rawUrl: string): Promise<ResolvedMapLink> {
    let current = assertSafeMapUrl(rawUrl).toString();
    const visited = new Set<string>([current]);
    let name: string | null = extractGoogleMapsPlaceName(current);

    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const direct = extractCoordinates(current);
      if (direct) {
        return { ...direct, ...(name ? { name } : {}), source: 'google-maps', resolvedFrom: rawUrl };
      }

      let response: Response;
      try {
        response = await this.http.fetch(current, {
          method: 'GET',
          redirect: 'manual',
          headers: {
            'User-Agent': 'travel-route-planner/0.1 (+link-resolver)',
            Accept: 'text/html,application/xhtml+xml',
          },
          signal: AbortSignal.timeout(5_000),
        });
      } catch (error: unknown) {
        this.logger.warn(`Không thể tải ${current}: ${describe(error)}`);
        throw new BadRequestException(MessageCode.GEO_FETCH_FAILED);
      }

      const location = response.headers.get('location');
      if (isRedirect(response.status, location)) {
        current = assertSafeMapUrl(new URL(location, current).toString()).toString();
        if (visited.has(current)) {
          throw new BadRequestException(MessageCode.GEO_REDIRECT_LOOP);
        }
        visited.add(current);
        name = name ?? extractGoogleMapsPlaceName(current);
        continue;
      }

      const fromBody = await extractFromBody(response);
      if (fromBody) {
        const resolvedName = name ?? fromBody.name ?? null;
        return {
          lat: fromBody.lat,
          lng: fromBody.lng,
          ...(resolvedName ? { name: resolvedName } : {}),
          source: 'google-maps',
          resolvedFrom: rawUrl,
        };
      }

      const parsed = parseMapLink(current);
      if (parsed.kind === 'coordinates') {
        const resolvedName = name ?? parsed.name ?? null;
        return {
          lat: parsed.lat,
          lng: parsed.lng,
          ...(resolvedName ? { name: resolvedName } : {}),
          source: 'google-maps',
          resolvedFrom: rawUrl,
        };
      }

      throw new NotFoundException(MessageCode.GEO_COORDS_NOT_FOUND);
    }

    throw new BadRequestException(MessageCode.GEO_REDIRECT_LIMIT);
  }
}

function isRedirect(status: number, location: string | null): location is string {
  return status >= 300 && status < 400 && typeof location === 'string' && location.length > 0;
}

function extractCoordinates(value: string): { lat: number; lng: number } | null {
  for (const pattern of COORD_PATTERNS) {
    const match = pattern.exec(value);
    if (match) {
      const lat = Number(match[1]);
      const lng = Number(match[2]);
      if (isValidCoordinate(lat, lng)) {
        return { lat, lng };
      }
    }
  }
  const parsed = parseMapLink(value);
  return parsed.kind === 'coordinates' ? { lat: parsed.lat, lng: parsed.lng } : null;
}

async function extractFromBody(
  response: Response,
): Promise<{ lat: number; lng: number; name?: string | null } | null> {
  if (!(response.headers.get('content-type') ?? '').includes('text/html')) {
    return null;
  }
  let html: string;
  try {
    html = await response.text();
  } catch {
    return null;
  }
  const coords = extractCoordinates(html);
  if (!coords) {
    return null;
  }
  return { ...coords, name: extractTitleName(html) };
}

/** Extracts and cleans a place name from `og:title` / `<title>` metadata. */
function extractTitleName(html: string): string | null {
  const ogTitle =
    /<meta[^>]*property=["']og:title["'][^>]*content=["']([^"']*)["'][^>]*>/i.exec(html) ??
    /<meta[^>]*content=["']([^"']*)["'][^>]*property=["']og:title["'][^>]*>/i.exec(html);
  if (ogTitle?.[1]) {
    return cleanPlaceName(decodeHtmlEntities(ogTitle[1]));
  }

  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return title?.[1] ? cleanPlaceName(decodeHtmlEntities(title[1])) : null;
}

function cleanPlaceName(rawTitle: string): string | null {
  let title = rawTitle.replace(/\s+/g, ' ').trim();
  title = title.replace(/\s*[-·]\s*Google Maps$/i, '').trim();
  if (title.length === 0 || /^Google Maps$/i.test(title)) {
    return null;
  }
  if (RAW_DECIMAL_COORDS_PATTERN.test(title) || DMS_COORDS_PATTERN.test(title)) {
    return null;
  }
  return title;
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function isValidCoordinate(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

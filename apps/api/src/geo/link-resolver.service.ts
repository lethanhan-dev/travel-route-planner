import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { parseMapLink, type ResolvedMapLink } from '@travel-planner/shared';
import { HttpClient } from './http-client.js';
import { assertSafeMapUrl, MAX_REDIRECTS } from './ssrf-guard.js';

const COORD_PATTERNS = [
  /!3d(-?\d{1,3}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/,
  /@(-?\d{1,3}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/,
  /[?&](?:q|ll|destination|center)=(-?\d{1,3}(?:\.\d+)?)(?:,|%2C)(-?\d{1,3}(?:\.\d+)?)/,
];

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

    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const direct = extractCoordinates(current);
      if (direct) {
        return { ...direct, source: 'google-maps', resolvedFrom: rawUrl };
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
        throw new BadRequestException('Không thể mở liên kết bản đồ');
      }

      const location = response.headers.get('location');
      if (isRedirect(response.status, location)) {
        current = assertSafeMapUrl(new URL(location, current).toString()).toString();
        if (visited.has(current)) {
          throw new BadRequestException('Liên kết chuyển hướng lặp vô hạn');
        }
        visited.add(current);
        continue;
      }

      const fromBody = extractCoordinates(current) ?? (await extractFromBody(response));
      if (fromBody) {
        return { ...fromBody, source: 'google-maps', resolvedFrom: rawUrl };
      }

      const parsed = parseMapLink(current);
      if (parsed.kind === 'coordinates') {
        return {
          lat: parsed.lat,
          lng: parsed.lng,
          source: 'google-maps',
          resolvedFrom: rawUrl,
        };
      }

      throw new NotFoundException('Không tìm thấy toạ độ trong liên kết');
    }

    throw new BadRequestException(
      `Vượt quá số lần chuyển hướng cho phép (${MAX_REDIRECTS})`,
    );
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
): Promise<{ lat: number; lng: number } | null> {
  if (!(response.headers.get('content-type') ?? '').includes('text/html')) {
    return null;
  }
  try {
    const html = await response.text();
    return extractCoordinates(html);
  } catch {
    return null;
  }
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

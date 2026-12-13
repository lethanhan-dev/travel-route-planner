import { isValidGeoPoint } from './geo.js';
import { MessageCode } from './messages.js';
import type { MapLinkParserResult, MapLinkStrategy } from './types.js';

export const SHORTLINK_HOSTS = ['maps.app.goo.gl'] as const;

const COORD_PATTERN = String.raw`(-?\d{1,3}(?:\.\d+)?)`;

const PIN_PATTERN = new RegExp(String.raw`!3d${COORD_PATTERN}!4d${COORD_PATTERN}`);
const VIEWPORT_PATTERN = new RegExp(String.raw`@${COORD_PATTERN},${COORD_PATTERN}`);
const QUERY_PATTERN = new RegExp(
  String.raw`[?&](?:q|ll|destination|query|center)=${COORD_PATTERN}(?:,|%2C)${COORD_PATTERN}`,
  'i',
);
const RAW_PATTERN = new RegExp(String.raw`^\s*${COORD_PATTERN}\s*,\s*${COORD_PATTERN}\s*$`);

/**
 * Parses coordinates out of a Google Maps / raw coordinate string.
 *
 * Priority: exact pin (`!3d..!4d..`) → viewport (`@lat,lng`) → query params
 * (`q`/`ll`/`destination`) → bare `lat, lng`.
 */
export function parseMapLink(input: string): MapLinkParserResult {
  const raw = input.trim();
  if (raw.length === 0) {
    return { kind: 'unsupported', reason: MessageCode.GEO_INVALID_URL };
  }

  const shortlink = detectShortlink(raw);
  if (shortlink) {
    return { kind: 'shortlink', url: shortlink };
  }

  const attempts: Array<{ strategy: MapLinkStrategy; pattern: RegExp }> = [
    { strategy: 'pin', pattern: PIN_PATTERN },
    { strategy: 'viewport', pattern: VIEWPORT_PATTERN },
    { strategy: 'query', pattern: QUERY_PATTERN },
    { strategy: 'raw', pattern: RAW_PATTERN },
  ];

  for (const { strategy, pattern } of attempts) {
    const match = pattern.exec(raw);
    const point = match ? toPoint(match[1], match[2]) : null;
    if (point) {
      return { kind: 'coordinates', ...point, strategy };
    }
  }

  return { kind: 'unsupported', reason: MessageCode.GEO_COORDS_NOT_FOUND };
}

/** Returns a normalized URL when `input` is a known Google Maps shortlink. */
export function detectShortlink(input: string): string | null {
  const trimmed = input.trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  const hostname = parsed.hostname.toLowerCase();
  const isShort = SHORTLINK_HOSTS.includes(
    hostname as (typeof SHORTLINK_HOSTS)[number],
  );
  const isLegacyMapsShort =
    hostname === 'goo.gl' && parsed.pathname.toLowerCase().startsWith('/maps');
  return isShort || isLegacyMapsShort ? trimmed : null;
}

function toPoint(
  latRaw: string | undefined,
  lngRaw: string | undefined,
): { lat: number; lng: number } | null {
  if (latRaw === undefined || lngRaw === undefined) {
    return null;
  }
  const lat = Number(latRaw);
  const lng = Number(lngRaw);
  const candidate = { lat, lng };
  return isValidGeoPoint(candidate) ? candidate : null;
}

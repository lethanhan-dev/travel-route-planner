import { BadRequestException } from '@nestjs/common';
import { MessageCode } from '@travel-planner/shared';

/** Google Maps hosts that are allowed as map-link inputs. */
export const ALLOWED_MAP_HOSTS = [
  'maps.app.goo.gl',
  'goo.gl',
  'www.google.com',
  'maps.google.com',
  'google.com',
] as const;

export const MAX_REDIRECTS = 3;

const PRIVATE_IPV4_PATTERNS = [
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^0\./,
];

export function isPrivateHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost')) {
    return true;
  }
  if (host.includes(':')) {
    return /^\[?::1?\]?$/.test(host) || host.startsWith('[');
  }
  return PRIVATE_IPV4_PATTERNS.some((pattern) => pattern.test(host));
}

/**
 * Validates a user-supplied map URL before any outbound request:
 * `https:` only, allowlisted host, no private/loopback address.
 */
export function assertSafeMapUrl(raw: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new BadRequestException(MessageCode.GEO_INVALID_URL);
  }

  if (parsed.protocol !== 'https:') {
    throw new BadRequestException(MessageCode.GEO_HTTPS_ONLY);
  }

  const hostname = parsed.hostname.toLowerCase();
  if (isPrivateHostname(hostname)) {
    throw new BadRequestException(MessageCode.GEO_PRIVATE_HOST);
  }
  if (!ALLOWED_MAP_HOSTS.includes(hostname as (typeof ALLOWED_MAP_HOSTS)[number])) {
    throw new BadRequestException(MessageCode.GEO_HOST_NOT_ALLOWED);
  }

  return parsed;
}

import type { CookieOptions, Request, Response } from 'express';

/** `httpOnly` cookie holding the opaque refresh token. */
export const REFRESH_COOKIE_NAME = 'trp_refresh';

/** `httpOnly` cookie holding the signed OAuth state before redirecting to Google. */
export const OAUTH_STATE_COOKIE_NAME = 'trp_oauth_state';

/** How long the OAuth state cookie stays valid (10 minutes). */
export const OAUTH_STATE_TTL_MS = 10 * 60 * 1_000;

/**
 * Cookie attributes for the first-party setup (Vercel `/api` rewrite + localhost).
 *
 * `path` MUST stay `'/'`: the browser has to send the cookie both to
 * `/auth/refresh` (local API) and to `/api/auth/refresh` (behind the rewrite).
 */
export function refreshCookieOptions(
  rememberMe: boolean,
  expiresAt: Date,
): CookieOptions {
  const options: CookieOptions = {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  };
  if (rememberMe) {
    options.maxAge = Math.max(0, expiresAt.getTime() - Date.now());
  }
  return options;
}

/** Same attributes as `refreshCookieOptions` so browsers match the cookie. */
export function clearRefreshCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  };
}

export function setRefreshCookie(
  response: Response,
  token: string,
  rememberMe: boolean,
  expiresAt: Date,
): void {
  response.cookie(REFRESH_COOKIE_NAME, token, refreshCookieOptions(rememberMe, expiresAt));
}

export function clearRefreshCookie(response: Response): void {
  response.clearCookie(REFRESH_COOKIE_NAME, clearRefreshCookieOptions());
}

export function readRefreshCookie(request: Request): string | undefined {
  const cookies: unknown = request.cookies;
  if (typeof cookies !== 'object' || cookies === null) {
    return undefined;
  }
  const value = (cookies as Record<string, unknown>)[REFRESH_COOKIE_NAME];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function setOAuthStateCookie(response: Response, value: string): void {
  response.cookie(OAUTH_STATE_COOKIE_NAME, value, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: OAUTH_STATE_TTL_MS,
  });
}

export function clearOAuthStateCookie(response: Response): void {
  response.clearCookie(OAUTH_STATE_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  });
}

export function readOAuthStateCookie(request: Request): string | undefined {
  const cookies: unknown = request.cookies;
  if (typeof cookies !== 'object' || cookies === null) {
    return undefined;
  }
  const value = (cookies as Record<string, unknown>)[OAUTH_STATE_COOKIE_NAME];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

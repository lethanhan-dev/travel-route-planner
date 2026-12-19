import {
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MessageCode } from '@travel-planner/shared';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { OAUTH_STATE_TTL_MS } from './auth.cookies.js';

export interface GoogleUserProfile {
  sub: string;
  email: string;
  name?: string;
  emailVerified: true;
}

export interface GoogleAuthorizationRequest {
  authorizeUrl: string;
  stateCookie: string;
}

export type OAuthRedirectResult =
  | { ok: true }
  | { ok: false; error: MessageCode };

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const FETCH_TIMEOUT_MS = 8_000;
const DEFAULT_FRONTEND_ORIGIN = 'http://localhost:5173';

@Injectable()
export class GoogleOAuthService {
  constructor(private readonly configService: ConfigService) {}

  isConfigured(): boolean {
    return (
      isNonEmpty(this.configService.get<string>('GOOGLE_CLIENT_ID')) &&
      isNonEmpty(this.configService.get<string>('GOOGLE_CLIENT_SECRET')) &&
      isNonEmpty(this.configService.get<string>('GOOGLE_CALLBACK_URL'))
    );
  }

  createAuthorizationRequest(): GoogleAuthorizationRequest {
    if (!this.isConfigured()) {
      throw new ServiceUnavailableException(MessageCode.AUTH_GOOGLE_NOT_CONFIGURED);
    }

    const clientId = (this.configService.get<string>('GOOGLE_CLIENT_ID') ?? '').trim();
    const callbackUrl = stripTrailingSlashes(
      (this.configService.get<string>('GOOGLE_CALLBACK_URL') ?? '').trim(),
    );

    const state = randomBytes(32).toString('base64url');
    const codeVerifier = randomBytes(32).toString('base64url');
    const codeChallenge = createHash('sha256')
      .update(codeVerifier)
      .digest('base64url');

    const payload = { state, codeVerifier, exp: Date.now() + OAUTH_STATE_TTL_MS };
    const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');

    const signingKey = createHmac('sha256', this.jwtSecret)
      .update('oauth-state-v1')
      .digest();
    const signature = createHmac('sha256', signingKey)
      .update(encodedPayload)
      .digest('base64url');
    const stateCookie = `${encodedPayload}.${signature}`;

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: callbackUrl,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });

    return {
      authorizeUrl: `${GOOGLE_AUTH_URL}?${params.toString()}`,
      stateCookie,
    };
  }

  verifyStateCookie(
    rawCookie: string | undefined,
    returnedState: string | undefined,
  ): { codeVerifier: string } {
    const invalid = (): never => {
      throw new UnauthorizedException(MessageCode.AUTH_GOOGLE_INVALID_STATE);
    };

    if (typeof rawCookie !== 'string' || rawCookie.length === 0) {
      return invalid();
    }

    const segments = rawCookie.split('.');
    if (segments.length !== 2) {
      return invalid();
    }
    const encodedPayload = segments[0];
    const providedSig = segments[1];
    if (encodedPayload.length === 0 || providedSig.length === 0) {
      return invalid();
    }

    const signingKey = createHmac('sha256', this.jwtSecret)
      .update('oauth-state-v1')
      .digest();
    const expectedSig = createHmac('sha256', signingKey)
      .update(encodedPayload)
      .digest('base64url');
    if (!timingSafeEqualStrings(expectedSig, providedSig)) {
      return invalid();
    }

    let payload: unknown;
    try {
      payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
    } catch {
      return invalid();
    }

    if (typeof payload !== 'object' || payload === null) {
      return invalid();
    }
    const record = payload as Record<string, unknown>;
    const state = record.state;
    const codeVerifier = record.codeVerifier;
    const exp = record.exp;

    if (typeof state !== 'string' || state.length === 0) {
      return invalid();
    }
    if (typeof codeVerifier !== 'string' || codeVerifier.length === 0) {
      return invalid();
    }
    if (typeof exp !== 'number' || !Number.isFinite(exp) || exp <= Date.now()) {
      return invalid();
    }
    if (typeof returnedState !== 'string' || returnedState.length === 0) {
      return invalid();
    }
    if (!timingSafeEqualStrings(state, returnedState)) {
      return invalid();
    }

    return { codeVerifier };
  }

  async exchangeCodeForProfile(
    code: string,
    codeVerifier: string,
    fetchImpl: typeof fetch = fetch,
  ): Promise<GoogleUserProfile> {
    if (!this.isConfigured()) {
      throw new ServiceUnavailableException(MessageCode.AUTH_GOOGLE_NOT_CONFIGURED);
    }

    const clientId = (this.configService.get<string>('GOOGLE_CLIENT_ID') ?? '').trim();
    const clientSecret = (
      this.configService.get<string>('GOOGLE_CLIENT_SECRET') ?? ''
    ).trim();
    const callbackUrl = stripTrailingSlashes(
      (this.configService.get<string>('GOOGLE_CALLBACK_URL') ?? '').trim(),
    );

    try {
      const tokenResponse = await fetchWithTimeout(
        fetchImpl,
        GOOGLE_TOKEN_URL,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            code,
            client_id: clientId,
            client_secret: clientSecret,
            redirect_uri: callbackUrl,
            grant_type: 'authorization_code',
            code_verifier: codeVerifier,
          }),
        },
        FETCH_TIMEOUT_MS,
      );

      if (!tokenResponse.ok) {
        throw new UnauthorizedException(MessageCode.AUTH_GOOGLE_FAILED);
      }
      const tokenPayload = await readJsonObject(tokenResponse);
      const accessToken = tokenPayload.access_token;
      if (typeof accessToken !== 'string' || accessToken.length === 0) {
        throw new UnauthorizedException(MessageCode.AUTH_GOOGLE_FAILED);
      }

      const userResponse = await fetchWithTimeout(
        fetchImpl,
        GOOGLE_USERINFO_URL,
        { headers: { Authorization: `Bearer ${accessToken}` } },
        FETCH_TIMEOUT_MS,
      );

      if (!userResponse.ok) {
        throw new UnauthorizedException(MessageCode.AUTH_GOOGLE_FAILED);
      }
      const userPayload = await readJsonObject(userResponse);
      const sub = userPayload.sub;
      const email = userPayload.email;
      const emailVerified = userPayload.email_verified;
      const name = userPayload.name;

      if (typeof sub !== 'string' || sub.length === 0) {
        throw new UnauthorizedException(MessageCode.AUTH_GOOGLE_FAILED);
      }
      if (typeof email !== 'string' || email.length === 0) {
        throw new UnauthorizedException(MessageCode.AUTH_GOOGLE_FAILED);
      }
      if (typeof emailVerified !== 'boolean') {
        throw new UnauthorizedException(MessageCode.AUTH_GOOGLE_FAILED);
      }
      if (emailVerified !== true) {
        throw new UnauthorizedException(MessageCode.AUTH_GOOGLE_EMAIL_UNVERIFIED);
      }

      return {
        sub,
        email,
        ...(typeof name === 'string' ? { name } : {}),
        emailVerified: true,
      };
    } catch (error: unknown) {
      if (error instanceof UnauthorizedException) {
        throw error;
      }
      if (error instanceof ServiceUnavailableException) {
        throw error;
      }
      throw new UnauthorizedException(MessageCode.AUTH_GOOGLE_FAILED);
    }
  }

  buildFrontendRedirectUrl(result: OAuthRedirectResult): string {
    const origin = this.frontendOrigin;
    if (result.ok) {
      return `${origin}/?oauth=google_success`;
    }
    return `${origin}/?oauth_error=${encodeURIComponent(result.error)}`;
  }

  private get jwtSecret(): string {
    return this.configService.getOrThrow<string>('JWT_SECRET');
  }

  private get frontendOrigin(): string {
    const configured = this.configService.get<string>('FRONTEND_URL');
    if (typeof configured === 'string' && configured.trim().length > 0) {
      return stripTrailingSlashes(configured.trim());
    }
    const corsOrigin = this.configService.get<string>('CORS_ORIGIN');
    if (typeof corsOrigin === 'string') {
      const first = corsOrigin
        .split(',')
        .map((origin) => origin.trim())
        .find((origin) => origin.length > 0);
      if (first) {
        return stripTrailingSlashes(first);
      }
    }
    return DEFAULT_FRONTEND_ORIGIN;
  }
}

function isNonEmpty(value: string | undefined): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function stripTrailingSlashes(value: string): string {
  return value.replace(/\/+$/, '');
}

function timingSafeEqualStrings(a: string, b: string): boolean {
  const aBuffer = Buffer.from(a);
  const bBuffer = Buffer.from(b);
  if (aBuffer.length !== bBuffer.length) {
    return false;
  }
  return timingSafeEqual(aBuffer, bBuffer);
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function readJsonObject(response: Response): Promise<Record<string, unknown>> {
  const data: unknown = await response.json();
  if (typeof data !== 'object' || data === null) {
    throw new UnauthorizedException(MessageCode.AUTH_GOOGLE_FAILED);
  }
  return data as Record<string, unknown>;
}

import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { MessageCode } from '@travel-planner/shared';
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { OAUTH_STATE_TTL_MS } from './auth.cookies.js';
import { GoogleOAuthService } from './google-oauth.service.js';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';

function createService(env: Record<string, string | undefined>): GoogleOAuthService {
  const config = {
    get: vi.fn((key: string) => env[key]),
    getOrThrow: vi.fn((key: string) => {
      const value = env[key];
      if (value === undefined) {
        throw new TypeError(`Configuration key "${key}" does not exist`);
      }
      return value;
    }),
  } as unknown as ConfigService;
  return new GoogleOAuthService(config);
}

function configuredEnv(): Record<string, string> {
  return {
    GOOGLE_CLIENT_ID: 'client-id-123',
    GOOGLE_CLIENT_SECRET: 'client-secret-456',
    GOOGLE_CALLBACK_URL: 'https://api.example.com/auth/google/callback/',
    JWT_SECRET: 'unit-test-jwt-secret',
  };
}

function catchSync(fn: () => unknown): unknown {
  try {
    fn();
    return undefined;
  } catch (error) {
    return error;
  }
}

function expectInvalidState(fn: () => unknown): void {
  const error = catchSync(fn);
  expect(error).toBeInstanceOf(UnauthorizedException);
  expect((error as UnauthorizedException).message).toBe(MessageCode.AUTH_GOOGLE_INVALID_STATE);
}

function jsonResponse(body: unknown, ok = true): Response {
  return {
    ok,
    json: vi.fn().mockResolvedValue(body),
  } as unknown as Response;
}

async function expectUnauthorizedCode(
  promise: Promise<unknown>,
  code: MessageCode,
): Promise<void> {
  const error = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(UnauthorizedException);
  expect((error as UnauthorizedException).message).toBe(code);
}

describe('GoogleOAuthService', () => {
  describe('isConfigured', () => {
    it('returns true only when client id, secret and callback URL are all non-empty', () => {
      expect(createService(configuredEnv()).isConfigured()).toBe(true);
    });

    it('returns false when any credential is missing or whitespace-only', () => {
      const keys = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_CALLBACK_URL'] as const;
      for (const key of keys) {
        expect(createService({ ...configuredEnv(), [key]: undefined }).isConfigured()).toBe(false);
        expect(createService({ ...configuredEnv(), [key]: '   ' }).isConfigured()).toBe(false);
      }
      expect(createService({}).isConfigured()).toBe(false);
    });
  });

  describe('createAuthorizationRequest', () => {
    it('throws ServiceUnavailableException when Google OAuth is not configured', () => {
      const service = createService({});
      const error = catchSync(() => service.createAuthorizationRequest());
      expect(error).toBeInstanceOf(ServiceUnavailableException);
      expect((error as ServiceUnavailableException).message).toBe(
        MessageCode.AUTH_GOOGLE_NOT_CONFIGURED,
      );
    });

    it('builds a PKCE authorization URL and a signed two-segment state cookie', () => {
      const service = createService(configuredEnv());
      const { authorizeUrl, stateCookie } = service.createAuthorizationRequest();

      const url = new URL(authorizeUrl);
      expect(url.origin + url.pathname).toBe(GOOGLE_AUTH_URL);
      expect(url.searchParams.get('client_id')).toBe('client-id-123');
      expect(url.searchParams.get('redirect_uri')).toBe(
        'https://api.example.com/auth/google/callback',
      );
      expect(url.searchParams.get('response_type')).toBe('code');
      expect(url.searchParams.get('scope')).toBe('openid email profile');
      expect(url.searchParams.get('code_challenge_method')).toBe('S256');
      expect(url.searchParams.get('prompt')).toBe('select_account');
      expect(url.searchParams.get('state')).toBeTruthy();
      expect(url.searchParams.get('code_challenge')).toBeTruthy();

      expect(stateCookie.split('.')).toHaveLength(2);
    });
  });

  describe('verifyStateCookie', () => {
    it('returns the original code verifier whose hash matches the code challenge', () => {
      const service = createService(configuredEnv());
      const { authorizeUrl, stateCookie } = service.createAuthorizationRequest();
      const url = new URL(authorizeUrl);
      const state = url.searchParams.get('state')!;
      const codeChallenge = url.searchParams.get('code_challenge')!;

      const { codeVerifier } = service.verifyStateCookie(stateCookie, state);

      expect(codeVerifier).toBeTruthy();
      expect(createHash('sha256').update(codeVerifier).digest('base64url')).toBe(codeChallenge);
    });

    it('rejects a missing cookie and malformed cookies', () => {
      const service = createService(configuredEnv());
      const { authorizeUrl } = service.createAuthorizationRequest();
      const state = new URL(authorizeUrl).searchParams.get('state')!;

      expectInvalidState(() => service.verifyStateCookie(undefined, state));
      expectInvalidState(() => service.verifyStateCookie('', state));
      expectInvalidState(() => service.verifyStateCookie('single-segment', state));
      expectInvalidState(() => service.verifyStateCookie('a.b.c', state));
    });

    it('rejects tampered payloads and signatures', () => {
      const service = createService(configuredEnv());
      const { authorizeUrl, stateCookie } = service.createAuthorizationRequest();
      const state = new URL(authorizeUrl).searchParams.get('state')!;
      const [payload, signature] = stateCookie.split('.') as [string, string];

      const tamperedPayload = Buffer.from(
        JSON.stringify({ state: 'attacker', codeVerifier: 'x', exp: Date.now() + 60_000 }),
      ).toString('base64url');
      expectInvalidState(() => service.verifyStateCookie(`${tamperedPayload}.${signature}`, state));

      const tamperedSignature = signature.replace(/./g, 'A');
      expectInvalidState(() => service.verifyStateCookie(`${payload}.${tamperedSignature}`, state));
    });

    it('rejects a mismatched or missing returned state', () => {
      const service = createService(configuredEnv());
      const { stateCookie } = service.createAuthorizationRequest();

      expectInvalidState(() => service.verifyStateCookie(stateCookie, 'some-other-state'));
      expectInvalidState(() => service.verifyStateCookie(stateCookie, undefined));
    });

    it('rejects an expired state cookie', () => {
      vi.useFakeTimers();
      try {
        const service = createService(configuredEnv());
        const { authorizeUrl, stateCookie } = service.createAuthorizationRequest();
        const state = new URL(authorizeUrl).searchParams.get('state')!;

        vi.advanceTimersByTime(OAUTH_STATE_TTL_MS + 1);

        expectInvalidState(() => service.verifyStateCookie(stateCookie, state));
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('exchangeCodeForProfile', () => {
    it('exchanges the code and fetches the verified Google profile', async () => {
      const service = createService(configuredEnv());
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(jsonResponse({ access_token: 'google-access-token' }))
        .mockResolvedValueOnce(
          jsonResponse({
            sub: 'google-sub-1',
            email: 'g@example.com',
            email_verified: true,
            name: 'G User',
          }),
        );

      const profile = await service.exchangeCodeForProfile('auth-code', 'verifier-xyz', fetchMock);

      expect(profile).toEqual({
        sub: 'google-sub-1',
        email: 'g@example.com',
        name: 'G User',
        emailVerified: true,
      });

      const tokenCall = fetchMock.mock.calls[0];
      const userinfoCall = fetchMock.mock.calls[1];
      expect(tokenCall?.[0]).toBe(GOOGLE_TOKEN_URL);
      const tokenInit = tokenCall?.[1] as RequestInit;
      expect(tokenInit.method).toBe('POST');
      expect(tokenInit.headers).toEqual({ 'Content-Type': 'application/x-www-form-urlencoded' });
      const body = tokenInit.body as URLSearchParams;
      expect(body.get('code')).toBe('auth-code');
      expect(body.get('code_verifier')).toBe('verifier-xyz');
      expect(body.get('grant_type')).toBe('authorization_code');
      expect(body.get('client_id')).toBe('client-id-123');

      expect(userinfoCall?.[0]).toBe(GOOGLE_USERINFO_URL);
      const userinfoInit = userinfoCall?.[1] as RequestInit;
      expect(userinfoInit.headers).toEqual({ Authorization: 'Bearer google-access-token' });
    });

    it('rejects an unverified email', async () => {
      const service = createService(configuredEnv());
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(jsonResponse({ access_token: 'token' }))
        .mockResolvedValueOnce(
          jsonResponse({ sub: 's', email: 'g@example.com', email_verified: false }),
        );

      await expectUnauthorizedCode(
        service.exchangeCodeForProfile('code', 'verifier', fetchMock),
        MessageCode.AUTH_GOOGLE_EMAIL_UNVERIFIED,
      );
    });

    it('rejects a non-2xx token response', async () => {
      const service = createService(configuredEnv());
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(jsonResponse({}, false));

      await expectUnauthorizedCode(
        service.exchangeCodeForProfile('code', 'verifier', fetchMock),
        MessageCode.AUTH_GOOGLE_FAILED,
      );
    });

    it('rejects a token response without an access token', async () => {
      const service = createService(configuredEnv());
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(jsonResponse({}));

      await expectUnauthorizedCode(
        service.exchangeCodeForProfile('code', 'verifier', fetchMock),
        MessageCode.AUTH_GOOGLE_FAILED,
      );
    });

    it('rejects a non-2xx userinfo response', async () => {
      const service = createService(configuredEnv());
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(jsonResponse({ access_token: 'token' }))
        .mockResolvedValueOnce(jsonResponse({}, false));

      await expectUnauthorizedCode(
        service.exchangeCodeForProfile('code', 'verifier', fetchMock),
        MessageCode.AUTH_GOOGLE_FAILED,
      );
    });

    it('rejects a userinfo response missing sub or email', async () => {
      const service = createService(configuredEnv());

      const missingSub = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(jsonResponse({ access_token: 'token' }))
        .mockResolvedValueOnce(jsonResponse({ email: 'g@example.com', email_verified: true }));
      await expectUnauthorizedCode(
        service.exchangeCodeForProfile('code', 'verifier', missingSub),
        MessageCode.AUTH_GOOGLE_FAILED,
      );

      const missingEmail = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(jsonResponse({ access_token: 'token' }))
        .mockResolvedValueOnce(jsonResponse({ sub: 's', email_verified: true }));
      await expectUnauthorizedCode(
        service.exchangeCodeForProfile('code', 'verifier', missingEmail),
        MessageCode.AUTH_GOOGLE_FAILED,
      );
    });

    it('rejects network failures from fetch', async () => {
      const service = createService(configuredEnv());
      const fetchMock = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error('network down'));

      await expectUnauthorizedCode(
        service.exchangeCodeForProfile('code', 'verifier', fetchMock),
        MessageCode.AUTH_GOOGLE_FAILED,
      );
    });
  });

  describe('buildFrontendRedirectUrl', () => {
    it('uses FRONTEND_URL, stripping trailing slashes, for success and error redirects', () => {
      const service = createService({ FRONTEND_URL: 'https://app.example.com///' });

      expect(service.buildFrontendRedirectUrl({ ok: true })).toBe(
        'https://app.example.com/?oauth=google_success',
      );
      expect(
        service.buildFrontendRedirectUrl({ ok: false, error: MessageCode.AUTH_GOOGLE_CANCELLED }),
      ).toBe('https://app.example.com/?oauth_error=AUTH_GOOGLE_CANCELLED');
    });

    it('falls back to the first CORS_ORIGIN entry and then localhost', () => {
      const corsOnly = createService({
        CORS_ORIGIN: 'https://a.example.com, https://b.example.com',
      });
      expect(corsOnly.buildFrontendRedirectUrl({ ok: true })).toBe(
        'https://a.example.com/?oauth=google_success',
      );

      const empty = createService({});
      expect(empty.buildFrontendRedirectUrl({ ok: true })).toBe(
        'http://localhost:5173/?oauth=google_success',
      );
    });
  });
});

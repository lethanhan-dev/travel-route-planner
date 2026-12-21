import { describe, expect, it, vi } from 'vitest';
import { ExportFormat, MessageCode, type AuthResponse } from '@travel-planner/shared';
import {
  ApiError,
  buildQuery,
  createApiClient,
  describeApiError,
  getGoogleAuthUrl,
  parseErrorPayload,
  type RequestOptions,
} from './api';
import { translateMessage } from '../i18n';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function textResponse(body: string, status: number, headers: Record<string, string> = {}): Response {
  return new Response(body, { status, headers });
}

function makeClient(
  handler: (url: string, init: RequestInit) => Response | Promise<Response>,
  token: string | null = null,
): {
  client: ReturnType<typeof createApiClient>;
  calls: Array<{ url: string; init: RequestInit }>;
  onUnauthorized: ReturnType<typeof vi.fn>;
} {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const onUnauthorized = vi.fn();
  const client = createApiClient({
    baseUrl: 'http://api.test',
    getToken: () => token,
    onUnauthorized,
    fetchImpl: ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const safeInit = init ?? {};
      calls.push({ url, init: safeInit });
      return Promise.resolve(handler(url, safeInit));
    }) as typeof fetch,
  });
  return { client, calls, onUnauthorized };
}

describe('ApiError', () => {
  it('keeps status, message and details', () => {
    const error = new ApiError(400, 'Dữ liệu không hợp lệ.', ['email sai', 'password ngắn']);
    expect(error.status).toBe(400);
    expect(error.message).toBe('Dữ liệu không hợp lệ.');
    expect(error.details).toEqual(['email sai', 'password ngắn']);
    expect(error.isValidationError).toBe(true);
    expect(error.isAuthError).toBe(false);
  });

  it('flags 401 as an auth error only', () => {
    const error = new ApiError(401, 'Hết phiên');
    expect(error.isAuthError).toBe(true);
    expect(error.isValidationError).toBe(false);
  });
});

describe('parseErrorPayload', () => {
  it('reads a single NestJS message string', () => {
    expect(parseErrorPayload({ message: 'Không tìm thấy' }, 404)).toEqual({
      message: 'Không tìm thấy',
      details: [],
    });
  });

  it('keeps every validation message from an array payload', () => {
    const parsed = parseErrorPayload({ message: ['email phải là email', 'password quá ngắn'] }, 400);
    expect(parsed.message).toBe('email phải là email');
    expect(parsed.details).toEqual(['email phải là email', 'password quá ngắn']);
  });

  it('falls back to the status MessageCode when the body is unusable', () => {
    expect(parseErrorPayload(null, 500).message).toBe(MessageCode.HTTP_SERVER_ERROR);
    expect(parseErrorPayload('not-json', 404).message).toBe(MessageCode.HTTP_NOT_FOUND);
    expect(parseErrorPayload({}, 409).message).toBe(MessageCode.HTTP_CONFLICT);
  });
});

describe('describeApiError', () => {
  it('prefers the joined validation details and translates MessageCodes', () => {
    const error = new ApiError(400, MessageCode.HTTP_BAD_REQUEST, [
      MessageCode.VALIDATION_EMAIL_INVALID,
      MessageCode.VALIDATION_PASSWORD_LENGTH,
    ]);
    expect(describeApiError(error)).toBe(
      `${translateMessage(MessageCode.VALIDATION_EMAIL_INVALID)} · ${translateMessage(MessageCode.VALIDATION_PASSWORD_LENGTH)}`,
    );
  });

  it('falls back to the error message when there are no details', () => {
    expect(describeApiError(new ApiError(404, MessageCode.TRIP_NOT_FOUND))).toBe(
      translateMessage(MessageCode.TRIP_NOT_FOUND),
    );
  });

  it('describes aborts and unknown values', () => {
    expect(describeApiError(new DOMException('aborted', 'AbortError'))).toBe(
      translateMessage(MessageCode.REQUEST_ABORTED),
    );
    expect(describeApiError(new Error('raw error'))).toBe('raw error');
    expect(describeApiError(42)).toBe(translateMessage(MessageCode.UNKNOWN_ERROR));
  });
});

describe('buildQuery', () => {
  it('returns an empty string when there is nothing to encode', () => {
    expect(buildQuery({})).toBe('');
    expect(buildQuery({ q: undefined })).toBe('');
  });

  it('encodes defined params only', () => {
    expect(buildQuery({ q: 'quán cà phê', lat: 11.94, limit: 6, lng: undefined })).toBe(
      '?q=qu%C3%A1n+c%C3%A0+ph%C3%AA&lat=11.94&limit=6',
    );
  });
});

describe('createApiClient', () => {
  it('attaches the bearer token and never the Authorization header when anonymous', async () => {
    const { client, calls } = makeClient(() => jsonResponse({ id: 'u1' }), 'jwt-token');

    await client.me();
    await client.login({ email: 'a@b.c', password: '12345678' });

    const headersOf = (index: number): Record<string, string> =>
      (calls[index]?.init.headers ?? {}) as Record<string, string>;

    expect(headersOf(0).Authorization).toBe('Bearer jwt-token');
    expect(headersOf(1).Authorization).toBeUndefined();
    expect(calls[1]?.init.method).toBe('POST');
    expect(calls[1]?.init.body).toBe(JSON.stringify({ email: 'a@b.c', password: '12345678' }));
  });

  it('omits the Authorization header when no token is stored', async () => {
    const { client, calls } = makeClient(() => jsonResponse([]), null);
    await client.listTrips();
    expect((calls[0]?.init.headers ?? {}) as Record<string, string>).not.toHaveProperty(
      'Authorization',
    );
  });

  it('clears auth and throws on 401', async () => {
    const { client, onUnauthorized } = makeClient(
      () => jsonResponse({ message: 'Unauthorized' }, 401),
      'expired',
    );

    await expect(client.listTrips()).rejects.toMatchObject({ status: 401 });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('does not clear auth for anonymous requests that 401', async () => {
    const { client, onUnauthorized } = makeClient(
      () => jsonResponse({ message: 'Sai mật khẩu' }, 401),
      'still-valid',
    );

    await expect(client.login({ email: 'a@b.c', password: 'wrong-pass' })).rejects.toBeInstanceOf(
      ApiError,
    );
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('surfaces validation details from a 400 payload', async () => {
    const { client } = makeClient(() =>
      jsonResponse({ message: ['epsKm phải <= 10', 'sectorDeg phải >= 5'] }, 400),
    );

    const error = await client.updateSettings('t1', { epsKm: 99 }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(400);
    expect((error as ApiError).details).toEqual(['epsKm phải <= 10', 'sectorDeg phải >= 5']);
    expect(describeApiError(error)).toBe('epsKm phải <= 10 · sectorDeg phải >= 5');
  });

  it('falls back to the raw body text when the error is not JSON', async () => {
    const { client } = makeClient(() => textResponse('Bad Gateway', 502, { 'Content-Type': 'text/plain' }));
    await expect(client.listTrips()).rejects.toMatchObject({
      status: 502,
      message: 'Bad Gateway',
    });
  });

  it('resolves undefined for 204 responses', async () => {
    const { client } = makeClient(() => new Response(null, { status: 204 }));
    await expect(client.deleteSpot('t1', 's1')).resolves.toBeUndefined();
  });

  it('builds trip, spot and cluster paths with encoded ids', async () => {
    const { client, calls } = makeClient(() => jsonResponse({}));

    await client.updateSpot('trip 1', 'spot/2', { name: 'A' });
    await client.renameCluster('trip 1', 'cluster-2', 'Trung tâm');

    expect(calls[0]?.url).toBe('http://api.test/trips/trip%201/spots/spot%2F2');
    expect(calls[0]?.init.method).toBe('PATCH');
    expect(calls[1]?.url).toBe('http://api.test/trips/trip%201/clusters/cluster-2');
    expect(calls[1]?.init.body).toBe(JSON.stringify({ customName: 'Trung tâm' }));
  });

  it('seeds a sample trip template by id', async () => {
    const { client, calls } = makeClient(() => jsonResponse({ id: 't1', title: 'Sài Gòn 2N1Đ' }));

    await client.seedTemplate('saigon');

    expect(calls[0]?.url).toBe('http://api.test/trips/seed/saigon');
    expect(calls[0]?.init.method).toBe('POST');
    expect(calls[0]?.init.body).toBe(JSON.stringify({}));
  });

  it('passes the abort signal to /geo/route and prepends the profile', async () => {
    const { client, calls } = makeClient(() => jsonResponse({ source: 'osrm' }));
    const controller = new AbortController();

    await client.route([{ lat: 1, lng: 2 }], controller.signal);

    expect(calls[0]?.url).toBe('http://api.test/geo/route');
    expect(calls[0]?.init.signal).toBe(controller.signal);
    expect(calls[0]?.init.body).toBe(
      JSON.stringify({ stops: [{ lat: 1, lng: 2 }], profile: 'driving' }),
    );

    const withSignal: RequestOptions = { method: 'POST', signal: controller.signal };
    expect(withSignal.signal).toBe(controller.signal);
  });

  it('reads the export filename from Content-Disposition', async () => {
    const { client, calls } = makeClient(() =>
      textResponse('{"a":1}', 200, {
        'Content-Type': 'application/json',
        'Content-Disposition': "attachment; filename*=UTF-8''%C4%90%C3%A0%20L%E1%BA%A1t.json",
      }),
    );

    const file = await client.exportTrip('t1', ExportFormat.JSON);

    expect(calls[0]?.url).toBe('http://api.test/trips/t1/export?format=json');
    expect(file.filename).toBe('Đà Lạt.json');
    expect(file.content).toBe('{"a":1}');
  });

  it('serializes the geo search query', async () => {
    const { client, calls } = makeClient(() => jsonResponse([]));
    await client.searchGeo({ q: 'cafe', lat: 11.9, lng: 108.4, limit: 6 });
    expect(calls[0]?.url).toBe('http://api.test/geo/search?q=cafe&lat=11.9&lng=108.4&limit=6');
  });

  it('posts the map link for resolution', async () => {
    const { client, calls } = makeClient(() => jsonResponse({ lat: 1, lng: 2, source: 'google-maps' }));
    await client.resolveLink('https://maps.app.goo.gl/abc');
    expect(calls[0]?.url).toBe('http://api.test/geo/resolve-link');
    expect(calls[0]?.init.body).toBe(JSON.stringify({ url: 'https://maps.app.goo.gl/abc' }));
  });

  it('marks geo calls anonymous (no Authorization, no refresh) when no token is stored', async () => {
    const { client, calls, onUnauthorized } = makeClient(
      () => jsonResponse({ message: 'Unauthorized' }, 401),
      null,
    );

    await expect(client.resolveLink('https://maps.app.goo.gl/abc')).rejects.toMatchObject({
      status: 401,
    });
    await expect(client.searchGeo({ q: 'cafe' })).rejects.toMatchObject({ status: 401 });
    await expect(client.route([{ lat: 1, lng: 2 }])).rejects.toMatchObject({ status: 401 });
    await expect(
      client.listPois({ south: 1, west: 2, north: 3, east: 4 }),
    ).rejects.toMatchObject({ status: 401 });

    calls.forEach((call) => {
      expect((call.init.headers ?? {}) as Record<string, string>).not.toHaveProperty(
        'Authorization',
      );
    });
    expect(calls.map((call) => new URL(call.url).pathname)).not.toContain('/auth/refresh');
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('attaches the bearer token to geo calls for an authenticated user', async () => {
    const { client, calls } = makeClient(() => jsonResponse({}), 'jwt-token');

    await client.searchGeo({ q: 'cafe' });

    expect((calls[0]?.init.headers ?? {}) as Record<string, string>).toHaveProperty(
      'Authorization',
      'Bearer jwt-token',
    );
  });

  it('sends cookies on every request', async () => {
    const { client, calls } = makeClient(() => jsonResponse({ id: 'u1' }), 'jwt-token');

    await client.me();
    await client.login({ email: 'a@b.c', password: '12345678' });
    await client.logout();

    expect(calls).toHaveLength(3);
    calls.forEach((call) => {
      expect(call.init.credentials).toBe('include');
    });
  });

  it('fetches auth providers anonymously without an Authorization header', async () => {
    const { client, calls } = makeClient(() => jsonResponse({ google: true }), 'jwt-token');

    await expect(client.authProviders()).resolves.toEqual({ google: true });

    expect(calls[0]?.url).toBe('http://api.test/auth/providers');
    expect(calls[0]?.init.method).toBe('GET');
    expect((calls[0]?.init.headers ?? {}) as Record<string, string>).not.toHaveProperty(
      'Authorization',
    );
  });
});

describe('createApiClient email recovery', () => {
  it('posts forgot-password anonymously with email and locale', async () => {
    const { client, calls } = makeClient(() => new Response(null, { status: 204 }), 'jwt-token');

    await expect(client.forgotPassword({ email: 'a@b.c', locale: 'vi' })).resolves.toBeUndefined();

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('http://api.test/auth/forgot-password');
    expect(calls[0]?.init.method).toBe('POST');
    expect(calls[0]?.init.body).toBe(JSON.stringify({ email: 'a@b.c', locale: 'vi' }));
    expect(calls[0]?.init.credentials).toBe('include');
    expect((calls[0]?.init.headers ?? {}) as Record<string, string>).not.toHaveProperty(
      'Authorization',
    );
  });

  it('posts reset-password anonymously with token and newPassword', async () => {
    const { client, calls } = makeClient(() => new Response(null, { status: 204 }), 'jwt-token');

    await expect(
      client.resetPassword({ token: 'reset-token-123456', newPassword: 'new-secret-123' }),
    ).resolves.toBeUndefined();

    expect(calls[0]?.url).toBe('http://api.test/auth/reset-password');
    expect(calls[0]?.init.method).toBe('POST');
    expect(calls[0]?.init.body).toBe(
      JSON.stringify({ token: 'reset-token-123456', newPassword: 'new-secret-123' }),
    );
    expect((calls[0]?.init.headers ?? {}) as Record<string, string>).not.toHaveProperty(
      'Authorization',
    );
  });

  it('posts verify-email anonymously with the token body', async () => {
    const { client, calls } = makeClient(() => new Response(null, { status: 204 }), 'jwt-token');

    await expect(client.verifyEmail('verify-token-123456')).resolves.toBeUndefined();

    expect(calls[0]?.url).toBe('http://api.test/auth/verify-email');
    expect(calls[0]?.init.method).toBe('POST');
    expect(calls[0]?.init.body).toBe(JSON.stringify({ token: 'verify-token-123456' }));
    expect((calls[0]?.init.headers ?? {}) as Record<string, string>).not.toHaveProperty(
      'Authorization',
    );
  });

  it('posts resend-verification authenticated with locale', async () => {
    const { client, calls } = makeClient(() => new Response(null, { status: 204 }), 'jwt-token');

    await expect(client.resendVerification('en')).resolves.toBeUndefined();

    expect(calls[0]?.url).toBe('http://api.test/auth/resend-verification');
    expect(calls[0]?.init.method).toBe('POST');
    expect(calls[0]?.init.body).toBe(JSON.stringify({ locale: 'en' }));
    expect((calls[0]?.init.headers ?? {}) as Record<string, string>).toHaveProperty(
      'Authorization',
      'Bearer jwt-token',
    );
  });

  it('posts resend-verification with an empty body when locale is omitted', async () => {
    const { client, calls } = makeClient(() => new Response(null, { status: 204 }), 'jwt-token');

    await expect(client.resendVerification()).resolves.toBeUndefined();

    expect(calls[0]?.init.body).toBe(JSON.stringify({}));
    expect((calls[0]?.init.headers ?? {}) as Record<string, string>).toHaveProperty(
      'Authorization',
      'Bearer jwt-token',
    );
  });

  it('passes locale through register payload', async () => {
    const { client, calls } = makeClient(() =>
      jsonResponse({
        accessToken: 't',
        expiresIn: 900,
        user: { id: 'u1', email: 'a@b.c', displayName: 'An', createdAt: '2026-01-01T00:00:00.000Z', emailVerified: false, hasPassword: true, googleLinked: false },
      }),
    );

    await client.register({
      email: 'a@b.c',
      password: '12345678',
      displayName: 'An',
      locale: 'en',
    });

    expect(calls[0]?.url).toBe('http://api.test/auth/register');
    expect(calls[0]?.init.body).toBe(
      JSON.stringify({ email: 'a@b.c', password: '12345678', displayName: 'An', locale: 'en' }),
    );
    expect((calls[0]?.init.headers ?? {}) as Record<string, string>).not.toHaveProperty(
      'Authorization',
    );
  });
});

describe('getGoogleAuthUrl', () => {
  it('trims trailing slashes and appends /auth/google', () => {
    expect(getGoogleAuthUrl('http://api.test')).toBe('http://api.test/auth/google');
    expect(getGoogleAuthUrl('http://api.test/')).toBe('http://api.test/auth/google');
    expect(getGoogleAuthUrl('http://api.test///')).toBe('http://api.test/auth/google');
  });
});

const PROFILE = {
  id: 'u1',
  email: 'a@b.c',
  displayName: 'An',
  createdAt: '2026-01-01T00:00:00.000Z',
  emailVerified: false,
  hasPassword: true,
  googleLinked: false,
};

const SESSION: AuthResponse = {
  accessToken: 'fresh-token',
  expiresIn: 900,
  user: PROFILE,
};

interface AuthHarness {
  client: ReturnType<typeof createApiClient>;
  calls: Array<{ url: string; init: RequestInit }>;
  onUnauthorized: ReturnType<typeof vi.fn>;
  onAuthRefreshed: ReturnType<typeof vi.fn>;
  setToken: (token: string | null) => void;
}

function makeAuthClient(
  handler: (url: string, init: RequestInit, attempt: number) => Response | Promise<Response>,
): AuthHarness {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const onUnauthorized = vi.fn();
  const onAuthRefreshed = vi.fn();
  let token: string | null = 'expired-token';

  const client = createApiClient({
    baseUrl: 'http://api.test',
    getToken: () => token,
    onUnauthorized,
    onAuthRefreshed,
    fetchImpl: ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const safeInit = init ?? {};
      calls.push({ url, init: safeInit });
      return Promise.resolve(handler(url, safeInit, calls.length));
    }) as typeof fetch,
  });

  return {
    client,
    calls,
    onUnauthorized,
    onAuthRefreshed,
    setToken: (next) => {
      token = next;
    },
  };
}

describe('createApiClient token refresh', () => {
  it('refreshes once on 401 and retries the original request with the new token', async () => {
    const harness = makeAuthClient((url, _init, attempt) => {
      if (url.endsWith('/auth/refresh')) {
        harness.setToken(SESSION.accessToken);
        return jsonResponse(SESSION);
      }
      if (attempt === 1) {
        return jsonResponse({ message: 'Hết phiên' }, 401);
      }
      return jsonResponse([{ id: 't1' }]);
    });

    const trips = await harness.client.listTrips();

    expect(trips).toEqual([{ id: 't1' }]);
    expect(harness.calls.map((call) => new URL(call.url).pathname)).toEqual([
      '/trips',
      '/auth/refresh',
      '/trips',
    ]);
    expect(harness.onAuthRefreshed).toHaveBeenCalledTimes(1);
    expect(harness.onAuthRefreshed).toHaveBeenCalledWith(SESSION);
    expect(harness.onUnauthorized).not.toHaveBeenCalled();
    expect(
      ((harness.calls[2]?.init.headers ?? {}) as Record<string, string>).Authorization,
    ).toBe('Bearer fresh-token');
  });

  it('shares a single refresh across concurrent 401s', async () => {
    const harness = makeAuthClient((url, _init, attempt) => {
      if (url.endsWith('/auth/refresh')) {
        harness.setToken(SESSION.accessToken);
        return jsonResponse(SESSION);
      }
      if (attempt <= 2) {
        return jsonResponse({ message: 'Hết phiên' }, 401);
      }
      return jsonResponse([]);
    });

    await Promise.all([harness.client.listTrips(), harness.client.listTrips()]);

    const refreshCalls = harness.calls.filter((call) => call.url.endsWith('/auth/refresh'));
    expect(refreshCalls).toHaveLength(1);
    expect(harness.onAuthRefreshed).toHaveBeenCalledTimes(1);
    expect(harness.calls).toHaveLength(5);
  });

  it('clears auth when the refresh itself fails', async () => {
    const harness = makeAuthClient((url) =>
      url.endsWith('/auth/refresh')
        ? jsonResponse({ message: 'Hết phiên' }, 401)
        : jsonResponse({ message: 'Hết phiên' }, 401),
    );

    await expect(harness.client.listTrips()).rejects.toMatchObject({ status: 401 });
    expect(harness.onUnauthorized).toHaveBeenCalledTimes(1);
    expect(harness.onAuthRefreshed).not.toHaveBeenCalled();
  });

  it('does not refresh anonymous requests', async () => {
    const harness = makeAuthClient(() => jsonResponse({ message: 'Sai mật khẩu' }, 401));

    await expect(harness.client.login({ email: 'a@b.c', password: 'wrong-pass' })).rejects.toThrow(
      ApiError,
    );

    expect(harness.calls.map((call) => new URL(call.url).pathname)).toEqual(['/auth/login']);
    expect(harness.onUnauthorized).not.toHaveBeenCalled();
  });

  it('keeps the session when change-password answers 401 for a wrong current password', async () => {
    const harness = makeAuthClient((url) => {
      if (url.endsWith('/auth/refresh')) {
        return jsonResponse(SESSION);
      }
      return jsonResponse({ message: 'Mật khẩu hiện tại không chính xác.' }, 401);
    });

    await expect(
      harness.client.changePassword({ currentPassword: 'wrong', newPassword: 'new-secret' }),
    ).rejects.toMatchObject({ status: 401, message: 'Mật khẩu hiện tại không chính xác.' });

    expect(harness.calls.map((call) => new URL(call.url).pathname)).toEqual([
      '/auth/change-password',
      '/auth/refresh',
      '/auth/change-password',
    ]);
    expect(harness.onUnauthorized).not.toHaveBeenCalled();
  });

  it('keeps the session when change-password answers 401 and refresh also fails', async () => {
    const harness = makeAuthClient((url) => {
      if (url.endsWith('/auth/refresh')) {
        return jsonResponse({ message: MessageCode.AUTH_INVALID_SESSION }, 401);
      }
      return jsonResponse({ message: MessageCode.AUTH_INVALID_CURRENT_PASSWORD }, 401);
    });

    await expect(
      harness.client.changePassword({ currentPassword: 'wrong', newPassword: 'new-secret' }),
    ).rejects.toMatchObject({ status: 401, message: MessageCode.AUTH_INVALID_CURRENT_PASSWORD });

    expect(harness.onUnauthorized).not.toHaveBeenCalled();
  });

  it('does not refresh when /auth/refresh answers 401 itself', async () => {
    const harness = makeAuthClient(() => jsonResponse({ message: 'Hết phiên' }, 401));

    await expect(harness.client.refresh()).rejects.toMatchObject({ status: 401 });
    expect(harness.calls.map((call) => new URL(call.url).pathname)).toEqual(['/auth/refresh']);
    expect(harness.onAuthRefreshed).not.toHaveBeenCalled();
  });

  it('exposes profile, logout and password helpers', async () => {
    const harness = makeAuthClient((url) => {
      if (url.endsWith('/auth/me')) {
        return jsonResponse(PROFILE);
      }
      return new Response(null, { status: 204 });
    });

    await expect(harness.client.updateProfile('An')).resolves.toEqual(PROFILE);
    await expect(
      harness.client.changePassword({ currentPassword: 'old-secret', newPassword: 'new-secret' }),
    ).resolves.toBeUndefined();
    await expect(harness.client.logoutAll()).resolves.toBeUndefined();

    expect(harness.calls[0]?.init.method).toBe('PATCH');
    expect(harness.calls[0]?.init.body).toBe(JSON.stringify({ displayName: 'An' }));
    expect(harness.calls[1]?.init.body).toBe(
      JSON.stringify({ currentPassword: 'old-secret', newPassword: 'new-secret' }),
    );
    expect(harness.calls[2]?.url).toBe('http://api.test/auth/logout-all');
  });
});

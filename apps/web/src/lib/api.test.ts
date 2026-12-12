import { describe, expect, it, vi } from 'vitest';
import { ExportFormat } from '@travel-planner/shared';
import {
  ApiError,
  buildQuery,
  createApiClient,
  describeApiError,
  parseErrorPayload,
  type RequestOptions,
} from './api';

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

  it('falls back to the status message when the body is unusable', () => {
    expect(parseErrorPayload(null, 500).message).toBe('Máy chủ đang gặp sự cố, vui lòng thử lại.');
    expect(parseErrorPayload('not-json', 404).message).toBe('Không tìm thấy dữ liệu.');
    expect(parseErrorPayload({}, 409).message).toBe('Dữ liệu đã tồn tại.');
  });
});

describe('describeApiError', () => {
  it('prefers the joined validation details', () => {
    const error = new ApiError(400, 'Bad request', ['tên bắt buộc', 'vĩ độ sai']);
    expect(describeApiError(error)).toBe('tên bắt buộc · vĩ độ sai');
  });

  it('falls back to the error message when there are no details', () => {
    expect(describeApiError(new ApiError(404, 'Không tìm thấy'))).toBe('Không tìm thấy');
  });

  it('describes aborts and unknown values', () => {
    expect(describeApiError(new DOMException('aborted', 'AbortError'))).toBe('Yêu cầu đã bị huỷ.');
    expect(describeApiError(new Error('mất mạng'))).toBe('mất mạng');
    expect(describeApiError(42)).toBe('Đã xảy ra lỗi không xác định.');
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
});

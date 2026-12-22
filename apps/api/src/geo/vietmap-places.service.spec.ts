import { BadRequestException, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { MessageCode } from '@travel-planner/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HttpClient } from './http-client.js';
import {
  AUTOCOMPLETE_TTL_MS,
  VietmapPlacesService,
  extractVietmapRegion,
} from './vietmap-places.service.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function configWith(values: Record<string, string>): ConfigService {
  return {
    get: vi.fn((key: string) => values[key]),
  } as unknown as ConfigService;
}

function createService(
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>,
  config?: ConfigService,
): VietmapPlacesService {
  return new VietmapPlacesService({ fetch: fetchImpl } as unknown as HttpClient, config);
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('extractVietmapRegion', () => {
  it('extracts and normalizes the last comma-separated address segment', () => {
    expect(
      extractVietmapRegion(
        '123 Lê Lợi, Phường Bến Nghé, Quận 1, Thành phố Hồ Chí Minh',
      ),
    ).toBe('TP.HCM');
    expect(extractVietmapRegion('Hồ Xuân Hương, Đà Lạt, Tỉnh Lâm Đồng')).toBe('Lâm Đồng');
    expect(extractVietmapRegion('TP. Hà Nội')).toBe('Hà Nội');
    expect(extractVietmapRegion('Thành phố Đà Nẵng')).toBe('Đà Nẵng');
    expect(extractVietmapRegion(undefined)).toBeNull();
  });
});

describe('VietmapPlacesService', () => {
  it('returns empty/unavailable without HTTP when unconfigured', async () => {
    const fetchMock = vi.fn(async () => jsonResponse([]));
    const service = createService(fetchMock);

    expect(service.isConfigured()).toBe(false);
    await expect(service.autocomplete('Đà Lạt')).resolves.toEqual([]);
    const error = await service
      .getPlaceDetails('auto:abc123456789')
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as ServiceUnavailableException).message).toBe(
      MessageCode.GEO_SEARCH_UNAVAILABLE,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('maps autocomplete results, filters malformed ref_id, and caches for 5 minutes', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));

    const fetchMock = vi.fn(async (input: string) => {
      const url = new URL(input);
      expect(url.origin + url.pathname).toBe(
        'https://maps.vietmap.vn/api/autocomplete/v4',
      );
      expect(url.searchParams.get('apikey')).toBe('vm-secret-key');
      expect(url.searchParams.get('display_type')).toBe('5');
      expect(url.searchParams.get('focus')).toBe('11.94,108.44');
      return jsonResponse([
        {
          ref_id: 'auto:abc123456789',
          name: 'Chợ Đà Lạt',
          display: 'Chợ Đà Lạt, Đà Lạt, Lâm Đồng',
          address: 'Đường Nguyễn Thị Minh Khai, Phường 1, Đà Lạt, Tỉnh Lâm Đồng',
        },
        { ref_id: 'bad id', name: 'Malformed ref', display: 'Malformed ref' },
        { ref_id: 'auto:empty00000000', name: '  ', display: '' },
        {
          ref_id: 'auto:def987654321',
          name: 'Hồ Xuân Hương',
          display: 'Hồ Xuân Hương, Đà Lạt, Lâm Đồng',
          address: 'Hồ Xuân Hương, Đà Lạt, Lâm Đồng',
        },
      ]);
    });
    const service = createService(
      fetchMock,
      configWith({ VIETMAP_API_KEY: '  vm-secret-key  ' }),
    );

    expect(service.isConfigured()).toBe(true);
    const first = await service.autocomplete('  Chợ Đà Lạt  ', {
      lat: 11.94,
      lng: 108.44,
      limit: 5,
    });

    const firstUrl = new URL(String(fetchMock.mock.calls[0]?.[0] ?? ''));
    expect(firstUrl.searchParams.get('text')).toBe('Chợ Đà Lạt');
    expect(first).toEqual([
      {
        name: 'Chợ Đà Lạt',
        displayName: 'Chợ Đà Lạt, Đà Lạt, Lâm Đồng',
        lat: 0,
        lng: 0,
        region: 'Lâm Đồng',
        placeId: 'auto:abc123456789',
        pendingDetails: true,
        source: 'vietmap',
      },
      {
        name: 'Hồ Xuân Hương',
        displayName: 'Hồ Xuân Hương, Đà Lạt, Lâm Đồng',
        lat: 0,
        lng: 0,
        region: 'Lâm Đồng',
        placeId: 'auto:def987654321',
        pendingDetails: true,
        source: 'vietmap',
      },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const repeat = await service.autocomplete('chợ đà lạt', {
      lat: 11.94,
      lng: 108.44,
      limit: 5,
    });
    expect(repeat).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(AUTOCOMPLETE_TTL_MS + 1);
    const afterExpiry = await service.autocomplete('chợ đà lạt', {
      lat: 11.94,
      lng: 108.44,
      limit: 5,
    });
    expect(afterExpiry).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('resolves place details, rounds coordinates, and serves repeat calls from 24h cache despite quota', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));

    const fetchMock = vi.fn(async (input: string) => {
      const url = new URL(input);
      expect(url.origin + url.pathname).toBe('https://maps.vietmap.vn/api/place/v4');
      expect(url.searchParams.get('apikey')).toBe('vm-secret-key');
      expect(url.searchParams.get('refid')).toBe('auto:abc123456789');
      return jsonResponse({
        lat: 11.94321067,
        lng: 108.43681234,
        display: '  1 Nguyễn Thị Minh Khai, Đà Lạt, Lâm Đồng  ',
        line: '1 Nguyễn Thị Minh Khai',
        ward: 'Phường 1',
        district: 'Đà Lạt',
        city: 'Lâm Đồng',
        name: 'Chợ Đà Lạt',
      });
    });
    const service = createService(
      fetchMock,
      configWith({ VIETMAP_API_KEY: 'vm-secret-key', VIETMAP_DAILY_LIMIT: '1' }),
    );

    const details = await service.getPlaceDetails('  auto:abc123456789  ');
    expect(details).toEqual({
      placeId: 'auto:abc123456789',
      lat: 11.943211,
      lng: 108.436812,
      formattedAddress: '1 Nguyễn Thị Minh Khai, Đà Lạt, Lâm Đồng',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const repeat = await service.getPlaceDetails('auto:abc123456789');
    expect(repeat).toEqual(details);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const uncached = await service
      .getPlaceDetails('auto:other123456')
      .catch((caught: unknown) => caught);
    expect(uncached).toBeInstanceOf(ServiceUnavailableException);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('builds formattedAddress from address parts or name when display is absent', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        lat: 10.7769,
        lng: 106.7009,
        display: '   ',
        name: 'Quán Ăn A',
        line: '12 Lê Lợi',
        ward: 'Phường Bến Nghé',
        district: 'Quận 1',
        city: 'TP. Hồ Chí Minh',
      }),
    );
    const service = createService(
      fetchMock,
      configWith({ VIETMAP_API_KEY: 'vm-secret-key' }),
    );

    await expect(service.getPlaceDetails('auto:abc123456789')).resolves.toEqual({
      placeId: 'auto:abc123456789',
      lat: 10.7769,
      lng: 106.7009,
      formattedAddress: '12 Lê Lợi, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh',
    });
  });

  it('rejects malformed refIds without calling HTTP', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({}));
    const service = createService(
      fetchMock,
      configWith({ VIETMAP_API_KEY: 'vm-secret-key' }),
    );

    for (const malformed of ['   ', 'abc', 'auto: bad id', '../etc/passwd', 'auto:../bad']) {
      await expect(service.getPlaceDetails(malformed)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('enforces per-SKU UTC daily quotas and resets on UTC day rollover', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T23:59:30Z'));
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    const fetchMock = vi.fn(async (input: string) => {
      const url = new URL(input);
      if (url.pathname.endsWith('/autocomplete/v4')) {
        return jsonResponse([
          {
            ref_id: 'auto:abc123456789',
            name: 'Đà Lạt',
            display: 'Đà Lạt, Lâm Đồng',
            address: 'Đà Lạt, Lâm Đồng',
          },
        ]);
      }
      return jsonResponse({ lat: 11.94, lng: 108.44, name: 'Đà Lạt' });
    });
    const service = createService(
      fetchMock,
      configWith({ VIETMAP_API_KEY: 'vm-secret-key', VIETMAP_DAILY_LIMIT: '2' }),
    );

    await expect(service.autocomplete('Đà')).resolves.toHaveLength(1);
    await expect(service.autocomplete('Đà Lạt')).resolves.toHaveLength(1);
    await expect(service.autocomplete('Đà Lạt 2')).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const firstDetails = await service.getPlaceDetails('auto:abc000000001');
    const secondDetails = await service.getPlaceDetails('auto:abc000000002');
    expect(firstDetails.placeId).toBe('auto:abc000000001');
    expect(secondDetails.placeId).toBe('auto:abc000000002');
    await expect(service.getPlaceDetails('auto:abc000000003')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(fetchMock).toHaveBeenCalledTimes(4);

    vi.setSystemTime(new Date('2026-01-02T00:00:05Z'));
    await expect(service.autocomplete('Đà Lạt 3')).resolves.toHaveLength(1);
    await expect(service.getPlaceDetails('auto:abc000000004')).resolves.toMatchObject({
      placeId: 'auto:abc000000004',
    });
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it('returns [] on autocomplete HTTP 429/500 or network errors and redacts apikey in warnings', async () => {
    const warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const config = configWith({ VIETMAP_API_KEY: 'vm-secret-key' });

    const rateLimited = createService(
      vi.fn(async () => jsonResponse({ error: 'rate limited' }, 429)),
      config,
    );
    await expect(rateLimited.autocomplete('Đà Lạt')).resolves.toEqual([]);

    const serverError = createService(
      vi.fn(async () => jsonResponse({ error: 'down' }, 500)),
      config,
    );
    await expect(serverError.autocomplete('Đà Lạt')).resolves.toEqual([]);

    const networkError = createService(
      vi.fn(async () => {
        throw new Error(
          'request failed https://maps.vietmap.vn/api/autocomplete/v4?apikey=vm-secret-key&text=Dalat',
        );
      }),
      config,
    );
    await expect(networkError.autocomplete('Đà Lạt')).resolves.toEqual([]);

    const warnings = warnSpy.mock.calls.map((call) => String(call[0])).join('\n');
    expect(warnings).toContain('apikey=REDACTED');
    expect(warnings).not.toContain('vm-secret-key');
  });

  it('throws 503 on place details HTTP/network/invalid payload failures and redacts apikey', async () => {
    const warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const config = configWith({ VIETMAP_API_KEY: 'vm-secret-key' });

    const serverError = createService(
      vi.fn(async () => jsonResponse({ error: 'down' }, 500)),
      config,
    );
    await expect(serverError.getPlaceDetails('auto:abc123456789')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );

    const invalidPayload = createService(
      vi.fn(async () => jsonResponse({ lat: 'not-a-number', lng: 108.44 })),
      config,
    );
    await expect(invalidPayload.getPlaceDetails('auto:abc123456789')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );

    const networkError = createService(
      vi.fn(async () => {
        throw new Error(
          'request failed https://maps.vietmap.vn/api/place/v4?apikey=vm-secret-key&refid=auto:abc123456789',
        );
      }),
      config,
    );
    const error = await networkError
      .getPlaceDetails('auto:abc123456789')
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as ServiceUnavailableException).message).toBe(
      MessageCode.GEO_SEARCH_UNAVAILABLE,
    );

    const warnings = warnSpy.mock.calls.map((call) => String(call[0])).join('\n');
    expect(warnings).toContain('apikey=REDACTED');
    expect(warnings).not.toContain('vm-secret-key');
  });
});

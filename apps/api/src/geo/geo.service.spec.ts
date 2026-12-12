import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { GeocodingService } from './geocoding.service.js';
import type { HttpClient } from './http-client.js';
import { LinkResolverService } from './link-resolver.service.js';
import { RoutingService } from './routing.service.js';
import { assertSafeMapUrl } from './ssrf-guard.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('ssrf-guard', () => {
  it('allows Google Maps https URLs', () => {
    expect(assertSafeMapUrl('https://maps.app.goo.gl/abc123').hostname).toBe(
      'maps.app.goo.gl',
    );
  });

  it('rejects non-https, loopback, private IP, and non-allowlisted hosts', () => {
    expect(() => assertSafeMapUrl('http://maps.google.com/')).toThrow(
      BadRequestException,
    );
    expect(() => assertSafeMapUrl('https://localhost/maps')).toThrow(
      BadRequestException,
    );
    expect(() => assertSafeMapUrl('https://127.0.0.1/maps')).toThrow(
      BadRequestException,
    );
    expect(() => assertSafeMapUrl('https://169.254.169.254/latest')).toThrow(
      BadRequestException,
    );
    expect(() => assertSafeMapUrl('https://evil.example.com/map')).toThrow(
      BadRequestException,
    );
  });
});

describe('LinkResolverService', () => {
  it('follows allowlisted redirects manually and extracts coordinates', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: {
          location:
            'https://www.google.com/maps/place/Da+Lat/@11.9404,108.4419,15z/data=!3d11.9428!4d108.4374',
        },
      }),
    );
    const service = new LinkResolverService({ fetch: fetchMock } as unknown as HttpClient);

    const resolved = await service.resolve('https://maps.app.goo.gl/short');
    expect(resolved).toEqual({
      lat: 11.9428,
      lng: 108.4374,
      source: 'google-maps',
      resolvedFrom: 'https://maps.app.goo.gl/short',
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://maps.app.goo.gl/short',
      expect.objectContaining({ redirect: 'manual' }),
    );
  });

  it('blocks redirect pointing to an internal host', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: 'http://127.0.0.1:4001/health' },
      }),
    );
    const service = new LinkResolverService({ fetch: fetchMock } as unknown as HttpClient);

    await expect(
      service.resolve('https://maps.app.goo.gl/evil'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('GeocodingService', () => {
  it('falls back from Photon to Nominatim and caches results', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ features: [] }))
      .mockResolvedValueOnce(
        jsonResponse([
          {
            display_name: 'Chợ Đà Lạt, Lâm Đồng, Việt Nam',
            lat: '11.9428',
            lon: '108.4374',
            type: 'marketplace',
          },
        ]),
      );
    const service = new GeocodingService({ fetch: fetchMock } as unknown as HttpClient);

    const first = await service.search('Chợ Đà Lạt');
    const second = await service.search('Chợ Đà Lạt');

    expect(first).toHaveLength(1);
    expect(first[0]?.source).toBe('nominatim');
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('returns [] when both providers succeed with no matches', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ features: [] }))
      .mockResolvedValueOnce(jsonResponse([]));
    const service = new GeocodingService({ fetch: fetchMock } as unknown as HttpClient);

    await expect(service.search('zzzz-not-found')).resolves.toEqual([]);
  });

  it('throws 503 only when both providers fail', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('photon down'))
      .mockResolvedValueOnce(jsonResponse({ error: 'rate limit' }, 429));
    const service = new GeocodingService({ fetch: fetchMock } as unknown as HttpClient);

    await expect(service.search('Đà Lạt')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});

describe('RoutingService', () => {
  it('decodes OSRM GeoJSON LineString object geometry', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResponse({
        code: 'Ok',
        routes: [
          {
            distance: 1500,
            duration: 300,
            geometry: {
              type: 'LineString',
              coordinates: [
                [108.4419, 11.9404],
                [108.4374, 11.9428],
              ],
            },
          },
        ],
      }),
    );
    const service = new RoutingService({ fetch: fetchMock } as unknown as HttpClient);

    const plan = await service.route({
      profile: 'driving',
      stops: [
        { lat: 11.9404, lng: 108.4419, name: 'Base' },
        { lat: 11.9428, lng: 108.4374, name: 'Chợ' },
      ],
    });

    expect(plan.source).toBe('osrm');
    expect(plan.totalDistanceKm).toBe(1.5);
    expect(plan.totalDurationMin).toBe(5);
    expect(plan.geometry).toEqual([
      [11.9404, 108.4419],
      [11.9428, 108.4374],
    ]);
  });

  it('falls back to Haversine without duplicating stop 0 and preserves profile', async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new Error('timeout'));
    const service = new RoutingService({ fetch: fetchMock } as unknown as HttpClient);

    const plan = await service.route({
      profile: 'walking',
      stops: [
        { lat: 11.9404, lng: 108.4419, name: 'Base' },
        { lat: 11.9428, lng: 108.4374, name: 'Chợ' },
      ],
    });

    expect(plan.source).toBe('haversine');
    expect(plan.profile).toBe('walking');
    expect(plan.steps).toHaveLength(2);
    expect(plan.steps[0]?.distanceKm).toBe(0);
    expect(plan.steps[1]?.distanceKm).toBeGreaterThan(0);
    expect(plan.geometry).toHaveLength(2);
  });
});

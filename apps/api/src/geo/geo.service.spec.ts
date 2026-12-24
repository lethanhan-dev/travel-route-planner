import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { MessageCode, SpotCategory } from '@travel-planner/shared';
import { describe, expect, it, vi } from 'vitest';
import { GeocodingService } from './geocoding.service.js';
import type { HttpClient } from './http-client.js';
import { LinkResolverService } from './link-resolver.service.js';
import { PoiService } from './poi.service.js';
import { RoutingService } from './routing.service.js';
import { assertSafeMapUrl } from './ssrf-guard.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function nodeElement(
  id: string,
  name: string,
  lat: number,
  lng: number,
  tags: Record<string, string> = {},
): Record<string, unknown> {
  return { type: 'node', id: Number(id), lat, lon: lng, tags: { name, ...tags } };
}

function photonFeature(
  osmId: string | number,
  name: string,
  lng: number,
  lat: number,
  osmKey: string,
  osmValue: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [lng, lat] },
    properties: {
      osm_type: 'N',
      osm_id: osmId,
      name,
      osm_key: osmKey,
      osm_value: osmValue,
      ...extra,
    },
  };
}

const VALID_BBOX = { south: 11.93, west: 108.42, north: 11.94, east: 108.43 };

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
  it('follows allowlisted redirects manually and extracts coordinates + place name', async () => {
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
      name: 'Da Lat',
      source: 'google-maps',
      resolvedFrom: 'https://maps.app.goo.gl/short',
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://maps.app.goo.gl/short',
      expect.objectContaining({ redirect: 'manual' }),
    );
  });

  it('extracts the place name from HTML og:title when the body carries coordinates', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: 'https://www.google.com/maps/search/?api=1&query=Da+Lat' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          '<html><head><meta property="og:title" content="Da Lat &amp; surrounds · Google Maps"></head>' +
            '<body>@11.9404,108.4419</body></html>',
          {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          },
        ),
      );
    const service = new LinkResolverService({ fetch: fetchMock } as unknown as HttpClient);

    const resolved = await service.resolve('https://maps.app.goo.gl/short');

    expect(resolved).toEqual({
      lat: 11.9404,
      lng: 108.4419,
      name: 'Da Lat & surrounds',
      source: 'google-maps',
      resolvedFrom: 'https://maps.app.goo.gl/short',
    });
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
  it('merges Photon and Nominatim in parallel and caches results', async () => {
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

  it('merges and dedupes Photon + Nominatim, keeping the richer entry with a concise region', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          features: [
            photonFeature('1', 'Chợ Đà Lạt', 108.4374, 11.9428, 'amenity', 'marketplace', {
              city: 'Đà Lạt',
              state: 'Lâm Đồng',
            }),
            photonFeature('2', 'Khách sạn X', 108.44, 11.94, 'tourism', 'hotel', {
              city: 'Đà Lạt',
            }),
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse([
          {
            display_name: 'Chợ Đà Lạt, Phường 1, Đà Lạt, Lâm Đồng, Việt Nam',
            lat: '11.9428',
            lon: '108.4374',
            type: 'marketplace',
            address: { city: 'Đà Lạt', state: 'Lâm Đồng' },
          },
        ]),
      );
    const service = new GeocodingService({ fetch: fetchMock } as unknown as HttpClient);

    const results = await service.search('Chợ Đà Lạt');

    expect(results).toHaveLength(2);
    const cho = results.find((result) => result.name === 'Chợ Đà Lạt');
    expect(cho?.source).toBe('nominatim');
    expect(cho?.region).toBe('Đà Lạt');
    expect(cho?.displayName).toContain('Phường 1');
    expect(results.some((result) => result.name === 'Khách sạn X' && result.source === 'photon')).toBe(
      true,
    );
  });

  it('strips a Vietnamese venue prefix and retries with the remainder', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ features: [] }))
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(
        jsonResponse({
          features: [photonFeature('1', 'S2.03 Vinhomes', 108.72, 10.79, 'building', 'apartments')],
        }),
      )
      .mockResolvedValueOnce(jsonResponse([]));
    const service = new GeocodingService({ fetch: fetchMock } as unknown as HttpClient);

    const results = await service.search('Tòa S2.03 Vinhomes');

    expect(results).toHaveLength(1);
    expect(results[0]?.name).toBe('S2.03 Vinhomes');
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[2]?.[0]).toContain('S2.03+Vinhomes');
  });

  it('uses Goong when GOONG_API_KEY is configured', async () => {
    const configMock = { get: vi.fn((key: string) => (key === 'GOONG_API_KEY' ? 'test-key' : undefined)) };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ predictions: [{ place_id: 'abc123', description: 'Da Lat' }] }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          result: {
            name: 'Da Lat',
            formatted_address: 'Da Lat, Lâm Đồng, Việt Nam',
            geometry: { location: { lat: 11.94, lng: 108.44 } },
            compound: { province: 'Lâm Đồng' },
          },
        }),
      );
    const service = new GeocodingService(
      { fetch: fetchMock } as unknown as HttpClient,
      configMock as unknown as ConfigService,
    );

    const results = await service.search('Da Lat');

    expect(results).toHaveLength(1);
    expect(results[0]?.source).toBe('goong');
    expect(results[0]?.region).toBe('Lâm Đồng');
  });

  it('extracts opening hours from Goong Place/Detail periods', async () => {
    const configMock = { get: vi.fn((key: string) => (key === 'GOONG_API_KEY' ? 'test-key' : undefined)) };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ predictions: [{ place_id: 'abc123', description: 'Da Lat' }] }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          result: {
            name: 'Chợ Đà Lạt',
            formatted_address: 'Chợ Đà Lạt, Lâm Đồng, Việt Nam',
            geometry: { location: { lat: 11.94, lng: 108.44 } },
            compound: { province: 'Lâm Đồng' },
            opening_hours: {
              periods: [
                { open: { day: 0, time: '0700' }, close: { day: 0, time: '2200' } },
                { open: { day: 1, time: '0700' }, close: { day: 1, time: '2200' } },
                { open: { day: 2, time: '0700' }, close: { day: 2, time: '2200' } },
              ],
            },
          },
        }),
      );
    const service = new GeocodingService(
      { fetch: fetchMock } as unknown as HttpClient,
      configMock as unknown as ConfigService,
    );

    const results = await service.search('Chợ Đà Lạt');

    expect(results).toHaveLength(1);
    expect(results[0]?.openingHours).toBe('07:00 – 22:00');
  });

  it('extracts 24/7 opening hours from a Goong open-only period', async () => {
    const configMock = { get: vi.fn((key: string) => (key === 'GOONG_API_KEY' ? 'test-key' : undefined)) };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ predictions: [{ place_id: 'abc123', description: 'Da Lat' }] }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          result: {
            name: 'Hồ Xuân Hương',
            formatted_address: 'Hồ Xuân Hương, Đà Lạt, Việt Nam',
            geometry: { location: { lat: 11.94, lng: 108.44 } },
            opening_hours: {
              periods: [{ open: { day: 0, time: '0000' } }],
            },
          },
        }),
      );
    const service = new GeocodingService(
      { fetch: fetchMock } as unknown as HttpClient,
      configMock as unknown as ConfigService,
    );

    const results = await service.search('Hồ Xuân Hương');

    expect(results).toHaveLength(1);
    expect(results[0]?.openingHours).toBe('24/7');
  });

  it('extracts opening hours from Nominatim extratags', async () => {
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
            extratags: { opening_hours: 'Mo-Su 07:00-22:00' },
          },
        ]),
      );
    const service = new GeocodingService({ fetch: fetchMock } as unknown as HttpClient);

    const results = await service.search('Chợ Đà Lạt');

    expect(results).toHaveLength(1);
    expect(results[0]?.source).toBe('nominatim');
    expect(results[0]?.openingHours).toBe('07:00 – 22:00');
  });

  it('falls back to OSM when Goong fails', async () => {
    const configMock = { get: vi.fn((key: string) => (key === 'GOONG_API_KEY' ? 'test-key' : undefined)) };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'invalid key' }, 401))
      .mockResolvedValueOnce(
        jsonResponse({
          features: [photonFeature('1', 'Đà Lạt', 108.44, 11.94, 'place', 'city', { state: 'Lâm Đồng' })],
        }),
      )
      .mockResolvedValueOnce(jsonResponse([]));
    const service = new GeocodingService(
      { fetch: fetchMock } as unknown as HttpClient,
      configMock as unknown as ConfigService,
    );

    const results = await service.search('Đà Lạt');

    expect(results).toHaveLength(1);
    expect(results[0]?.source).toBe('photon');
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

  it('requests OSRM with steps=true', async () => {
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

    await service.route({
      profile: 'driving',
      stops: [
        { lat: 11.9404, lng: 108.4419, name: 'Base' },
        { lat: 11.9428, lng: 108.4374, name: 'Chợ' },
      ],
    });

    const url = String(fetchMock.mock.calls[0]?.[0] ?? '');
    expect(url).toContain('steps=true');
    expect(url).not.toContain('steps=false');
  });

  it('extracts exact per-leg geometries and uses exact leg distance/duration when legs are present', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResponse({
        code: 'Ok',
        routes: [
          {
            distance: 2000,
            duration: 300,
            geometry: {
              type: 'LineString',
              coordinates: [
                [108.4419, 11.9404],
                [108.44, 11.941],
                [108.4374, 11.9428],
                [108.45, 11.95],
              ],
            },
            legs: [
              {
                distance: 1200,
                duration: 180,
                steps: [
                  {
                    geometry: {
                      type: 'LineString',
                      coordinates: [
                        [108.4419, 11.9404],
                        [108.44, 11.941],
                      ],
                    },
                  },
                  {
                    geometry: {
                      type: 'LineString',
                      coordinates: [
                        [108.44, 11.941],
                        [108.4374, 11.9428],
                      ],
                    },
                  },
                ],
              },
              {
                distance: 800,
                duration: 120,
                steps: [
                  {
                    geometry: {
                      type: 'LineString',
                      coordinates: [
                        [108.4374, 11.9428],
                        [108.45, 11.95],
                      ],
                    },
                  },
                ],
              },
            ],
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
        { lat: 11.95, lng: 108.45, name: 'Hồ' },
      ],
    });

    expect(plan.source).toBe('osrm');
    expect(plan.legGeometries).toEqual([
      [
        [11.9404, 108.4419],
        [11.941, 108.44],
        [11.9428, 108.4374],
      ],
      [
        [11.9428, 108.4374],
        [11.95, 108.45],
      ],
    ]);
    expect(plan.steps).toHaveLength(2);
    expect(plan.steps[0]).toMatchObject({
      distanceKm: 1.2,
      cumulativeKm: 1.2,
      etaMin: 3,
    });
    expect(plan.steps[1]).toMatchObject({
      distanceKm: 0.8,
      cumulativeKm: 2,
      etaMin: 5,
    });
  });

  it('falls back to a straight leg when a leg has empty steps but keeps other legs intact', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResponse({
        code: 'Ok',
        routes: [
          {
            distance: 2000,
            duration: 300,
            geometry: {
              type: 'LineString',
              coordinates: [
                [108.4419, 11.9404],
                [108.4374, 11.9428],
                [108.45, 11.95],
              ],
            },
            legs: [
              {
                distance: 1200,
                duration: 180,
                steps: [],
              },
              {
                distance: 800,
                duration: 120,
                steps: [
                  {
                    geometry: {
                      type: 'LineString',
                      coordinates: [
                        [108.4374, 11.9428],
                        [108.445, 11.946],
                        [108.45, 11.95],
                      ],
                    },
                  },
                ],
              },
            ],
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
        { lat: 11.95, lng: 108.45, name: 'Hồ' },
      ],
    });

    expect(plan.legGeometries).toEqual([
      [
        [11.9404, 108.4419],
        [11.9428, 108.4374],
      ],
      [
        [11.9428, 108.4374],
        [11.946, 108.445],
        [11.95, 108.45],
      ],
    ]);
    expect(plan.steps[0]).toMatchObject({ distanceKm: 1.2, cumulativeKm: 1.2, etaMin: 3 });
    expect(plan.steps[1]).toMatchObject({ distanceKm: 0.8, cumulativeKm: 2, etaMin: 5 });
  });

  it('keeps legGeometries undefined and uses fallback distance when legs are absent or mismatched', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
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
      )
      .mockResolvedValueOnce(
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
              legs: [{ distance: 1500, duration: 300, steps: [] }],
            },
          ],
        }),
      );
    const service = new RoutingService({ fetch: fetchMock } as unknown as HttpClient);

    const withoutLegs = await service.route({
      profile: 'driving',
      stops: [
        { lat: 11.9404, lng: 108.4419, name: 'Base' },
        { lat: 11.9428, lng: 108.4374, name: 'Chợ' },
      ],
    });
    const mismatchedLegs = await service.route({
      profile: 'driving',
      stops: [
        { lat: 11.9404, lng: 108.4419, name: 'Base' },
        { lat: 11.9428, lng: 108.4374, name: 'Chợ' },
        { lat: 11.95, lng: 108.45, name: 'Hồ' },
      ],
    });

    expect(withoutLegs.legGeometries).toBeUndefined();
    expect(withoutLegs.steps[0]?.distanceKm).toBeGreaterThan(0);
    expect(withoutLegs.steps[0]?.etaMin).toBeGreaterThan(0);

    expect(mismatchedLegs.legGeometries).toBeUndefined();
    expect(mismatchedLegs.steps[0]?.distanceKm).toBeGreaterThan(0);
    expect(mismatchedLegs.steps[1]?.distanceKm).toBeGreaterThan(0);
  });

  it('does not cache Haversine fallbacks and retries OSRM on the next call', async () => {
    const osrmOk = jsonResponse({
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
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ code: 'InvalidUrl' }, 400))
      .mockResolvedValueOnce(osrmOk);
    const service = new RoutingService({ fetch: fetchMock } as unknown as HttpClient);
    const dto = {
      profile: 'driving' as const,
      stops: [
        { lat: 11.9404, lng: 108.4419, name: 'Base' },
        { lat: 11.9428, lng: 108.4374, name: 'Chợ' },
      ],
    };

    const first = await service.route(dto);
    const second = await service.route(dto);
    const third = await service.route(dto);

    expect(first.source).toBe('haversine');
    expect(second.source).toBe('osrm');
    expect(third.source).toBe('osrm');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries on transient HTTP 503 and succeeds on attempt 2', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'unavailable' }, 503))
      .mockResolvedValueOnce(
        jsonResponse({
          code: 'Ok',
          routes: [{ distance: 1500, duration: 300, geometry: { type: 'LineString', coordinates: [] } }],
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
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries on transient HTTP 429 and succeeds on attempt 2', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'rate limited' }, 429))
      .mockResolvedValueOnce(
        jsonResponse({
          code: 'Ok',
          routes: [{ distance: 1500, duration: 300, geometry: { type: 'LineString', coordinates: [] } }],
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
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries after a network error on attempt 1 and succeeds on attempt 2', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce(
        jsonResponse({
          code: 'Ok',
          routes: [{ distance: 1500, duration: 300, geometry: { type: 'LineString', coordinates: [] } }],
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
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry on HTTP 400 and falls back to Haversine after one fetch', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({ code: 'InvalidUrl' }, 400));
    const service = new RoutingService({ fetch: fetchMock } as unknown as HttpClient);

    const plan = await service.route({
      profile: 'driving',
      stops: [
        { lat: 11.9404, lng: 108.4419, name: 'Base' },
        { lat: 11.9428, lng: 108.4374, name: 'Chợ' },
      ],
    });

    expect(plan.source).toBe('haversine');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('accepts zero-distance OSRM routes instead of falling back to Haversine', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResponse({
        code: 'Ok',
        routes: [
          {
            distance: 0,
            duration: 0,
            geometry: {
              type: 'LineString',
              coordinates: [
                [108.4419, 11.9404],
                [108.4419, 11.9404],
              ],
            },
            legs: [{ distance: 0, duration: 0, steps: [] }],
          },
        ],
      }),
    );
    const service = new RoutingService({ fetch: fetchMock } as unknown as HttpClient);

    const plan = await service.route({
      profile: 'driving',
      stops: [
        { lat: 11.9404, lng: 108.4419, name: 'Base' },
        { lat: 11.9404, lng: 108.4419, name: 'Cùng chỗ' },
      ],
    });

    expect(plan.source).toBe('osrm');
    expect(plan.totalDistanceKm).toBe(0);
    expect(plan.totalDurationMin).toBe(0);
  });

  it('coalesces concurrent identical route calls into a single upstream fetch', async () => {
    const fetchMock = vi.fn().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          setTimeout(() => {
            resolve(
              jsonResponse({
                code: 'Ok',
                routes: [
                  { distance: 1500, duration: 300, geometry: { type: 'LineString', coordinates: [] } },
                ],
              }),
            );
          }, 10);
        }),
    );
    const service = new RoutingService({ fetch: fetchMock } as unknown as HttpClient);
    const dto = {
      profile: 'driving' as const,
      stops: [
        { lat: 11.9404, lng: 108.4419, name: 'Base' },
        { lat: 11.9428, lng: 108.4374, name: 'Chợ' },
      ],
    };

    const [first, second] = await Promise.all([service.route(dto), service.route(dto)]);

    expect(first.source).toBe('osrm');
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('uses optional OSRM_BASE_URL from ConfigService and trims trailing slashes', async () => {
    const configMock = {
      get: vi.fn((key: string) =>
        key === 'OSRM_BASE_URL' ? 'https://osrm.example.com/route/v1/' : undefined,
      ),
    };
    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResponse({
        code: 'Ok',
        routes: [{ distance: 1500, duration: 300, geometry: { type: 'LineString', coordinates: [] } }],
      }),
    );
    const service = new RoutingService(
      { fetch: fetchMock } as unknown as HttpClient,
      configMock as unknown as ConfigService,
    );

    await service.route({
      profile: 'driving',
      stops: [
        { lat: 11.9404, lng: 108.4419, name: 'Base' },
        { lat: 11.9428, lng: 108.4374, name: 'Chợ' },
      ],
    });

    const url = String(fetchMock.mock.calls[0]?.[0] ?? '');
    expect(url.startsWith('https://osrm.example.com/route/v1/driving/')).toBe(true);
    expect(url).not.toContain('route/v1//');
  });

  it('extracts OSRM step maneuvers converting [lng, lat] to [lat, lng] and normalizing fields', async () => {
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
            legs: [
              {
                distance: 1500,
                duration: 300,
                steps: [
                  {
                    name: 'Trần Phú',
                    distance: 100.4,
                    duration: 12.6,
                    maneuver: {
                      location: [108.4419, 11.9404],
                      type: 'depart',
                      bearing_after: 45.4,
                    },
                  },
                  {
                    name: '   ',
                    ref: 'QL20',
                    distance: 500,
                    duration: 60,
                    maneuver: {
                      location: [108.44, 11.941],
                      type: 'turn',
                      modifier: ' right ',
                      exit: 2,
                      bearing_after: 90,
                    },
                  },
                  {
                    name: 'Hồ Xuân Hương',
                    distance: 899.6,
                    duration: 227.4,
                    maneuver: {
                      location: [108.4374, 11.9428],
                      type: 'arrive',
                      modifier: 'straight',
                      bearing_after: 180,
                    },
                  },
                ],
              },
            ],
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

    expect(plan.maneuvers).toEqual([
      {
        location: [11.9404, 108.4419],
        type: 'depart',
        modifier: null,
        roadName: 'Trần Phú',
        exit: null,
        distanceM: 100,
        durationSec: 13,
        bearingAfter: 45,
      },
      {
        location: [11.941, 108.44],
        type: 'turn',
        modifier: 'right',
        roadName: 'QL20',
        exit: 2,
        distanceM: 500,
        durationSec: 60,
        bearingAfter: 90,
      },
      {
        location: [11.9428, 108.4374],
        type: 'arrive',
        modifier: 'straight',
        roadName: 'Hồ Xuân Hương',
        exit: null,
        distanceM: 900,
        durationSec: 227,
        bearingAfter: 180,
      },
    ]);
  });

  it('omits maneuvers when OSRM steps have no maneuver objects', async () => {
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
            legs: [
              {
                distance: 1500,
                duration: 300,
                steps: [
                  {
                    name: 'Trần Phú',
                    geometry: {
                      type: 'LineString',
                      coordinates: [
                        [108.4419, 11.9404],
                        [108.4374, 11.9428],
                      ],
                    },
                  },
                ],
              },
            ],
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
    expect(plan.maneuvers).toBeUndefined();
    expect('maneuvers' in plan).toBe(false);
  });
});

describe('PoiService', () => {
  it('rejects an invalid bbox with GEO_POI_BBOX_INVALID', async () => {
    const fetchMock = vi.fn();
    const service = new PoiService({ fetch: fetchMock } as unknown as HttpClient);

    await expect(
      service.listPois({ south: 11.94, west: 108.42, north: 11.93, east: 108.43 }),
    ).rejects.toMatchObject({ message: MessageCode.GEO_POI_BBOX_INVALID });

    await expect(
      service.listPois({ south: 11.0, west: 108.42, north: 11.2, east: 108.43 }),
    ).rejects.toMatchObject({ message: MessageCode.GEO_POI_BBOX_INVALID });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('maps Photon GeoJSON features, extracts addresses, and covers all 6 categories', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'down' }, 503))
      .mockResolvedValueOnce(
        jsonResponse({
          features: [
            photonFeature('1', 'Nhà hàng A', 108.425, 11.935, 'amenity', 'restaurant', {
              housenumber: '10',
              street: 'Trần Phú',
            }),
            photonFeature('2', 'Khách sạn B', 108.4255, 11.9355, 'tourism', 'hotel'),
            photonFeature('3', 'Cà phê C', 108.426, 11.934, 'amenity', 'cafe', {
              housenumber: '12',
              street: 'Hoà Bình',
              city: 'Đà Lạt',
            }),
            photonFeature('4', 'Bảo tàng D', 108.427, 11.933, 'tourism', 'museum'),
            photonFeature('5', 'Công viên E', 108.428, 11.932, 'leisure', 'park'),
            photonFeature('6', 'Thương mại F', 108.429, 11.931, 'shop', 'mall'),
          ],
        }),
      );
    const service = new PoiService({ fetch: fetchMock } as unknown as HttpClient);

    const pois = await service.listPois(VALID_BBOX);

    expect(pois).toHaveLength(6);
    expect(fetchMock.mock.calls[0]?.[0]).toContain('overpass.openstreetmap.fr');
    expect(fetchMock.mock.calls[1]?.[0]).toContain('photon.komoot.io/reverse');
    const byName = new Map(pois.map((poi) => [poi.name, poi]));

    expect(byName.get('Nhà hàng A')?.category).toBe(SpotCategory.FOOD);
    expect(byName.get('Nhà hàng A')?.osmTag).toBe('amenity=restaurant');
    expect(byName.get('Nhà hàng A')?.address).toBe('10, Trần Phú');
    expect(byName.get('Nhà hàng A')?.id).toBe('photon-N-1');

    expect(byName.get('Khách sạn B')?.category).toBe(SpotCategory.LODGING);
    expect(byName.get('Khách sạn B')?.osmTag).toBe('tourism=hotel');
    expect(byName.get('Khách sạn B')?.lat).toBe(11.9355);

    expect(byName.get('Cà phê C')?.category).toBe(SpotCategory.CAFE);
    expect(byName.get('Cà phê C')?.address).toBe('12, Hoà Bình, Đà Lạt');

    expect(byName.get('Bảo tàng D')?.category).toBe(SpotCategory.LANDMARK);
    expect(byName.get('Công viên E')?.category).toBe(SpotCategory.NATURE);
    expect(byName.get('Thương mại F')?.category).toBe(SpotCategory.SHOPPING);
  });

  it('filters out-of-bbox and unnamed features, deduplicates same-name <30m, respects limit', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'down' }, 503))
      .mockResolvedValueOnce(
        jsonResponse({
          features: [
            photonFeature('1', 'Quán trùng', 108.425, 11.935, 'amenity', 'restaurant'),
            photonFeature('2', 'Quán trùng', 108.4251, 11.9351, 'amenity', 'restaurant'),
            photonFeature('3', 'Quán trùng xa', 108.4, 11.9, 'amenity', 'cafe'),
            photonFeature('4', '', 108.429, 11.931, 'amenity', 'restaurant'),
            photonFeature('5', 'Điểm thứ năm', 108.428, 11.932, 'shop', 'mall'),
          ],
        }),
      );
    const service = new PoiService({ fetch: fetchMock } as unknown as HttpClient);

    const pois = await service.listPois({ ...VALID_BBOX, limit: 2 });

    expect(pois).toHaveLength(2);
    expect(pois.filter((poi) => poi.name === 'Quán trùng')).toHaveLength(1);
    expect(pois.some((poi) => poi.name === '')).toBe(false);
  });

  it('returns cached results on a repeated quantized bbox without re-fetching', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        elements: [nodeElement('1', 'Nhà hàng A', 11.935, 108.425, { amenity: 'restaurant' })],
      }),
    );
    const service = new PoiService({ fetch: fetchMock } as unknown as HttpClient);

    const first = await service.listPois(VALID_BBOX);
    const second = await service.listPois({
      south: 11.931,
      west: 108.421,
      north: 11.939,
      east: 108.429,
    });

    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toContain('overpass.openstreetmap.fr');
  });

  it('extracts opening hours from the primary Overpass provider', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResponse({
        elements: [
          nodeElement('1', 'Quán', 11.935, 108.425, {
            amenity: 'cafe',
            opening_hours: 'Mo-Su 07:00-22:00',
          }),
        ],
      }),
    );
    const service = new PoiService({ fetch: fetchMock } as unknown as HttpClient);

    const pois = await service.listPois(VALID_BBOX);

    expect(pois).toHaveLength(1);
    expect(pois[0]?.openingHours).toBe('07:00 – 22:00');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toContain('overpass.openstreetmap.fr');
  });

  it('falls back through Photon and overpass-api.de to overpass.private.coffee', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'fr down' }, 503))
      .mockRejectedValueOnce(new Error('photon down'))
      .mockResolvedValueOnce(jsonResponse({ error: 'rate limited' }, 429))
      .mockResolvedValueOnce(
        jsonResponse({
          elements: [nodeElement('1', 'Quán', 11.935, 108.425, { amenity: 'cafe' })],
        }),
      );
    const service = new PoiService({ fetch: fetchMock } as unknown as HttpClient);

    const pois = await service.listPois(VALID_BBOX);

    expect(pois).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[0]?.[0]).toContain('overpass.openstreetmap.fr');
    expect(fetchMock.mock.calls[1]?.[0]).toContain('photon.komoot.io/reverse');
    expect(fetchMock.mock.calls[2]?.[0]).toContain('overpass-api.de');
    expect(fetchMock.mock.calls[3]?.[0]).toContain('overpass.private.coffee');
  });

  it('throws 503 GEO_POI_UNAVAILABLE when all 4 providers fail', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('overpass fr down'))
      .mockRejectedValueOnce(new Error('photon down'))
      .mockRejectedValueOnce(new Error('overpass de down'))
      .mockRejectedValueOnce(new Error('overpass private coffee down'));
    const service = new PoiService({ fetch: fetchMock } as unknown as HttpClient);

    const error = await service.listPois(VALID_BBOX).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as ServiceUnavailableException).message).toBe(MessageCode.GEO_POI_UNAVAILABLE);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('treats an Overpass HTML/XML error page (200) as a failed mirror', async () => {
    const htmlError = (): Response =>
      new Response('<html><body>Database error</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(htmlError())
      .mockRejectedValueOnce(new Error('photon down'))
      .mockResolvedValueOnce(htmlError())
      .mockResolvedValueOnce(htmlError());
    const service = new PoiService({ fetch: fetchMock } as unknown as HttpClient);

    const error = await service.listPois(VALID_BBOX).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as ServiceUnavailableException).message).toBe(MessageCode.GEO_POI_UNAVAILABLE);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('skips a cooled-down provider on the next uncached bbox request', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'fr down' }, 503))
      .mockResolvedValueOnce(
        jsonResponse({
          features: [photonFeature('1', 'Quán A', 108.425, 11.935, 'amenity', 'cafe')],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          features: [photonFeature('2', 'Quán B', 108.525, 12.035, 'amenity', 'cafe')],
        }),
      );
    const service = new PoiService({ fetch: fetchMock } as unknown as HttpClient);

    const first = await service.listPois(VALID_BBOX);
    const second = await service.listPois({
      south: 12.03,
      west: 108.52,
      north: 12.04,
      east: 108.53,
    });

    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0]?.[0]).toContain('overpass.openstreetmap.fr');
    expect(fetchMock.mock.calls[1]?.[0]).toContain('photon.komoot.io/reverse');
    expect(fetchMock.mock.calls[2]?.[0]).toContain('photon.komoot.io/reverse');
  });

  it('retries cooled-down providers as last resort and clears cooldown on recovery', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('fr down'))
      .mockRejectedValueOnce(new Error('photon down'))
      .mockRejectedValueOnce(new Error('de down'))
      .mockRejectedValueOnce(new Error('private coffee down'))
      .mockResolvedValueOnce(
        jsonResponse({
          elements: [nodeElement('1', 'Quán hồi phục', 12.035, 108.525, { amenity: 'cafe' })],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          elements: [nodeElement('2', 'Quán tiếp theo', 12.135, 108.625, { amenity: 'cafe' })],
        }),
      );
    const service = new PoiService({ fetch: fetchMock } as unknown as HttpClient);

    await expect(service.listPois(VALID_BBOX)).rejects.toBeInstanceOf(ServiceUnavailableException);

    const recovered = await service.listPois({
      south: 12.03,
      west: 108.52,
      north: 12.04,
      east: 108.53,
    });
    const next = await service.listPois({
      south: 12.13,
      west: 108.62,
      north: 12.14,
      east: 108.63,
    });

    expect(recovered[0]?.name).toBe('Quán hồi phục');
    expect(next[0]?.name).toBe('Quán tiếp theo');
    expect(fetchMock).toHaveBeenCalledTimes(6);
    expect(fetchMock.mock.calls[4]?.[0]).toContain('overpass.openstreetmap.fr');
    expect(fetchMock.mock.calls[5]?.[0]).toContain('overpass.openstreetmap.fr');
  });
});

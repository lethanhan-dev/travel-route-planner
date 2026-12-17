import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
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
    const fetchMock = vi.fn().mockResolvedValueOnce(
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
    const fetchMock = vi.fn().mockResolvedValueOnce(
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
        features: [photonFeature('1', 'Nhà hàng A', 108.425, 11.935, 'amenity', 'restaurant')],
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
  });

  it('falls back to the Overpass primary mirror when Photon returns 503', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'down' }, 503))
      .mockResolvedValueOnce(
        jsonResponse({
          elements: [nodeElement('1', 'Quán', 11.935, 108.425, { amenity: 'cafe' })],
        }),
      );
    const service = new PoiService({ fetch: fetchMock } as unknown as HttpClient);

    const pois = await service.listPois(VALID_BBOX);

    expect(pois).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[0]).toContain('photon.komoot.io/reverse');
    expect(fetchMock.mock.calls[1]?.[0]).toContain('overpass-api.de');
  });

  it('falls back to the second Overpass mirror when Photon rejects and the first returns 429', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce(jsonResponse({ error: 'rate limited' }, 429))
      .mockResolvedValueOnce(
        jsonResponse({
          elements: [nodeElement('1', 'Quán', 11.935, 108.425, { amenity: 'cafe' })],
        }),
      );
    const service = new PoiService({ fetch: fetchMock } as unknown as HttpClient);

    const pois = await service.listPois(VALID_BBOX);

    expect(pois).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0]?.[0]).toContain('photon.komoot.io/reverse');
    expect(fetchMock.mock.calls[1]?.[0]).toContain('overpass-api.de');
    expect(fetchMock.mock.calls[2]?.[0]).toContain('overpass.private.coffee');
  });

  it('throws 503 GEO_POI_UNAVAILABLE when Photon and all mirrors fail', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('photon down'))
      .mockRejectedValueOnce(new Error('overpass 1 down'))
      .mockRejectedValueOnce(new Error('overpass 2 down'));
    const service = new PoiService({ fetch: fetchMock } as unknown as HttpClient);

    const error = await service.listPois(VALID_BBOX).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as ServiceUnavailableException).message).toBe(MessageCode.GEO_POI_UNAVAILABLE);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('treats an Overpass HTML/XML error page (200) as a failed mirror', async () => {
    const htmlError = (): Response =>
      new Response('<html><body>Database error</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('photon down'))
      .mockResolvedValueOnce(htmlError())
      .mockResolvedValueOnce(htmlError());
    const service = new PoiService({ fetch: fetchMock } as unknown as HttpClient);

    const error = await service.listPois(VALID_BBOX).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as ServiceUnavailableException).message).toBe(MessageCode.GEO_POI_UNAVAILABLE);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

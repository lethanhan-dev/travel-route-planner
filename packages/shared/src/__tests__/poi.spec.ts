import { describe, expect, it } from 'vitest';
import { SpotCategory } from '../types.js';
import {
  PHOTON_OSM_TAGS,
  PHOTON_REVERSE_URL,
  POI_DEDUP_KM,
  buildPhotonPoiUrl,
  classifyOsmTags,
  processPhotonFeatures,
  quantizePoiBboxKey,
  type PhotonPoiFeature,
} from '../poi.js';

function feature(
  osmId: string | number,
  name: string,
  lng: number,
  lat: number,
  osmKey: string,
  osmValue: string,
  extra: Record<string, unknown> = {},
): PhotonPoiFeature {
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

describe('buildPhotonPoiUrl', () => {
  it('targets the Photon reverse endpoint with the bbox centre and limit 50', () => {
    const url = new URL(buildPhotonPoiUrl(11.93, 108.42, 11.94, 108.43));

    expect(url.origin + url.pathname).toBe(PHOTON_REVERSE_URL);
    expect(Number(url.searchParams.get('lat'))).toBeCloseTo(11.935, 9);
    expect(Number(url.searchParams.get('lon'))).toBeCloseTo(108.425, 9);
    expect(url.searchParams.get('limit')).toBe('50');
  });

  it('clamps the radius into [0.5, 8] km and appends every OSM tag', () => {
    const radius = Number(new URL(buildPhotonPoiUrl(11.93, 108.42, 11.94, 108.43)).searchParams.get('radius'));
    expect(radius).toBeGreaterThanOrEqual(0.5);
    expect(radius).toBeLessThanOrEqual(8);

    const tiny = Number(
      new URL(buildPhotonPoiUrl(11.935, 108.425, 11.9351, 108.4251)).searchParams.get('radius'),
    );
    expect(tiny).toBe(0.5);

    const url = new URL(buildPhotonPoiUrl(11.93, 108.42, 11.94, 108.43));
    const tags = url.searchParams.getAll('osm_tag');
    expect(tags).toHaveLength(PHOTON_OSM_TAGS.length);
    for (const tag of PHOTON_OSM_TAGS) {
      expect(tags).toContain(tag);
    }
  });
});

describe('quantizePoiBboxKey', () => {
  it('quantizes each bound to 1/200th of a degree and includes the limit', () => {
    expect(quantizePoiBboxKey(11.93, 108.42, 11.94, 108.43, 60)).toBe(
      '11.93,108.42,11.94,108.43:60',
    );
  });

  it('collapses nearby bounds into the same quantized key', () => {
    expect(quantizePoiBboxKey(11.931, 108.421, 11.939, 108.429, 60)).toBe(
      '11.93,108.42,11.94,108.43:60',
    );
  });

  it('distinguishes different limits', () => {
    expect(quantizePoiBboxKey(11.93, 108.42, 11.94, 108.43, 60)).not.toBe(
      quantizePoiBboxKey(11.93, 108.42, 11.94, 108.43, 30),
    );
  });
});

describe('classifyOsmTags', () => {
  it('maps each category family and its OSM tag', () => {
    expect(classifyOsmTags({ amenity: 'restaurant' })).toEqual({
      category: SpotCategory.FOOD,
      osmTag: 'amenity=restaurant',
    });
    expect(classifyOsmTags({ amenity: 'cafe' })).toEqual({
      category: SpotCategory.CAFE,
      osmTag: 'amenity=cafe',
    });
    expect(classifyOsmTags({ tourism: 'hotel' })).toEqual({
      category: SpotCategory.LODGING,
      osmTag: 'tourism=hotel',
    });
    expect(classifyOsmTags({ tourism: 'museum' })).toEqual({
      category: SpotCategory.LANDMARK,
      osmTag: 'tourism=museum',
    });
    expect(classifyOsmTags({ historic: 'castle' })).toEqual({
      category: SpotCategory.LANDMARK,
      osmTag: 'historic=castle',
    });
    expect(classifyOsmTags({ leisure: 'park' })).toEqual({
      category: SpotCategory.NATURE,
      osmTag: 'leisure=park',
    });
    expect(classifyOsmTags({ natural: 'peak' })).toEqual({
      category: SpotCategory.NATURE,
      osmTag: 'natural=peak',
    });
    expect(classifyOsmTags({ shop: 'mall' })).toEqual({
      category: SpotCategory.SHOPPING,
      osmTag: 'shop=mall',
    });
    expect(classifyOsmTags({ amenity: 'marketplace' })).toEqual({
      category: SpotCategory.SHOPPING,
      osmTag: 'amenity=marketplace',
    });
  });

  it('returns null for unsupported tags', () => {
    expect(classifyOsmTags({ amenity: 'bench' })).toBeNull();
    expect(classifyOsmTags({})).toBeNull();
  });
});

describe('processPhotonFeatures', () => {
  it('filters out-of-bbox and unnamed features, dedupes <30m, respects limit', () => {
    const pois = processPhotonFeatures(
      [
        feature('1', 'Quán trùng', 108.425, 11.935, 'amenity', 'restaurant'),
        feature('2', 'Quán trùng', 108.4251, 11.9351, 'amenity', 'restaurant'),
        feature('3', 'Ngoài vùng', 108.4, 11.9, 'amenity', 'cafe'),
        feature('4', '', 108.429, 11.931, 'amenity', 'restaurant'),
        feature('5', 'Điểm thứ năm', 108.428, 11.932, 'shop', 'mall'),
      ],
      VALID_BBOX.south,
      VALID_BBOX.west,
      VALID_BBOX.north,
      VALID_BBOX.east,
      10,
    );

    expect(pois).toHaveLength(2);
    expect(pois.filter((poi) => poi.name === 'Quán trùng')).toHaveLength(1);
    expect(pois.some((poi) => poi.name === '')).toBe(false);
    expect(pois.some((poi) => poi.name === 'Ngoài vùng')).toBe(false);
  });

  it('sorts addressed POIs before closer unaddressed ones', () => {
    const center = {
      lat: (VALID_BBOX.south + VALID_BBOX.north) / 2,
      lng: (VALID_BBOX.west + VALID_BBOX.east) / 2,
    };
    const near = feature('1', 'Gần tâm', center.lng, center.lat, 'amenity', 'restaurant');
    const far = feature('2', 'Xa có địa chỉ', 108.429, 11.939, 'amenity', 'cafe', {
      housenumber: '10',
      street: 'Trần Phú',
    });

    const pois = processPhotonFeatures(
      [near, far],
      VALID_BBOX.south,
      VALID_BBOX.west,
      VALID_BBOX.north,
      VALID_BBOX.east,
      10,
    );

    expect(pois[0]?.name).toBe('Xa có địa chỉ');
  });

  it('truncates to the requested limit after sorting', () => {
    const features = Array.from({ length: 5 }, (_, index) =>
      feature(String(index + 1), `POI ${index + 1}`, 108.425 + index * 0.0005, 11.935, 'amenity', 'cafe'),
    );

    const pois = processPhotonFeatures(
      features,
      VALID_BBOX.south,
      VALID_BBOX.west,
      VALID_BBOX.north,
      VALID_BBOX.east,
      3,
    );

    expect(pois).toHaveLength(3);
  });

  it('keeps POIs that are farther than the dedupe distance', () => {
    const pois = processPhotonFeatures(
      [
        feature('1', 'Trùng tên', 108.425, 11.935, 'amenity', 'restaurant'),
        feature('2', 'Trùng tên', 108.43, 11.935, 'amenity', 'restaurant'),
      ],
      VALID_BBOX.south,
      VALID_BBOX.west,
      VALID_BBOX.north,
      VALID_BBOX.east,
      10,
    );

    expect(pois).toHaveLength(2);
  });

  it('exposes the dedupe threshold as 0.03 km', () => {
    expect(POI_DEDUP_KM).toBe(0.03);
  });
});

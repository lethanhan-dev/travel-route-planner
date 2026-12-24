import { describe, expect, it } from 'vitest';
import {
  buildCirclePolygon,
  buildRouteFeatureCollection,
  buildSectorPolygon,
  latLngTupleToLngLat,
  leafletZoomToMapLibre,
  normalizeBearingDeg,
  signedBearingOffsetDeg,
  toLngLat,
  toMapLibrePadding,
  tuplesToLngLatBounds,
} from './maplibre';

describe('bearing helpers', () => {
  it('normalizes bearings to [0, 360)', () => {
    expect(normalizeBearingDeg(0)).toBe(0);
    expect(normalizeBearingDeg(360)).toBe(0);
    expect(normalizeBearingDeg(-90)).toBe(270);
    expect(normalizeBearingDeg(450)).toBe(90);
    expect(normalizeBearingDeg(Number.NaN)).toBe(0);
  });

  it('computes shortest signed offset from North', () => {
    expect(signedBearingOffsetDeg(0)).toBe(0);
    expect(signedBearingOffsetDeg(30)).toBe(30);
    expect(signedBearingOffsetDeg(330)).toBe(-30);
    expect(signedBearingOffsetDeg(180)).toBe(180);
  });
});

describe('coordinate & zoom helpers', () => {
  it('swaps [lat, lng] to MapLibre [lng, lat]', () => {
    expect(toLngLat({ lat: 10.774, lng: 106.701 })).toEqual([106.701, 10.774]);
    expect(latLngTupleToLngLat([11.94, 108.44])).toEqual([108.44, 11.94]);
  });

  it('converts Leaflet zoom scale to MapLibre 512px scale', () => {
    expect(leafletZoomToMapLibre(14)).toBe(13);
    expect(leafletZoomToMapLibre(0)).toBe(0);
  });

  it('computes bounds in [[minLng, minLat], [maxLng, maxLat]] order', () => {
    expect(tuplesToLngLatBounds([])).toBeNull();
    expect(
      tuplesToLngLatBounds([
        [10.77, 106.7],
        [10.79, 106.68],
      ]),
    ).toEqual([
      [106.68, 10.77],
      [106.7, 10.79],
    ]);
  });

  it('maps focus padding to MapLibre PaddingOptions', () => {
    const desktop = toMapLibrePadding(900, false, false);
    expect(desktop.top).toBe(96);
    expect(desktop.left).toBe(40);
    expect(desktop.bottom).toBe(48);
    expect(desktop.right).toBe(40);

    const mobileWithDays = toMapLibrePadding(844, true, true, true);
    expect(mobileWithDays.bottom).toBe(310);
  });
});

describe('GeoJSON builders', () => {
  it('creates a closed circle polygon in [lng, lat] coordinates', () => {
    const feature = buildCirclePolygon(
      { lat: 10.774, lng: 106.701 },
      100,
      { color: '#7C3AED', fillOpacity: 0.06, strokeOpacity: 0.55, strokeWidth: 1.5, dashed: true },
      16,
    );
    const ring = feature.geometry.coordinates[0]!;
    expect(ring).toHaveLength(17);
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    expect(ring[0]![0]).toBeCloseTo(106.701, 3);
  });

  it('creates a closed sector wedge polygon', () => {
    const feature = buildSectorPolygon(
      { lat: 11.94, lng: 108.44 },
      1,
      3,
      -30,
      30,
      { color: '#0D9488', fillOpacity: 0.1, strokeOpacity: 0.75, strokeWidth: 1.25, dashed: true },
      8,
    );
    const ring = feature.geometry.coordinates[0]!;
    expect(ring.length).toBeGreaterThan(10);
    expect(ring[0]).toEqual(ring[ring.length - 1]);
  });

  it('orders background routes, highlighted halo + stroke, and live runner on top', () => {
    const fc = buildRouteFeatureCollection(
      [
        {
          positions: [
            [10.77, 106.7],
            [10.78, 106.71],
          ],
          color: '#EA580C',
          isRoad: true,
          fadedBySpot: true,
        },
      ],
      {
        positions: [
          [10.77, 106.7],
          [10.775, 106.705],
        ],
        color: '#0D9488',
        isRoad: true,
      },
      {
        positions: [
          [10.772, 106.702],
          [10.776, 106.706],
        ],
        isRoad: false,
      },
    );
    expect(fc.features).toHaveLength(5);
    expect(fc.features[0]!.properties.opacity).toBeCloseTo(0.16, 2);
    expect(fc.features[1]!.properties.isHalo).toBe(true);
    expect(fc.features[2]!.properties.color).toBe('#0D9488');
    expect(fc.features[3]!.properties.color).toBe('#ffffff');
    expect(fc.features[4]!.properties.dashed).toBe(true);
  });
});

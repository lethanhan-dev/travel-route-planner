import { describe, expect, it } from 'vitest';
import type { LayerSpecification, StyleSpecification } from 'maplibre-gl';
import {
  CALM_MAP_PALETTE,
  RASTER_FALLBACK_STYLE,
  applyCalmMapPalette,
  buildCirclePolygon,
  buildRouteFeatureCollection,
  buildSectorPolygon,
  latLngTupleToLngLat,
  leafletZoomToMapLibre,
  normalizeBearingDeg,
  signedBearingOffsetDeg,
  toLngLat,
  toMapLibrePadding,
  transformCalmVectorStyle,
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

function buildCalmTestStyle(): StyleSpecification {
  return {
    version: 8,
    sources: {},
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#000000' } },
      {
        id: 'park',
        type: 'fill',
        source: 'vector',
        paint: { 'fill-color': '#000000', 'fill-opacity': 0.2 },
      },
      { id: 'water', type: 'fill', source: 'vector', paint: { 'fill-color': '#000000' } },
      { id: 'building', type: 'fill', source: 'vector', paint: { 'fill-color': '#000000' } },
      {
        id: 'building-3d',
        type: 'fill-extrusion',
        source: 'vector',
        paint: { 'fill-extrusion-color': '#000000', 'fill-extrusion-opacity': 0.2 },
      },
      {
        id: 'road_motorway',
        type: 'line',
        source: 'vector',
        paint: { 'line-color': '#000000', 'line-width': 4, 'line-opacity': 0.9 },
      },
      {
        id: 'road_motorway_casing',
        type: 'line',
        source: 'vector',
        paint: { 'line-color': '#000000', 'line-width': 6 },
      },
      {
        id: 'road_trunk_primary',
        type: 'line',
        source: 'vector',
        paint: { 'line-color': '#000000', 'line-width': 3 },
      },
      {
        id: 'road_trunk_primary_casing',
        type: 'line',
        source: 'vector',
        paint: { 'line-color': '#000000', 'line-width': 5 },
      },
      {
        id: 'road_secondary_tertiary',
        type: 'line',
        source: 'vector',
        paint: { 'line-color': '#000000', 'line-width': 2 },
      },
      {
        id: 'road_secondary_tertiary_casing',
        type: 'line',
        source: 'vector',
        paint: { 'line-color': '#000000', 'line-width': 4 },
      },
      {
        id: 'road_major_rail',
        type: 'line',
        source: 'vector',
        paint: { 'line-color': '#000000', 'line-dasharray': [2, 2] },
      },
      {
        id: 'label_city',
        type: 'symbol',
        source: 'vector',
        paint: {
          'text-color': '#000000',
          'text-halo-color': '#000000',
          'text-halo-width': 1.5,
        },
      },
      {
        id: 'label_state',
        type: 'symbol',
        source: 'vector',
        paint: { 'text-color': '#000000', 'text-halo-color': '#000000' },
      },
      {
        id: 'water_name_point_label',
        type: 'symbol',
        source: 'vector',
        paint: { 'text-color': '#000000', 'text-halo-color': '#000000' },
      },
      {
        id: 'unmatched-custom',
        type: 'line',
        source: 'vector',
        paint: { 'line-color': '#123456', 'line-width': 2 },
      },
    ],
  };
}

function layerById(style: StyleSpecification, id: string): LayerSpecification {
  const layer = style.layers.find((candidate) => candidate.id === id);
  if (!layer) {
    throw new Error(`Missing layer ${id}`);
  }
  return layer;
}

describe('calm pastel vector palette', () => {
  it('returns the raster fallback style unchanged', () => {
    const result = applyCalmMapPalette(RASTER_FALLBACK_STYLE);
    expect(result).toBe(RASTER_FALLBACK_STYLE);
    expect(result.layers).toBe(RASTER_FALLBACK_STYLE.layers);
  });

  it('recolors Liberty layers while preserving existing paint and immutability', () => {
    const original = buildCalmTestStyle();
    const snapshot = structuredClone(original);

    const result = applyCalmMapPalette(original);

    expect(result).not.toBe(original);
    expect(original).toEqual(snapshot);
    expect(result).toEqual(expect.any(Object));

    expect(layerById(result, 'background').paint).toEqual({
      'background-color': CALM_MAP_PALETTE.background,
    });
    expect(layerById(result, 'park').paint).toEqual({
      'fill-color': CALM_MAP_PALETTE.park,
      'fill-opacity': 0.85,
      'fill-outline-color': CALM_MAP_PALETTE.parkOutline,
    });
    expect(layerById(result, 'water').paint).toEqual({
      'fill-color': CALM_MAP_PALETTE.water,
    });
    expect(layerById(result, 'building').paint).toMatchObject({
      'fill-color': CALM_MAP_PALETTE.building,
      'fill-outline-color': [
        'interpolate',
        ['linear'],
        ['zoom'],
        13,
        CALM_MAP_PALETTE.buildingOutlineLow,
        14,
        CALM_MAP_PALETTE.buildingOutline,
      ],
    });
    expect(layerById(result, 'building-3d').paint).toEqual({
      'fill-extrusion-color': CALM_MAP_PALETTE.building3d,
      'fill-extrusion-opacity': 0.75,
    });

    expect(layerById(result, 'road_motorway').paint).toEqual({
      'line-color': CALM_MAP_PALETTE.motorway,
      'line-width': 4,
      'line-opacity': 0.9,
    });
    expect(layerById(result, 'road_motorway_casing').paint).toEqual({
      'line-color': CALM_MAP_PALETTE.motorwayCasing,
      'line-width': 6,
    });
    expect(layerById(result, 'road_trunk_primary').paint).toEqual({
      'line-color': CALM_MAP_PALETTE.trunkPrimary,
      'line-width': 3,
    });
    expect(layerById(result, 'road_trunk_primary_casing').paint).toEqual({
      'line-color': CALM_MAP_PALETTE.trunkPrimaryCasing,
      'line-width': 5,
    });
    expect(layerById(result, 'road_secondary_tertiary').paint).toEqual({
      'line-color': CALM_MAP_PALETTE.white,
      'line-width': 2,
    });
    expect(layerById(result, 'road_secondary_tertiary_casing').paint).toEqual({
      'line-color': CALM_MAP_PALETTE.secondaryTertiaryCasing,
      'line-width': 4,
    });
    expect(layerById(result, 'road_major_rail').paint).toEqual({
      'line-color': CALM_MAP_PALETTE.rail,
      'line-dasharray': [2, 2],
    });

    expect(layerById(result, 'label_city').paint).toEqual({
      'text-color': CALM_MAP_PALETTE.labelStrong,
      'text-halo-color': CALM_MAP_PALETTE.white,
      'text-halo-width': 1.5,
    });
    expect(layerById(result, 'label_state').paint).toEqual({
      'text-color': CALM_MAP_PALETTE.label,
      'text-halo-color': CALM_MAP_PALETTE.white,
    });
    expect(layerById(result, 'water_name_point_label').paint).toEqual({
      'text-color': CALM_MAP_PALETTE.waterLabel,
      'text-halo-color': 'rgba(255, 255, 255, 0.85)',
    });
    expect(layerById(result, 'unmatched-custom').paint).toEqual({
      'line-color': '#123456',
      'line-width': 2,
    });

    expect(layerById(original, 'background').paint).toEqual({
      'background-color': '#000000',
    });
  });

  it('transformCalmVectorStyle delegates for undefined and defined previous styles', () => {
    const next = buildCalmTestStyle();
    const expected = applyCalmMapPalette(next);

    expect(transformCalmVectorStyle(undefined, next)).toEqual(expected);

    const previous = buildCalmTestStyle();
    expect(transformCalmVectorStyle(previous, next)).toEqual(expected);
    expect(transformCalmVectorStyle(previous, next)).not.toBe(next);
  });
});

import * as maplibregl from 'maplibre-gl';
import type {
  BackgroundLayerSpecification,
  FillExtrusionLayerSpecification,
  FillLayerSpecification,
  LayerSpecification,
  LineLayerSpecification,
  LngLatBoundsLike,
  PaddingOptions,
  StyleSpecification,
  SymbolLayerSpecification,
} from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { destinationPoint, type GeoPoint } from '@travel-planner/shared';
import { computeClusterFocusPadding } from './mapFocus';

// Point MapLibre GL v6 explicitly at its bundled worker so Vite dev pre-bundling
// and production builds both load vector tiles reliably.
if (typeof window !== 'undefined' && typeof maplibregl.setWorkerUrl === 'function') {
  maplibregl.setWorkerUrl(maplibreWorkerUrl);
}

/** Free OpenFreeMap Liberty vector style (OSM data, native upright multilingual labels). */
export const VECTOR_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

/** Automatic raster OSM fallback when WebGL vector style cannot be reached. */
export const RASTER_FALLBACK_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    'osm-raster': {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxzoom: 19,
    },
  },
  layers: [
    {
      id: 'osm-raster-layer',
      type: 'raster',
      source: 'osm-raster',
      minzoom: 0,
      maxzoom: 20,
    },
  ],
};

/** Calm pastel Google Maps-inspired palette applied on top of OpenFreeMap Liberty. */
export const CALM_MAP_PALETTE = {
  background: '#F1F3F4',
  park: '#D4F2DD',
  parkOutline: '#BBE7C9',
  parkOutlineSoft: '#C3E8CE',
  wood: '#C3EBD0',
  grass: '#D4F2DD',
  pitch: '#CFEFD9',
  cemetery: '#DCE9DF',
  residentialLow: 'rgba(232, 234, 237, 0.55)',
  residentialMid: 'rgba(238, 240, 242, 0.45)',
  hospital: '#FCE8E6',
  school: '#ECEFF1',
  sand: '#F5EFE0',
  aeroway: '#E8EAED',
  water: '#AADAFF',
  building: '#E6E8EC',
  buildingOutlineLow: 'rgba(214, 218, 224, 0.35)',
  buildingOutline: '#D6DAE0',
  building3d: '#E6E8EC',
  white: '#FFFFFF',
  motorway: '#BDCAD9',
  motorwayTunnel: '#CED8E4',
  motorwayLink: '#C5D1DF',
  motorwayLinkTunnel: '#D4DDE8',
  motorwayCasing: '#96A6BA',
  trunkPrimary: '#CFD8E3',
  trunkPrimaryTunnel: '#DCE3EC',
  trunkPrimaryCasing: '#AAB7C7',
  secondaryTertiaryTunnel: '#F6F8FA',
  secondaryTertiaryCasing: '#D3DAE3',
  minorCasing: '#E1E5EA',
  pathPedestrian: '#E6E9EE',
  rail: '#C6CDD5',
  boundary: '#B0B8C2',
  boundaryMinor: '#C5CCD4',
  labelStrong: '#3C4043',
  label: '#5F6368',
  labelPath: '#7B848E',
  waterLabel: '#4B83B8',
  waterwayLabel: '#5B93C6',
  transitLabel: '#3D6A99',
} as const;

type BackgroundPaintOverride = Partial<NonNullable<BackgroundLayerSpecification['paint']>>;
type FillExtrusionPaintOverride = Partial<
  NonNullable<FillExtrusionLayerSpecification['paint']>
>;
type FillPaintOverride = Partial<NonNullable<FillLayerSpecification['paint']>>;
type LinePaintOverride = Partial<NonNullable<LineLayerSpecification['paint']>>;
type SymbolPaintOverride = Partial<NonNullable<SymbolLayerSpecification['paint']>>;

const BACKGROUND_PAINT_OVERRIDES: Record<string, BackgroundPaintOverride> = {
  background: { 'background-color': CALM_MAP_PALETTE.background },
};

const FILL_PAINT_OVERRIDES: Record<string, FillPaintOverride> = {
  park: {
    'fill-color': CALM_MAP_PALETTE.park,
    'fill-opacity': 0.85,
    'fill-outline-color': CALM_MAP_PALETTE.parkOutline,
  },
  landcover_wood: {
    'fill-color': CALM_MAP_PALETTE.wood,
    'fill-opacity': 0.55,
  },
  landcover_grass: {
    'fill-color': CALM_MAP_PALETTE.grass,
    'fill-opacity': 0.5,
  },
  landuse_pitch: { 'fill-color': CALM_MAP_PALETTE.pitch },
  landuse_track: { 'fill-color': CALM_MAP_PALETTE.pitch },
  landuse_cemetery: { 'fill-color': CALM_MAP_PALETTE.cemetery },
  landuse_residential: {
    'fill-color': [
      'interpolate',
      ['linear'],
      ['zoom'],
      9,
      CALM_MAP_PALETTE.residentialLow,
      12,
      CALM_MAP_PALETTE.residentialMid,
    ],
  },
  landuse_hospital: { 'fill-color': CALM_MAP_PALETTE.hospital },
  landuse_school: { 'fill-color': CALM_MAP_PALETTE.school },
  landcover_sand: { 'fill-color': CALM_MAP_PALETTE.sand },
  aeroway_fill: { 'fill-color': CALM_MAP_PALETTE.aeroway },
  water: { 'fill-color': CALM_MAP_PALETTE.water },
  building: {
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
  },
};

const FILL_EXTRUSION_PAINT_OVERRIDES: Record<string, FillExtrusionPaintOverride> = {
  'building-3d': {
    'fill-extrusion-color': CALM_MAP_PALETTE.building3d,
    'fill-extrusion-opacity': 0.75,
  },
};

const MOTORWAY_CASING_LAYER_IDS = [
  'road_motorway_casing',
  'bridge_motorway_casing',
  'tunnel_motorway_casing',
  'road_motorway_link_casing',
  'bridge_motorway_link_casing',
  'tunnel_motorway_link_casing',
] as const;

const TRUNK_PRIMARY_CASING_LAYER_IDS = [
  'road_trunk_primary_casing',
  'bridge_trunk_primary_casing',
  'tunnel_trunk_primary_casing',
] as const;

const SECONDARY_TERTIARY_CASING_LAYER_IDS = [
  'road_secondary_tertiary_casing',
  'bridge_secondary_tertiary_casing',
  'tunnel_secondary_tertiary_casing',
  'road_link_casing',
  'bridge_link_casing',
  'tunnel_link_casing',
] as const;

const MINOR_CASING_LAYER_IDS = [
  'road_minor_casing',
  'road_service_track_casing',
  'bridge_street_casing',
  'bridge_service_track_casing',
  'bridge_path_pedestrian_casing',
  'tunnel_street_casing',
  'tunnel_service_track_casing',
] as const;

const RAIL_LAYER_IDS = [
  'road_major_rail',
  'road_major_rail_hatching',
  'road_transit_rail',
  'road_transit_rail_hatching',
  'bridge_major_rail',
  'bridge_major_rail_hatching',
  'bridge_transit_rail',
  'bridge_transit_rail_hatching',
  'tunnel_major_rail',
  'tunnel_major_rail_hatching',
  'tunnel_transit_rail',
  'tunnel_transit_rail_hatching',
] as const;

const LINE_PAINT_OVERRIDES: Record<string, LinePaintOverride> = {
  park_outline: { 'line-color': CALM_MAP_PALETTE.parkOutlineSoft },
  waterway_tunnel: { 'line-color': CALM_MAP_PALETTE.water },
  waterway_river: { 'line-color': CALM_MAP_PALETTE.water },
  waterway_other: { 'line-color': CALM_MAP_PALETTE.water },
  aeroway_runway: { 'line-color': CALM_MAP_PALETTE.white },
  aeroway_taxiway: { 'line-color': CALM_MAP_PALETTE.white },
  road_motorway: { 'line-color': CALM_MAP_PALETTE.motorway },
  bridge_motorway: { 'line-color': CALM_MAP_PALETTE.motorway },
  tunnel_motorway: { 'line-color': CALM_MAP_PALETTE.motorwayTunnel },
  road_motorway_link: { 'line-color': CALM_MAP_PALETTE.motorwayLink },
  bridge_motorway_link: { 'line-color': CALM_MAP_PALETTE.motorwayLink },
  tunnel_motorway_link: { 'line-color': CALM_MAP_PALETTE.motorwayLinkTunnel },
  road_trunk_primary: { 'line-color': CALM_MAP_PALETTE.trunkPrimary },
  bridge_trunk_primary: { 'line-color': CALM_MAP_PALETTE.trunkPrimary },
  tunnel_trunk_primary: { 'line-color': CALM_MAP_PALETTE.trunkPrimaryTunnel },
  road_secondary_tertiary: { 'line-color': CALM_MAP_PALETTE.white },
  bridge_secondary_tertiary: { 'line-color': CALM_MAP_PALETTE.white },
  road_link: { 'line-color': CALM_MAP_PALETTE.white },
  bridge_link: { 'line-color': CALM_MAP_PALETTE.white },
  tunnel_secondary_tertiary: { 'line-color': CALM_MAP_PALETTE.secondaryTertiaryTunnel },
  tunnel_link: { 'line-color': CALM_MAP_PALETTE.secondaryTertiaryTunnel },
  road_path_pedestrian: { 'line-color': CALM_MAP_PALETTE.pathPedestrian },
  bridge_path_pedestrian: { 'line-color': CALM_MAP_PALETTE.pathPedestrian },
  tunnel_path_pedestrian: { 'line-color': CALM_MAP_PALETTE.pathPedestrian },
  boundary_2: { 'line-color': CALM_MAP_PALETTE.boundary },
  boundary_disputed: { 'line-color': CALM_MAP_PALETTE.boundary },
  boundary_3: { 'line-color': CALM_MAP_PALETTE.boundaryMinor },
};

for (const layerId of MOTORWAY_CASING_LAYER_IDS) {
  LINE_PAINT_OVERRIDES[layerId] = { 'line-color': CALM_MAP_PALETTE.motorwayCasing };
}
for (const layerId of TRUNK_PRIMARY_CASING_LAYER_IDS) {
  LINE_PAINT_OVERRIDES[layerId] = { 'line-color': CALM_MAP_PALETTE.trunkPrimaryCasing };
}
for (const layerId of SECONDARY_TERTIARY_CASING_LAYER_IDS) {
  LINE_PAINT_OVERRIDES[layerId] = { 'line-color': CALM_MAP_PALETTE.secondaryTertiaryCasing };
}
for (const layerId of MINOR_CASING_LAYER_IDS) {
  LINE_PAINT_OVERRIDES[layerId] = { 'line-color': CALM_MAP_PALETTE.minorCasing };
}
for (const layerId of RAIL_LAYER_IDS) {
  LINE_PAINT_OVERRIDES[layerId] = { 'line-color': CALM_MAP_PALETTE.rail };
}

const STRONG_LABEL_LAYER_IDS = [
  'label_city',
  'label_city_capital',
  'label_town',
  'label_village',
  'label_country_1',
  'label_country_2',
  'label_country_3',
] as const;

const SECONDARY_LABEL_LAYER_IDS = ['label_state', 'label_other'] as const;

const MAJOR_ROAD_LABEL_LAYER_IDS = ['highway-name-major', 'highway-name-minor'] as const;

const POI_LABEL_LAYER_IDS = ['poi_r20', 'poi_r7', 'poi_r1', 'airport'] as const;

const WATER_LABEL_LAYER_IDS = ['water_name_point_label', 'water_name_line_label'] as const;

const SYMBOL_PAINT_OVERRIDES: Record<string, SymbolPaintOverride> = {
  'highway-name-path': {
    'text-color': CALM_MAP_PALETTE.labelPath,
    'text-halo-color': CALM_MAP_PALETTE.background,
  },
  waterway_line_label: {
    'text-color': CALM_MAP_PALETTE.waterwayLabel,
    'text-halo-color': 'rgba(255, 255, 255, 0.85)',
  },
  poi_transit: {
    'text-color': CALM_MAP_PALETTE.transitLabel,
    'text-halo-color': CALM_MAP_PALETTE.white,
  },
};

for (const layerId of STRONG_LABEL_LAYER_IDS) {
  SYMBOL_PAINT_OVERRIDES[layerId] = {
    'text-color': CALM_MAP_PALETTE.labelStrong,
    'text-halo-color': CALM_MAP_PALETTE.white,
  };
}
for (const layerId of SECONDARY_LABEL_LAYER_IDS) {
  SYMBOL_PAINT_OVERRIDES[layerId] = {
    'text-color': CALM_MAP_PALETTE.label,
    'text-halo-color': CALM_MAP_PALETTE.white,
  };
}
for (const layerId of MAJOR_ROAD_LABEL_LAYER_IDS) {
  SYMBOL_PAINT_OVERRIDES[layerId] = {
    'text-color': CALM_MAP_PALETTE.label,
    'text-halo-color': CALM_MAP_PALETTE.white,
  };
}
for (const layerId of WATER_LABEL_LAYER_IDS) {
  SYMBOL_PAINT_OVERRIDES[layerId] = {
    'text-color': CALM_MAP_PALETTE.waterLabel,
    'text-halo-color': 'rgba(255, 255, 255, 0.85)',
  };
}
for (const layerId of POI_LABEL_LAYER_IDS) {
  SYMBOL_PAINT_OVERRIDES[layerId] = {
    'text-color': CALM_MAP_PALETTE.label,
    'text-halo-color': CALM_MAP_PALETTE.white,
  };
}

function recolorLayer(layer: LayerSpecification): LayerSpecification {
  switch (layer.type) {
    case 'background': {
      const override = BACKGROUND_PAINT_OVERRIDES[layer.id];
      if (!override) {
        return layer;
      }
      return { ...layer, paint: { ...layer.paint, ...override } };
    }
    case 'fill': {
      const override = FILL_PAINT_OVERRIDES[layer.id];
      if (!override) {
        return layer;
      }
      return { ...layer, paint: { ...layer.paint, ...override } };
    }
    case 'fill-extrusion': {
      const override = FILL_EXTRUSION_PAINT_OVERRIDES[layer.id];
      if (!override) {
        return layer;
      }
      return { ...layer, paint: { ...layer.paint, ...override } };
    }
    case 'line': {
      const override = LINE_PAINT_OVERRIDES[layer.id];
      if (!override) {
        return layer;
      }
      return { ...layer, paint: { ...layer.paint, ...override } };
    }
    case 'symbol': {
      const override = SYMBOL_PAINT_OVERRIDES[layer.id];
      if (!override) {
        return layer;
      }
      return { ...layer, paint: { ...layer.paint, ...override } };
    }
    default:
      return layer;
  }
}

/**
 * Returns a recolored copy of a vector style using the calm pastel palette.
 * Raster-only styles (including `RASTER_FALLBACK_STYLE`) pass through unchanged.
 */
export function applyCalmMapPalette(style: StyleSpecification): StyleSpecification {
  if (!style.layers.some((layer) => layer.type !== 'raster')) {
    return style;
  }
  return { ...style, layers: style.layers.map(recolorLayer) };
}

/** MapLibre `transformStyle` hook that recolors each loaded vector style. */
export function transformCalmVectorStyle(
  _previous: StyleSpecification | undefined,
  next: StyleSpecification,
): StyleSpecification {
  return applyCalmMapPalette(next);
}

/** Default map view (Da Lat center, MapLibre zoom scale ≈ Leaflet zoom - 1). */
export const DEFAULT_CENTER_LNGLAT: [number, number] = [108.4419, 11.9404];
export const DEFAULT_ZOOM_MAPLIBRE = 12;

export interface LineStringFeatureProperties {
  color: string;
  width: number;
  opacity: number;
  dashed: boolean;
  isHighlight: boolean;
  isHalo: boolean;
}

export interface LineStringFeature {
  type: 'Feature';
  properties: LineStringFeatureProperties;
  geometry: {
    type: 'LineString';
    coordinates: [number, number][];
  };
}

export interface LineStringFeatureCollection {
  type: 'FeatureCollection';
  features: LineStringFeature[];
}

export interface PolygonFeatureProperties {
  color: string;
  fillOpacity: number;
  strokeOpacity: number;
  strokeWidth: number;
  dashed: boolean;
}

export interface PolygonFeature {
  type: 'Feature';
  properties: PolygonFeatureProperties;
  geometry: {
    type: 'Polygon';
    coordinates: [number, number][][];
  };
}

export interface PolygonFeatureCollection {
  type: 'FeatureCollection';
  features: PolygonFeature[];
}

export interface RouteSegmentInput {
  positions: readonly (readonly [number, number])[];
  color: string;
  isRoad: boolean;
  fadedBySpot?: boolean;
  fadedByCluster?: boolean;
  runnerActive?: boolean;
  highlighted?: boolean;
}

/** Normalizes any bearing angle in degrees to `[0, 360)`. */
export function normalizeBearingDeg(bearing: number): number {
  if (!Number.isFinite(bearing)) {
    return 0;
  }
  return ((bearing % 360) + 360) % 360;
}

/** Returns the shortest signed angle in `(-180, 180]` from North (`0°`). */
export function signedBearingOffsetDeg(bearing: number): number {
  const normalized = normalizeBearingDeg(bearing);
  return normalized > 180 ? normalized - 360 : normalized;
}

/** Safely reads the current MapLibre bearing in degrees (`[0, 360)`). */
export function getMapBearing(map: maplibregl.Map | null | undefined): number {
  if (!map) {
    return 0;
  }
  return normalizeBearingDeg(map.getBearing());
}

/** Safely rotates the MapLibre map to the target bearing (animated when requested). */
export function setMapBearing(
  map: maplibregl.Map | null | undefined,
  bearingDeg: number,
  animate = true,
): void {
  if (!map) {
    return;
  }
  const normalized = normalizeBearingDeg(bearingDeg);
  if (animate) {
    map.easeTo({ bearing: normalized, pitch: 0, duration: 250 });
  } else {
    map.setBearing(normalized);
  }
}

/** Smoothly resets the MapLibre map back to North (`0°`). */
export function resetMapNorth(map: maplibregl.Map | null | undefined): void {
  setMapBearing(map, 0, true);
}

/** Converts `{ lat, lng }` to MapLibre `[lng, lat]` order. */
export function toLngLat(point: GeoPoint): [number, number] {
  return [point.lng, point.lat];
}

/** Converts Leaflet `[lat, lng]` tuple to MapLibre `[lng, lat]` order. */
export function latLngTupleToLngLat(tuple: readonly [number, number]): [number, number] {
  return [tuple[1], tuple[0]];
}

/** Converts a Leaflet zoom level (256px tiles) to MapLibre zoom scale (512px). */
export function leafletZoomToMapLibre(leafletZoom: number): number {
  return Math.max(0, leafletZoom - 1);
}

/** Checks that the map container has non-zero layout dimensions before fitting/flying. */
export function isMapReady(map: maplibregl.Map | null | undefined): boolean {
  if (!map) {
    return false;
  }
  const container = map.getContainer();
  return (
    Number.isFinite(container.clientWidth) &&
    Number.isFinite(container.clientHeight) &&
    container.clientWidth > 0 &&
    container.clientHeight > 0
  );
}

/** Converts repo focus padding into MapLibre `PaddingOptions`. */
export function toMapLibrePadding(
  mapHeight: number,
  mobileBottomInset: boolean,
  mobileSheetOpen: boolean,
  hasDayBar = false,
): PaddingOptions {
  const padding = computeClusterFocusPadding(
    mapHeight,
    mobileBottomInset,
    mobileSheetOpen,
    hasDayBar,
  );
  return {
    top: padding.paddingTopLeft[1],
    left: padding.paddingTopLeft[0],
    bottom: padding.paddingBottomRight[1],
    right: padding.paddingBottomRight[0],
  };
}

/** Builds a MapLibre `LngLatBoundsLike` from `[lat, lng]` tuples, or `null` when empty. */
export function tuplesToLngLatBounds(
  points: readonly (readonly [number, number])[],
): LngLatBoundsLike | null {
  if (points.length === 0) {
    return null;
  }
  let minLng = Number.POSITIVE_INFINITY;
  let maxLng = Number.NEGATIVE_INFINITY;
  let minLat = Number.POSITIVE_INFINITY;
  let maxLat = Number.NEGATIVE_INFINITY;
  for (const [lat, lng] of points) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      continue;
    }
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  if (!Number.isFinite(minLng)) {
    return null;
  }
  return [
    [minLng, minLat],
    [maxLng, maxLat],
  ];
}

/** Builds a closed geodesic polygon approximating a circle in `[lng, lat]` order. */
export function buildCirclePolygon(
  center: GeoPoint,
  radiusMeters: number,
  properties: PolygonFeatureProperties,
  steps = 48,
): PolygonFeature {
  const radiusKm = Math.max(0, radiusMeters) / 1000;
  const ring: [number, number][] = [];
  for (let i = 0; i < steps; i += 1) {
    const bearing = (360 * i) / steps;
    const pt = destinationPoint(center, bearing, radiusKm);
    ring.push([pt.lng, pt.lat]);
  }
  if (ring.length > 0) {
    ring.push([ring[0]![0], ring[0]![1]]);
  }
  return {
    type: 'Feature',
    properties,
    geometry: {
      type: 'Polygon',
      coordinates: [ring],
    },
  };
}

/** Builds a closed annular sector wedge polygon in `[lng, lat]` order. */
export function buildSectorPolygon(
  center: GeoPoint,
  innerRadiusKm: number,
  outerRadiusKm: number,
  startBearingDeg: number,
  endBearingDeg: number,
  properties: PolygonFeatureProperties,
  steps = 16,
): PolygonFeature {
  const ring: [number, number][] = [];
  for (let step = 0; step <= steps; step += 1) {
    const bearing = startBearingDeg + ((endBearingDeg - startBearingDeg) * step) / steps;
    const pt = destinationPoint(center, bearing, outerRadiusKm);
    ring.push([pt.lng, pt.lat]);
  }
  for (let step = steps; step >= 0; step -= 1) {
    const bearing = startBearingDeg + ((endBearingDeg - startBearingDeg) * step) / steps;
    const pt = destinationPoint(center, bearing, innerRadiusKm);
    ring.push([pt.lng, pt.lat]);
  }
  if (ring.length > 0) {
    ring.push([ring[0]![0], ring[0]![1]]);
  }
  return {
    type: 'Feature',
    properties,
    geometry: {
      type: 'Polygon',
      coordinates: [ring],
    },
  };
}

/**
 * Builds a draw-ordered GeoJSON FeatureCollection for all route polylines:
 * background lines first, highlighted leg white halo + foreground stroke next,
 * and live `TripRunner` route on very top.
 */
export function buildRouteFeatureCollection(
  background: readonly RouteSegmentInput[],
  highlighted: RouteSegmentInput | null,
  liveRunner: { positions: readonly (readonly [number, number])[]; isRoad: boolean } | null,
): LineStringFeatureCollection {
  const features: LineStringFeature[] = [];

  for (const entry of background) {
    if (entry.positions.length < 2) {
      continue;
    }
    const runnerActive = entry.runnerActive === true;
    const fadedBySpot = entry.fadedBySpot === true;
    const fadedByCluster = entry.fadedByCluster === true;
    features.push({
      type: 'Feature',
      properties: {
        color: entry.color,
        width: runnerActive ? 3 : fadedBySpot ? (entry.isRoad ? 3.5 : 3) : entry.isRoad ? 5 : 4,
        opacity: runnerActive
          ? 0.14
          : fadedBySpot
            ? 0.16
            : fadedByCluster
              ? 0.24
              : entry.isRoad
                ? 0.92
                : 0.72,
        dashed: !entry.isRoad,
        isHighlight: false,
        isHalo: false,
      },
      geometry: {
        type: 'LineString',
        coordinates: entry.positions.map(latLngTupleToLngLat),
      },
    });
  }

  if (highlighted && highlighted.positions.length >= 2) {
    const coords = highlighted.positions.map(latLngTupleToLngLat);
    const runnerActive = highlighted.runnerActive === true;
    features.push({
      type: 'Feature',
      properties: {
        color: '#ffffff',
        width: runnerActive ? 3 : highlighted.isRoad ? 9 : 8,
        opacity: runnerActive ? 0 : 0.9,
        dashed: !highlighted.isRoad,
        isHighlight: true,
        isHalo: true,
      },
      geometry: { type: 'LineString', coordinates: coords },
    });
    features.push({
      type: 'Feature',
      properties: {
        color: highlighted.color,
        width: runnerActive ? 3 : highlighted.isRoad ? 6 : 5,
        opacity: runnerActive ? 0.14 : 1,
        dashed: !highlighted.isRoad,
        isHighlight: true,
        isHalo: false,
      },
      geometry: { type: 'LineString', coordinates: coords },
    });
  }

  if (liveRunner && liveRunner.positions.length >= 2) {
    const coords = liveRunner.positions.map(latLngTupleToLngLat);
    features.push({
      type: 'Feature',
      properties: {
        color: '#ffffff',
        width: 9,
        opacity: 0.92,
        dashed: false,
        isHighlight: true,
        isHalo: true,
      },
      geometry: { type: 'LineString', coordinates: coords },
    });
    features.push({
      type: 'Feature',
      properties: {
        color: '#0D9488',
        width: 5.5,
        opacity: 1,
        dashed: !liveRunner.isRoad,
        isHighlight: true,
        isHalo: false,
      },
      geometry: { type: 'LineString', coordinates: coords },
    });
  }

  return { type: 'FeatureCollection', features };
}

/** Ensures the empty GeoJSON FeatureCollection constant has zero mutations. */
export const EMPTY_POLYGON_COLLECTION: PolygonFeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};

export const EMPTY_LINE_COLLECTION: LineStringFeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};

/**
 * Adds the standard idempotent GeoJSON sources and WebGL layers for routes,
 * visual clustering guides, and the live GPS accuracy ring.
 */
export function ensureAppMapLayers(map: maplibregl.Map): void {
  if (!map.getSource('guides-source')) {
    map.addSource('guides-source', {
      type: 'geojson',
      data: EMPTY_POLYGON_COLLECTION,
    });
  }
  if (!map.getSource('gps-accuracy-source')) {
    map.addSource('gps-accuracy-source', {
      type: 'geojson',
      data: EMPTY_POLYGON_COLLECTION,
    });
  }
  if (!map.getSource('routes-source')) {
    map.addSource('routes-source', {
      type: 'geojson',
      data: EMPTY_LINE_COLLECTION,
    });
  }

  if (!map.getLayer('guides-fill')) {
    map.addLayer({
      id: 'guides-fill',
      type: 'fill',
      source: 'guides-source',
      paint: {
        'fill-color': ['get', 'color'],
        'fill-opacity': ['get', 'fillOpacity'],
      },
    });
  }
  if (!map.getLayer('guides-line-solid')) {
    map.addLayer({
      id: 'guides-line-solid',
      type: 'line',
      source: 'guides-source',
      filter: ['==', ['get', 'dashed'], false],
      paint: {
        'line-color': ['get', 'color'],
        'line-opacity': ['get', 'strokeOpacity'],
        'line-width': ['get', 'strokeWidth'],
      },
    });
  }
  if (!map.getLayer('guides-line-dashed')) {
    map.addLayer({
      id: 'guides-line-dashed',
      type: 'line',
      source: 'guides-source',
      filter: ['==', ['get', 'dashed'], true],
      paint: {
        'line-color': ['get', 'color'],
        'line-opacity': ['get', 'strokeOpacity'],
        'line-width': ['get', 'strokeWidth'],
        'line-dasharray': [4, 4],
      },
    });
  }
  if (!map.getLayer('gps-accuracy-fill')) {
    map.addLayer({
      id: 'gps-accuracy-fill',
      type: 'fill',
      source: 'gps-accuracy-source',
      paint: {
        'fill-color': '#3B82F6',
        'fill-opacity': 0.14,
      },
    });
  }
  if (!map.getLayer('gps-accuracy-stroke')) {
    map.addLayer({
      id: 'gps-accuracy-stroke',
      type: 'line',
      source: 'gps-accuracy-source',
      paint: {
        'line-color': '#2563EB',
        'line-width': 1,
        'line-opacity': 0.85,
      },
    });
  }
  if (!map.getLayer('routes-bg-solid')) {
    map.addLayer({
      id: 'routes-bg-solid',
      type: 'line',
      source: 'routes-source',
      filter: ['all', ['==', ['get', 'isHighlight'], false], ['==', ['get', 'dashed'], false]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['get', 'width'],
        'line-opacity': ['get', 'opacity'],
      },
    });
  }
  if (!map.getLayer('routes-bg-dashed')) {
    map.addLayer({
      id: 'routes-bg-dashed',
      type: 'line',
      source: 'routes-source',
      filter: ['all', ['==', ['get', 'isHighlight'], false], ['==', ['get', 'dashed'], true]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['get', 'width'],
        'line-opacity': ['get', 'opacity'],
        'line-dasharray': [2.2, 2],
      },
    });
  }
  if (!map.getLayer('routes-hl-halo-solid')) {
    map.addLayer({
      id: 'routes-hl-halo-solid',
      type: 'line',
      source: 'routes-source',
      filter: [
        'all',
        ['==', ['get', 'isHighlight'], true],
        ['==', ['get', 'isHalo'], true],
        ['==', ['get', 'dashed'], false],
      ],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['get', 'width'],
        'line-opacity': ['get', 'opacity'],
      },
    });
  }
  if (!map.getLayer('routes-hl-halo-dashed')) {
    map.addLayer({
      id: 'routes-hl-halo-dashed',
      type: 'line',
      source: 'routes-source',
      filter: [
        'all',
        ['==', ['get', 'isHighlight'], true],
        ['==', ['get', 'isHalo'], true],
        ['==', ['get', 'dashed'], true],
      ],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['get', 'width'],
        'line-opacity': ['get', 'opacity'],
        'line-dasharray': [2.2, 2],
      },
    });
  }
  if (!map.getLayer('routes-hl-solid')) {
    map.addLayer({
      id: 'routes-hl-solid',
      type: 'line',
      source: 'routes-source',
      filter: [
        'all',
        ['==', ['get', 'isHighlight'], true],
        ['==', ['get', 'isHalo'], false],
        ['==', ['get', 'dashed'], false],
      ],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['get', 'width'],
        'line-opacity': ['get', 'opacity'],
      },
    });
  }
  if (!map.getLayer('routes-hl-dashed')) {
    map.addLayer({
      id: 'routes-hl-dashed',
      type: 'line',
      source: 'routes-source',
      filter: [
        'all',
        ['==', ['get', 'isHighlight'], true],
        ['==', ['get', 'isHalo'], false],
        ['==', ['get', 'dashed'], true],
      ],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['get', 'width'],
        'line-opacity': ['get', 'opacity'],
        'line-dasharray': [2.2, 2],
      },
    });
  }
}

export { maplibregl };

const STYLE_LOAD_TIMEOUT_MS = 8_000;

function hasLoadedStyleLayers(map: maplibregl.Map): boolean {
  try {
    return (map.getStyle()?.layers?.length ?? 0) > 0;
  } catch {
    return false;
  }
}

/**
 * Ensures app GeoJSON layers are installed on every `style.load` and falls back
 * to OSM raster tiles ONLY when the vector style JSON itself fails to load or
 * times out (ignoring non-fatal sprite/glyph/tile warnings).
 */
export function attachVectorFallback(
  map: maplibregl.Map,
  onStyleReady: () => void,
): () => void {
  let styleLoaded = false;
  let fallbackApplied = false;
  let watchdog: number | null = null;

  const clearWatchdog = (): void => {
    if (watchdog !== null) {
      window.clearTimeout(watchdog);
      watchdog = null;
    }
  };

  const applyFallback = (): void => {
    if (styleLoaded || fallbackApplied || hasLoadedStyleLayers(map)) {
      return;
    }
    fallbackApplied = true;
    clearWatchdog();
    map.setStyle(RASTER_FALLBACK_STYLE);
  };

  const onStyleLoad = (): void => {
    styleLoaded = true;
    clearWatchdog();
    ensureAppMapLayers(map);
    onStyleReady();
  };

  const onError = (event: maplibregl.ErrorEvent & { sourceId?: string }): void => {
    if (!styleLoaded && !fallbackApplied && !event.sourceId && !hasLoadedStyleLayers(map)) {
      applyFallback();
    }
  };

  watchdog = window.setTimeout(applyFallback, STYLE_LOAD_TIMEOUT_MS);
  map.on('style.load', onStyleLoad);
  map.on('error', onError);

  return () => {
    clearWatchdog();
    map.off('style.load', onStyleLoad);
    map.off('error', onError);
  };
}

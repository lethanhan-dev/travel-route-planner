import * as maplibregl from 'maplibre-gl';
import type { LngLatBoundsLike, PaddingOptions, StyleSpecification } from 'maplibre-gl';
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

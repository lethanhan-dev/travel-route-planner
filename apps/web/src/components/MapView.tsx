import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Circle,
  MapContainer,
  Marker,
  Polygon,
  Polyline,
  Popup,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import {
  Building2,
  Calendar,
  Check,
  ChevronDown,
  Compass,
  Expand,
  ExternalLink,
  Eye,
  EyeOff,
  Filter,
  Home,
  Loader2,
  LocateFixed,
  Maximize2,
  Minimize2,
  Minus,
  Navigation,
  Pencil,
  Plus,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  L,
  getMapBearing,
  resetMapNorth,
  setMapBearing,
  signedBearingOffsetDeg,
} from '../lib/leafletRotate';
import {
  ClusteringAlgorithm,
  CORE_CLUSTER_KEY,
  MessageCode,
  OUTLIER_CLUSTER_KEY,
  POI_MIN_ZOOM,
  SpotCategory,
  UNSCHEDULED_DAY_KEY,
  bearingDeg,
  circularMeanBearingDeg,
  destinationPoint,
  haversineKm,
  roundTo,
  type GeoPoint,
  type MapPoi,
  type RoutePlan,
  type Spot,
} from '@travel-planner/shared';
import type { TripPlanner } from '../hooks/useTripPlanner';
import type { GpsTrackingMode } from '../hooks/useLiveGpsTracking';
import type { TripRunnerController } from '../hooks/useTripRunner';
import { i18n, translateMessage } from '../i18n';
import { describeApiError } from '../lib/api';
import { OUTLIER_COLOR, baseTone, styleForClusterKey, withAlpha } from '../lib/clusterColors';
import { categoryLabel, findCategoryFilter } from '../lib/categories';
import { formatDistanceFromBase, formatDuration, formatKm } from '../lib/format';
import { GeolocationError, requestCurrentLocation, type UserLocation } from '../lib/geolocation';
import { clusterFocusPoints, computeClusterFocusPadding } from '../lib/mapFocus';
import { clampPoiBbox, filterExistingPois, findNearestCluster, loadPoisWithFallback, type PoiBounds } from '../lib/poi';
import { buildClusterLegSegments, resolveSpotRouteFocus } from '../lib/routeSegments';
import { formatDayChipLabel } from './DayFilterBar';
import { OpeningHoursBadge } from './OpeningHoursBadge';
import { TripRunnerBar } from './TripRunnerBar';

const OSM_TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

const DEFAULT_CENTER: L.LatLngTuple = [11.9404, 108.4419];
const DEFAULT_ZOOM = 13;

const BASE_PIN_SIZE = 32;

const STRAIGHT_DASH = '9 8';

/** Corner radius overlay stays visible for this long after a settings change. */
const CORRIDOR_OVERLAY_MS = 2800;
const SECTOR_ARC_STEPS = 16;

function googleMapsSpotUrl(spot: Spot): string {
  return `https://www.google.com/maps/search/?api=1&query=${spot.lat},${spot.lng}`;
}

/* --------------------------------------------------------------- poi layer */

const POI_ACCENT: Record<string, string> = {
  landmark: '#0D9488',
  food: '#EA580C',
  cafe: '#92400E',
  nature: '#16A34A',
  lodging: '#2563EB',
  shopping: '#DB2777',
  other: '#64748B',
};

const POI_SVG: Record<string, string> = {
  landmark:
    '<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/>' +
    '<path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/>' +
    '<path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/>' +
    '<path d="M10 6h4"/><path d="M10 10h4"/><path d="M10 14h4"/><path d="M10 18h4"/>',
  food:
    '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/>' +
    '<path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
  cafe:
    '<path d="M10 2v2"/><path d="M14 2v2"/>' +
    '<path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/>' +
    '<path d="M6 2v2"/>',
  nature:
    '<path d="m17 14 3 3.3a1 1 0 0 1-.7 1.7H4.7a1 1 0 0 1-.7-1.7L7 14h-.3a1 1 0 0 1-.7-1.7L9 9h-.2A1 1 0 0 1 8 7.3L12 3l4 4.3a1 1 0 0 1-.8 1.7H15l3 3.3a1 1 0 0 1-.7 1.7H17Z"/>' +
    '<path d="M12 22v-3"/>',
  lodging:
    '<path d="M2 4v16"/><path d="M2 8h18a2 2 0 0 1 2 2v10"/>' +
    '<path d="M2 17h20"/><path d="M6 8v9"/>',
  shopping:
    '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/>' +
    '<path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
  other:
    '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/>' +
    '<circle cx="12" cy="10" r="3"/>',
};

const POI_FILTER_CATEGORIES: readonly SpotCategory[] = [
  SpotCategory.FOOD,
  SpotCategory.CAFE,
  SpotCategory.LODGING,
  SpotCategory.LANDMARK,
  SpotCategory.NATURE,
  SpotCategory.SHOPPING,
];

function poiAccent(category: string): string {
  return POI_ACCENT[category] ?? POI_ACCENT.other ?? '#64748B';
}

function buildPoiIcon(category: string, color: string): L.DivIcon {
  const svg = POI_SVG[category] ?? POI_SVG.other ?? '';
  return L.divIcon({
    className: 'map-pin',
    html:
      `<div class="map-pin__poi" style="background:${color}">` +
      '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" ' +
      'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      `${svg}</svg>` +
      '</div>',
    iconSize: [24, 24],
    iconAnchor: [12, 12],
    popupAnchor: [0, -12],
  });
}

/* ------------------------------------------------------------------ icons */

/** Compact 32×32 base pin; the label is shown through a Leaflet tooltip. */
function buildBaseIcon(): L.DivIcon {
  const color = baseTone().color;
  return L.divIcon({
    className: 'map-pin',
    html:
      `<div class="map-pin__base" style="background:${color}">` +
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" ' +
      'stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-6h6v6"/></svg>' +
      '</div>',
    iconSize: [BASE_PIN_SIZE, BASE_PIN_SIZE],
    iconAnchor: [BASE_PIN_SIZE / 2, BASE_PIN_SIZE / 2],
    popupAnchor: [0, -(BASE_PIN_SIZE / 2)],
  });
}

function buildSpotIcon(order: number, color: string, visited: boolean, selected: boolean): L.DivIcon {
  return L.divIcon({
    className: 'map-pin',
    html:
      `<div class="map-pin__spot${visited ? ' map-pin__spot--visited' : ''}${selected ? ' map-pin__spot--selected' : ''}" ` +
      `style="background:${color}">${order}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  });
}

/**
 * Shared icon cache so switching day filters reuses identical marker icons
 * instead of recreating Leaflet markers on every render.
 */
const spotIconCache = new Map<string, L.DivIcon>();
function getCachedSpotIcon(order: number, color: string, visited: boolean, selected: boolean): L.DivIcon {
  const key = `${order}|${color}|${visited ? '1' : '0'}|${selected ? '1' : '0'}`;
  const existing = spotIconCache.get(key);
  if (existing) {
    return existing;
  }
  const created = buildSpotIcon(order, color, visited, selected);
  spotIconCache.set(key, created);
  return created;
}

/** Pulsing sky-blue dot marking the user's current GPS position. */
function buildGpsIcon(): L.DivIcon {
  return L.divIcon({
    className: 'map-pin',
    html: '<div class="map-pin__gps"></div>',
    iconSize: [16, 16],
    iconAnchor: [8, 8],
    popupAnchor: [0, -8],
  });
}

/** Teal draft pin used while picking a location on the map. */
function buildDraftPickIcon(): L.DivIcon {
  return L.divIcon({
    className: 'map-pin',
    html: '<div class="map-pin__draft"></div>',
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    popupAnchor: [0, -15],
  });
}

/* ------------------------------------------------------------ map plumbing */

/**
 * A Leaflet map inside a `display: none` container reports a `0 × 0` size;
 * fitting/flying on it computes zoom 0 or `NaN` coordinates and crashes.
 */
function isMapReady(map: L.Map): boolean {
  const size = map.getSize();
  return Number.isFinite(size.x) && Number.isFinite(size.y) && size.x > 0 && size.y > 0;
}

function fitBoundsWithPadding(
  map: L.Map,
  bounds: L.LatLngBounds,
  mobileBottomInset: boolean,
  mobileSheetOpen: boolean,
  hasDayBar: boolean,
  options: { animate: boolean; duration?: number; maxZoom?: number },
): void {
  const size = map.getSize();
  const padding = computeClusterFocusPadding(
    size.y,
    mobileBottomInset,
    mobileSheetOpen,
    hasDayBar,
  );
  const innerW = size.x - padding.paddingTopLeft[0] - padding.paddingBottomRight[0];
  const innerH = size.y - padding.paddingTopLeft[1] - padding.paddingBottomRight[1];
  if (innerW <= 16 || innerH <= 16) {
    map.setView(bounds.getCenter(), 14, { animate: false });
    return;
  }
  if (options.animate) {
    map.flyToBounds(bounds, {
      paddingTopLeft: padding.paddingTopLeft,
      paddingBottomRight: padding.paddingBottomRight,
      maxZoom: options.maxZoom,
      duration: options.duration ?? 0.45,
    });
    return;
  }
  map.fitBounds(bounds, {
    paddingTopLeft: padding.paddingTopLeft,
    paddingBottomRight: padding.paddingBottomRight,
    maxZoom: options.maxZoom,
    animate: false,
  });
}

/**
 * Safely focuses a cluster bounds. Returns `false` when the map is hidden so
 * the caller can defer the action until a `resize` event reports a real size.
 */
function flyToClusterBounds(
  map: L.Map,
  bounds: L.LatLngBounds,
  mobileBottomInset: boolean,
  mobileSheetOpen: boolean,
  hasDayBar: boolean,
): boolean {
  if (!isMapReady(map)) {
    return false;
  }
  if (!bounds.isValid()) {
    return true;
  }
  map.stop();
  map.closePopup();
  if (bounds.getNorthEast().equals(bounds.getSouthWest())) {
    map.flyTo(bounds.getCenter(), Math.max(map.getZoom(), 15), { duration: 0.45 });
    return true;
  }
  const size = map.getSize();
  const padding = computeClusterFocusPadding(
    size.y,
    mobileBottomInset,
    mobileSheetOpen,
    hasDayBar,
  );
  const innerW = size.x - padding.paddingTopLeft[0] - padding.paddingBottomRight[0];
  const innerH = size.y - padding.paddingTopLeft[1] - padding.paddingBottomRight[1];
  if (innerW <= 16 || innerH <= 16) {
    map.setView(bounds.getCenter(), 14, { animate: false });
    return true;
  }
  map.flyToBounds(bounds, {
    paddingTopLeft: padding.paddingTopLeft,
    paddingBottomRight: padding.paddingBottomRight,
    maxZoom: 15,
    duration: 0.45,
  });
  return true;
}

/**
 * Flies to a spot and opens its marker popup once movement settles.
 * Returns a cleanup callback for listeners/timers created by the call.
 */
function flyToSpotTarget(
  map: L.Map,
  lat: number,
  lng: number,
  zoom: number,
  spotId: string | null,
  getMarker: (spotId: string) => L.Marker | null,
): () => void {
  map.stop();
  map.flyTo([lat, lng], Math.max(map.getZoom(), zoom), { duration: 0.45 });
  if (!spotId) {
    return () => {};
  }
  let opened = false;
  const openMarkerPopup = (): void => {
    if (opened) {
      return;
    }
    opened = true;
    getMarker(spotId)?.openPopup();
  };
  map.once('moveend', openMarkerPopup);
  const fallbackTimer = window.setTimeout(openMarkerPopup, 520);
  return () => {
    map.off('moveend', openMarkerPopup);
    window.clearTimeout(fallbackTimer);
  };
}

/** Clicking empty canvas clears the focused/highlighted cluster. */
function MapCanvasClickHandler({
  pickMode,
  onClearFocus,
  onDraftPick,
}: {
  pickMode: 'spot' | 'base' | null;
  onClearFocus?: () => void;
  onDraftPick?: (point: GeoPoint) => void;
}): null {
  useMapEvents({
    click(event) {
      if (pickMode) {
        onDraftPick?.({ lat: roundTo(event.latlng.lat, 6), lng: roundTo(event.latlng.lng, 6) });
        return;
      }
      if (!onClearFocus) {
        return;
      }
      const target = event.originalEvent.target as HTMLElement | null;
      if (target?.closest('.leaflet-marker-icon, .leaflet-popup, .map-pin')) {
        return;
      }
      onClearFocus();
    },
  });
  return null;
}

const FOLLOW_PASSIVE_DEADBAND_PX = 6;
const FOLLOW_PASSIVE_COOLDOWN_MS = 350;
const GPS_SNAP_DISTANCE_KM = 0.5;

function easeInOutSine(t: number): number {
  return 0.5 - 0.5 * Math.cos(Math.PI * t);
}

/** Smooth, continuous glide blend that avoids stop-start jolts between fixes. */
function easeGpsGlide(t: number): number {
  return t * 0.6 + easeInOutSine(t) * 0.4;
}

/**
 * Imperatively animates the live GPS dot and accuracy ring at 60fps via
 * `requestAnimationFrame` so noisy updates glide smoothly instead of jumping.
 */
function SmoothGpsLayer({
  userLocation,
  accuracyRadius,
  icon,
  tooltipLabel,
  zIndexOffset,
}: {
  userLocation: UserLocation | null;
  accuracyRadius: number | null;
  icon: L.DivIcon;
  tooltipLabel: string;
  zIndexOffset: number;
}): null {
  const map = useMap();
  const markerRef = useRef<L.Marker | null>(null);
  const circleRef = useRef<L.Circle | null>(null);
  const frameRef = useRef<number | null>(null);
  const currentRef = useRef<{ lat: number; lng: number; radius: number } | null>(null);
  const lastFixAtRef = useRef<number | null>(null);

  useEffect(() => {
    const cancelFrame = (): void => {
      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
    };

    if (!userLocation) {
      cancelFrame();
      markerRef.current?.remove();
      circleRef.current?.remove();
      markerRef.current = null;
      circleRef.current = null;
      currentRef.current = null;
      lastFixAtRef.current = null;
      return;
    }

    const now = performance.now();
    const dtMs = lastFixAtRef.current !== null ? now - lastFixAtRef.current : 850;
    const durationMs = Math.min(1200, Math.max(420, dtMs * 0.92));
    lastFixAtRef.current = now;

    const targetLat = userLocation.lat;
    const targetLng = userLocation.lng;
    const targetRadius = accuracyRadius ?? 20;

    if (!markerRef.current || !circleRef.current) {
      const circle = L.circle([targetLat, targetLng], {
        radius: targetRadius,
        interactive: false,
        color: '#2563EB',
        weight: 1,
        fillColor: '#3B82F6',
        fillOpacity: 0.14,
      }).addTo(map);
      const marker = L.marker([targetLat, targetLng], {
        icon,
        zIndexOffset,
      }).addTo(map);
      marker.bindTooltip(tooltipLabel, {
        direction: 'top',
        offset: [0, -10],
        opacity: 1,
        className: 'map-tooltip',
      });
      circleRef.current = circle;
      markerRef.current = marker;
      currentRef.current = { lat: targetLat, lng: targetLng, radius: targetRadius };
      return;
    }

    markerRef.current.setZIndexOffset(zIndexOffset);
    markerRef.current.setTooltipContent(tooltipLabel);

    const start = currentRef.current ?? { lat: targetLat, lng: targetLng, radius: targetRadius };
    const distKm = haversineKm(
      { lat: start.lat, lng: start.lng },
      { lat: targetLat, lng: targetLng },
    );
    if (distKm > GPS_SNAP_DISTANCE_KM) {
      cancelFrame();
      markerRef.current.setLatLng([targetLat, targetLng]);
      circleRef.current.setLatLng([targetLat, targetLng]);
      circleRef.current.setRadius(targetRadius);
      currentRef.current = { lat: targetLat, lng: targetLng, radius: targetRadius };
      return;
    }

    cancelFrame();
    const startTime = now;
    const step = (frameNow: number): void => {
      const progress = Math.min(1, Math.max(0, (frameNow - startTime) / durationMs));
      const eased = easeGpsGlide(progress);
      const lat = start.lat + (targetLat - start.lat) * eased;
      const lng = start.lng + (targetLng - start.lng) * eased;
      const radius = start.radius + (targetRadius - start.radius) * eased;
      markerRef.current?.setLatLng([lat, lng]);
      circleRef.current?.setLatLng([lat, lng]);
      circleRef.current?.setRadius(radius);
      currentRef.current = { lat, lng, radius };
      if (progress < 1) {
        frameRef.current = window.requestAnimationFrame(step);
      } else {
        frameRef.current = null;
      }
    };
    frameRef.current = window.requestAnimationFrame(step);
  }, [map, userLocation, accuracyRadius, icon, tooltipLabel, zIndexOffset]);

  useEffect(() => {
    return () => {
      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
      markerRef.current?.remove();
      circleRef.current?.remove();
      markerRef.current = null;
      circleRef.current = null;
      currentRef.current = null;
      lastFixAtRef.current = null;
    };
  }, []);

  return null;
}

/** Reports live map bearing changes from `leaflet-rotate`. */
function MapRotationController({ onBearingChange }: { onBearingChange: (bearing: number) => void }): null {
  const map = useMap();
  const onBearingChangeRef = useRef(onBearingChange);
  onBearingChangeRef.current = onBearingChange;

  useEffect(() => {
    const sync = (): void => {
      onBearingChangeRef.current(getMapBearing(map));
    };
    sync();
    map.on('rotate', sync);
    return () => {
      map.off('rotate', sync);
    };
  }, [map]);

  return null;
}

/**
 * Keeps the map centered on the live GPS dot while in Follow mode.
 * Uses `dragstart` (not `movestart`) so programmatic pan/fly never cancels follow,
 * and applies passive deadband + cooldown so minor GPS drift never stutters pans.
 */
function MapFollowController({
  gpsMode,
  userLocation,
  recenterSeq,
  mobileBottomInset,
  runnerVisible,
  onReleaseFollow,
}: {
  gpsMode: GpsTrackingMode;
  userLocation: UserLocation | null;
  recenterSeq: number;
  mobileBottomInset: boolean;
  runnerVisible: boolean;
  onReleaseFollow?: () => void;
}): null {
  const map = useMap();
  const onReleaseFollowRef = useRef(onReleaseFollow);
  onReleaseFollowRef.current = onReleaseFollow;
  useMapEvents({
    dragstart() {
      onReleaseFollowRef.current?.();
    },
  });
  const lastSeqRef = useRef(-1);
  const hasAutoCenteredRef = useRef(false);
  const lastLatLngRef = useRef<L.LatLng | null>(null);
  const lastPassivePanAtRef = useRef(0);
  const insetRef = useRef({ mobileBottomInset, runnerVisible });
  insetRef.current = { mobileBottomInset, runnerVisible };

  useEffect(() => {
    if (gpsMode !== 'following') {
      if (gpsMode === 'idle') {
        hasAutoCenteredRef.current = false;
        lastSeqRef.current = -1;
        lastLatLngRef.current = null;
        lastPassivePanAtRef.current = 0;
      }
      return;
    }
    if (!userLocation || !isMapReady(map)) {
      return;
    }
    const inset = insetRef.current;
    const isMobileInset =
      (inset.mobileBottomInset || inset.runnerVisible) && map.getSize().x < 768;
    const yOffset = isMobileInset ? 80 : 0;
    const bearingRad = (-getMapBearing(map) * Math.PI) / 180;
    const offsetX = -yOffset * Math.sin(bearingRad);
    const offsetY = yOffset * Math.cos(bearingRad);
    const zoom = Math.max(map.getZoom(), 15);
    const latLng = L.latLng(userLocation.lat, userLocation.lng);
    const centerPoint = map.project(latLng, zoom).add(L.point(offsetX, offsetY));
    const targetCenter = map.unproject(centerPoint, zoom);

    const currentZoom = map.getZoom();
    const distPx = map
      .project(map.getCenter(), zoom)
      .distanceTo(map.project(targetCenter, zoom));
    const explicitRecenter =
      recenterSeq !== lastSeqRef.current || !hasAutoCenteredRef.current;
    if (explicitRecenter) {
      if (distPx >= 4 || Math.abs(currentZoom - zoom) >= 0.01) {
        map.stop();
        if (Math.abs(currentZoom - zoom) < 0.01) {
          map.panTo(targetCenter, { animate: true, duration: 0.35 });
        } else {
          map.flyTo(targetCenter, zoom, { duration: 0.45 });
        }
      }
      lastSeqRef.current = recenterSeq;
      hasAutoCenteredRef.current = true;
      lastLatLngRef.current = latLng;
      lastPassivePanAtRef.current = performance.now();
      return;
    }
    const now = performance.now();
    if (
      distPx >= FOLLOW_PASSIVE_DEADBAND_PX &&
      now - lastPassivePanAtRef.current >= FOLLOW_PASSIVE_COOLDOWN_MS &&
      (lastLatLngRef.current === null || !lastLatLngRef.current.equals(latLng))
    ) {
      map.panTo(targetCenter, { animate: true, duration: 0.8, easeLinearity: 0.5 });
      lastLatLngRef.current = latLng;
      lastPassivePanAtRef.current = now;
    }
  }, [gpsMode, userLocation, recenterSeq, map]);

  return null;
}

/** Exposes the Leaflet map instance to the floating controls outside `MapContainer`. */
function MapHandle({ onReady }: { onReady: (map: L.Map) => void }): null {
  const map = useMap();
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  useEffect(() => {
    onReadyRef.current(map);
  }, [map]);

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);

  return null;
}

interface PoiViewport {
  zoom: number;
  bounds: PoiBounds;
}

/** Reports the current viewport on mount and on every pan/zoom while mounted. */
function MapPoiWatcher({
  onViewport,
}: {
  onViewport: (viewport: PoiViewport) => void;
}): null {
  const map = useMap();
  const onViewportRef = useRef(onViewport);
  onViewportRef.current = onViewport;

  useEffect(() => {
    let popupOpen = false;
    const report = (): void => {
      if (popupOpen) {
        return;
      }
      const bounds = map.getBounds();
      onViewportRef.current({
        zoom: map.getZoom(),
        bounds: {
          south: bounds.getSouth(),
          west: bounds.getWest(),
          north: bounds.getNorth(),
          east: bounds.getEast(),
        },
      });
    };
    const onPopupOpen = (): void => {
      popupOpen = true;
    };
    const onPopupClose = (): void => {
      popupOpen = false;
    };
    report();
    map.on('moveend', report);
    map.on('zoomend', report);
    map.on('popupopen', onPopupOpen);
    map.on('popupclose', onPopupClose);
    return () => {
      map.off('moveend', report);
      map.off('zoomend', report);
      map.off('popupopen', onPopupOpen);
      map.off('popupclose', onPopupClose);
    };
  }, [map]);

  return null;
}

function MapViewport({
  fitKey,
  tripId,
  pauseAutoFit,
  points,
  focusSpotLat,
  focusSpotLng,
  focusSpotSeq,
  focusSpotZoom,
  focusedSpotId,
  focusClusterKey,
  focusClusterSeq,
  focusClusterPoints,
  mobileBottomInset,
  mobileSheetOpen,
  mobileHasDayBar,
  getMarker,
}: {
  fitKey: string;
  tripId: string | null;
  pauseAutoFit: boolean;
  points: L.LatLngTuple[];
  focusSpotLat: number | null;
  focusSpotLng: number | null;
  focusSpotSeq: number;
  focusSpotZoom: number;
  focusedSpotId: string | null;
  focusClusterKey: string | null;
  focusClusterSeq: number;
  focusClusterPoints: L.LatLngTuple[];
  mobileBottomInset: boolean;
  mobileSheetOpen: boolean;
  mobileHasDayBar: boolean;
  getMarker: (spotId: string) => L.Marker | null;
}): null {
  const map = useMap();
  const pointsRef = useRef(points);
  pointsRef.current = points;
  const getMarkerRef = useRef(getMarker);
  getMarkerRef.current = getMarker;
  const focusClusterPointsRef = useRef(focusClusterPoints);
  focusClusterPointsRef.current = focusClusterPoints;
  const mobileBottomInsetRef = useRef(mobileBottomInset);
  mobileBottomInsetRef.current = mobileBottomInset;
  const mobileSheetOpenRef = useRef(mobileSheetOpen);
  mobileSheetOpenRef.current = mobileSheetOpen;
  const mobileHasDayBarRef = useRef(mobileHasDayBar);
  mobileHasDayBarRef.current = mobileHasDayBar;
  const skipInitialFitRef = useRef(
    (focusSpotLat !== null && focusSpotLng !== null) || focusClusterKey !== null,
  );
  const lastTripIdRef = useRef<string | null>(tripId);
  const pauseAutoFitRef = useRef(pauseAutoFit);
  pauseAutoFitRef.current = pauseAutoFit;

  const pendingFitRef = useRef(false);
  const pendingFocusSpotRef = useRef(false);
  const pendingFocusClusterRef = useRef(false);
  const focusSpotTargetRef = useRef({
    lat: focusSpotLat,
    lng: focusSpotLng,
    zoom: focusSpotZoom,
    focusedSpotId,
  });
  focusSpotTargetRef.current = {
    lat: focusSpotLat,
    lng: focusSpotLng,
    zoom: focusSpotZoom,
    focusedSpotId,
  };

  useEffect(() => {
    const sameTrip = lastTripIdRef.current === tripId;
    lastTripIdRef.current = tripId;
    if (skipInitialFitRef.current) {
      skipInitialFitRef.current = false;
      return;
    }
    if (pauseAutoFitRef.current && sameTrip) {
      return;
    }
    map.invalidateSize({ animate: false });
    if (!isMapReady(map)) {
      pendingFitRef.current = true;
      return;
    }
    pendingFitRef.current = false;
    const current = pointsRef.current;
    const first = current[0];
    if (!first) {
      map.setView(DEFAULT_CENTER, DEFAULT_ZOOM, { animate: false });
      return;
    }
    if (current.length === 1) {
      map.setView(first, 14, { animate: false });
      return;
    }
    fitBoundsWithPadding(
      map,
      L.latLngBounds(current).pad(0.08),
      mobileBottomInsetRef.current,
      mobileSheetOpenRef.current,
      mobileHasDayBarRef.current,
      { animate: false },
    );
  }, [fitKey, map, tripId]);

  useEffect(() => {
    if (focusSpotLat === null || focusSpotLng === null) {
      return;
    }
    if (!Number.isFinite(focusSpotLat) || !Number.isFinite(focusSpotLng)) {
      return;
    }
    map.invalidateSize({ animate: false });
    if (!isMapReady(map)) {
      pendingFocusSpotRef.current = true;
      return;
    }
    pendingFocusSpotRef.current = false;
    return flyToSpotTarget(
      map,
      focusSpotLat,
      focusSpotLng,
      focusSpotZoom,
      focusedSpotId,
      getMarkerRef.current,
    );
    // `focusSpotSeq` lets a repeated request for the same target re-run the fly.
  }, [focusSpotLat, focusSpotLng, focusSpotSeq, focusSpotZoom, focusedSpotId, map]);

  useEffect(() => {
    if (!focusClusterKey) {
      return;
    }
    const clusterPts = focusClusterPointsRef.current;
    if (clusterPts.length === 0) {
      return;
    }
    const bounds = L.latLngBounds(clusterPts);
    if (!bounds.isValid()) {
      return;
    }
    map.invalidateSize({ animate: false });
    if (!isMapReady(map)) {
      pendingFocusClusterRef.current = true;
      return;
    }
    pendingFocusClusterRef.current = false;
    flyToClusterBounds(
      map,
      bounds,
      mobileBottomInsetRef.current,
      mobileSheetOpenRef.current,
      mobileHasDayBarRef.current,
    );
    // `focusClusterSeq` lets a repeated request for the same cluster re-run the fly.
  }, [focusClusterKey, focusClusterSeq, map]);

  useEffect(() => {
    const handleResize = (): void => {
      if (!isMapReady(map)) {
        return;
      }
      if (pendingFocusSpotRef.current) {
        pendingFocusSpotRef.current = false;
        pendingFitRef.current = false;
        pendingFocusClusterRef.current = false;
        const target = focusSpotTargetRef.current;
        if (
          target.lat !== null &&
          target.lng !== null &&
          Number.isFinite(target.lat) &&
          Number.isFinite(target.lng)
        ) {
          flyToSpotTarget(
            map,
            target.lat,
            target.lng,
            target.zoom,
            target.focusedSpotId,
            getMarkerRef.current,
          );
        }
        return;
      }
      if (pendingFocusClusterRef.current) {
        pendingFocusClusterRef.current = false;
        pendingFitRef.current = false;
        const clusterPts = focusClusterPointsRef.current;
        if (clusterPts.length > 0) {
          const bounds = L.latLngBounds(clusterPts);
          if (bounds.isValid()) {
            flyToClusterBounds(
              map,
              bounds,
              mobileBottomInsetRef.current,
              mobileSheetOpenRef.current,
              mobileHasDayBarRef.current,
            );
          }
        }
        return;
      }
      if (pendingFitRef.current) {
        pendingFitRef.current = false;
        const current = pointsRef.current;
        const first = current[0];
        if (!first) {
          map.setView(DEFAULT_CENTER, DEFAULT_ZOOM, { animate: false });
          return;
        }
        if (current.length === 1) {
          map.setView(first, 14, { animate: false });
          return;
        }
        fitBoundsWithPadding(
          map,
          L.latLngBounds(current).pad(0.08),
          mobileBottomInsetRef.current,
          mobileSheetOpenRef.current,
          mobileHasDayBarRef.current,
          { animate: false },
        );
      }
    };
    map.on('resize', handleResize);
    return () => {
      map.off('resize', handleResize);
    };
  }, [map]);

  return null;
}

/* ------------------------------------------------------------------- view */

export interface MapFocusSpot {
  spotId: string;
  /** Bumped on every request so repeated clicks re-focus the same spot. */
  seq: number;
}

export interface MapFocusCluster {
  clusterKey: string;
  /** Bumped on every request so repeated selections re-fly the same cluster. */
  seq: number;
}

export interface MapViewProps {
  planner: TripPlanner;
  onEditSpot: (spot: Spot) => void;
  onSelectCluster?: (clusterKey: string | null) => void;
  /** Clears the highlighted/dimmed cluster when the canvas or "fit all" is used. */
  onClearFocusCluster?: () => void;
  focusCluster?: MapFocusCluster | null;
  highlightedClusterKey?: string | null;
  /** Spot the sidebar asked to reveal on the map. */
  focusSpot?: MapFocusSpot | null;
  /** Hides the bottom-left zoom/fit controls (e.g. while the mobile sheet is open). */
  hideBottomControls?: boolean;
  /** Gives popups extra bottom clearance on mobile so the bottom sheet doesn't clip them. */
  mobileBottomInset?: boolean;
  /** Whether the mobile map bottom sheet is currently open (for cluster focus padding). */
  mobileSheetOpen?: boolean;
  /** Shows the compact clustering toggle pill in the top-right controls (mobile map). */
  showMobileClusterToggle?: boolean;
  /** Whether the mobile clustering drawer is currently open. */
  mobileClusterOpen?: boolean;
  /** Toggles the mobile clustering drawer from the map pill. */
  onToggleMobileCluster?: () => void;
  /** Shows the enter-fullscreen button on the mobile map (top-left). */
  showMobileFullscreenToggle?: boolean;
  /** When true, only the exit-fullscreen pill is rendered above the map. */
  mobileFullscreen?: boolean;
  /** Toggles the mobile map fullscreen mode. */
  onToggleMobileFullscreen?: () => void;
  /** Enables the interactive pin-on-map picker ('spot' or 'base'). */
  pickMode?: 'spot' | 'base' | null;
  /** Confirms the draft pin in picker mode. */
  onConfirmPick?: (point: GeoPoint) => void;
  /** Cancels the picker mode (e.g. via the Escape key). */
  onCancelPick?: () => void;
  /** Optional externally-controlled user location (lifted to `App` for sample suggestions). */
  userLocation?: UserLocation | null;
  /** Reports a newly-resolved position so the shell can reuse it (sample suggestions). */
  onUserLocationChange?: (location: UserLocation) => void;
  selectedSpotId?: string | null;
  onSelectSpot?: (spotId: string, clusterKey: string) => void;
  onClearSpotIfSelected?: (spotId: string) => void;
  gpsMode?: GpsTrackingMode;
  gpsRecenterSeq?: number;
  onToggleGps?: () => void;
  onReleaseFollow?: () => void;
  tripRunner?: TripRunnerController;
  onStartNavigation?: (spot: Spot, clusterKey: string) => void;
  className?: string;
}

export function MapView({
  planner,
  onEditSpot,
  onSelectCluster,
  onClearFocusCluster,
  focusCluster = null,
  highlightedClusterKey = null,
  focusSpot = null,
  hideBottomControls = false,
  mobileBottomInset = false,
  mobileSheetOpen = false,
  showMobileClusterToggle = false,
  mobileClusterOpen = false,
  onToggleMobileCluster,
  showMobileFullscreenToggle = false,
  mobileFullscreen = false,
  onToggleMobileFullscreen,
  pickMode = null,
  onConfirmPick,
  onCancelPick,
  userLocation: controlledUserLocation = null,
  onUserLocationChange,
  selectedSpotId = null,
  onSelectSpot,
  onClearSpotIfSelected,
  gpsMode,
  gpsRecenterSeq = 0,
  onToggleGps,
  onReleaseFollow,
  tripRunner,
  onStartNavigation,
  className = '',
}: MapViewProps): React.JSX.Element {
  const { t } = useTranslation();
  const {
    base,
    activeTrip,
    clusters,
    allClusters,
    settings,
    orderedSpots,
    routeOfCluster,
    routesLoading,
    dayFilter,
    setDayFilter,
    clusterScheduleOf,
    visibleSpots,
    spotById,
    notify,
    client,
    spots,
    categoryFilter,
    visitedFilter,
    openNowOnly,
    hasActiveSpotFilter,
    resetSpotFilters,
  } = planner;
  const [showBase, setShowBase] = useState(true);
  const markerRefs = useRef(new Map<string, L.Marker | null>());
  const mapRef = useRef<L.Map | null>(null);
  const [mapInstance, setMapInstance] = useState<L.Map | null>(null);
  const [mapBearing, setMapBearingState] = useState(0);
  const isMapRotated = Math.abs(signedBearingOffsetDeg(mapBearing)) > 0.5;

  /* ------------------------------------------------- gps recenter & go-to-base */
  const [internalUserLocation, setInternalUserLocation] = useState<UserLocation | null>(null);
  const [locatingUser, setLocatingUser] = useState(false);
  const userLocation = controlledUserLocation ?? internalUserLocation;
  const effectiveGpsMode: GpsTrackingMode =
    gpsMode ?? (locatingUser ? 'locating' : 'idle');
  const gpsTooltip =
    effectiveGpsMode === 'following'
      ? t('navigation.gpsFollowingTooltip')
      : effectiveGpsMode === 'watching'
        ? t('navigation.gpsWatchingTooltip')
        : effectiveGpsMode === 'locating'
          ? t('navigation.gpsLocatingTooltip')
          : t('navigation.gpsStartTooltip');
  const gpsButtonTone =
    effectiveGpsMode === 'following'
      ? 'bg-sky-600 text-white shadow-sm hover:bg-sky-700'
      : effectiveGpsMode === 'watching'
        ? 'bg-sky-100 text-sky-700 hover:bg-sky-200'
        : effectiveGpsMode === 'locating'
          ? 'bg-sky-50 text-sky-600'
          : userLocation !== null
            ? 'bg-sky-50 text-sky-600 hover:bg-sky-100'
            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900';

  /* ------------------------------------------------------- pin-on-map picker */
  const [draftPick, setDraftPick] = useState<GeoPoint | null>(null);

  useEffect(() => {
    setDraftPick(null);
  }, [pickMode]);

  const locateMe = useCallback(() => {
    setLocatingUser(true);
    requestCurrentLocation()
      .then((location) => {
        setInternalUserLocation(location);
        onUserLocationChange?.(location);
        const map = mapRef.current;
        if (map) {
          map.flyTo([location.lat, location.lng], Math.max(map.getZoom(), 15), {
            duration: 0.45,
          });
        }
      })
      .catch((caught: unknown) => {
        const code =
          caught instanceof GeolocationError
            ? caught.code
            : MessageCode.GEO_LOCATION_UNAVAILABLE;
        notify(translateMessage(code), 'error');
      })
      .finally(() => {
        setLocatingUser(false);
      });
  }, [notify, onUserLocationChange]);

  const goToBase = useCallback(() => {
    if (!base) {
      return;
    }
    onReleaseFollow?.();
    setShowBase(true);
    const map = mapRef.current;
    if (map) {
      map.stop();
      const latLng = L.latLng(base.lat, base.lng);
      const currentZoom = map.getZoom();
      const targetZoom = Math.max(currentZoom, 15);
      const distPx = map
        .project(map.getCenter(), targetZoom)
        .distanceTo(map.project(latLng, targetZoom));
      if (distPx < 4 && Math.abs(currentZoom - targetZoom) < 0.01) {
        return;
      }
      if (Math.abs(currentZoom - targetZoom) < 0.01) {
        map.panTo(latLng, { animate: true, duration: 0.35 });
      } else {
        map.flyTo(latLng, targetZoom, { duration: 0.45 });
      }
    }
  }, [base, onReleaseFollow]);

  const handleDraftPick = useCallback((point: GeoPoint) => {
    setDraftPick(point);
  }, []);

  useEffect(() => {
    if (!pickMode) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onCancelPick?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pickMode, onCancelPick]);

  useEffect(() => {
    if (selectedSpotId === null || pickMode) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) {
        return;
      }
      if (document.querySelector('[role="dialog"]')) {
        return;
      }
      mapRef.current?.closePopup();
      onClearSpotIfSelected?.(selectedSpotId);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedSpotId, pickMode, onClearSpotIfSelected]);

  /* ------------------------------------------------------------ poi explorer */
  const [exploreEnabled, setExploreEnabled] = useState(false);
  const [poiViewport, setPoiViewport] = useState<PoiViewport | null>(null);
  const [availablePois, setAvailablePois] = useState<MapPoi[]>([]);
  const [poiLoading, setPoiLoading] = useState(false);
  const [poiFetched, setPoiFetched] = useState(false);
  const [poiError, setPoiError] = useState<string | null>(null);
  const [poiCategory, setPoiCategory] = useState('all');
  const [addingPoiId, setAddingPoiId] = useState<string | null>(null);
  const [poiFilterOpen, setPoiFilterOpen] = useState(false);
  const poiFilterRef = useRef<HTMLDivElement | null>(null);

  const isCorridor = settings.algorithm === ClusteringAlgorithm.CORRIDOR;
  const hasMobileDayBar = planner.tripDays.days.length > 0;
  const popupBottomInset: [number, number] = mobileBottomInset ? [16, 190] : [16, 24];
  const runnerActiveSpot = tripRunner?.status === 'active' ? tripRunner.activeSpot : null;
  const runnerActive = runnerActiveSpot !== null;
  const runnerVisible = tripRunner !== undefined && tripRunner.status !== 'idle';
  const liveRunnerRoute = useMemo<{
    positions: L.LatLngTuple[];
    isRoad: boolean;
  } | null>(() => {
    if (!runnerActiveSpot || !userLocation) {
      return null;
    }
    const route = tripRunner?.route ?? null;
    if (route && route.source === 'osrm' && route.geometry.length >= 2) {
      return {
        positions: route.geometry.map(([lat, lng]) => [lat, lng] as L.LatLngTuple),
        isRoad: true,
      };
    }
    if (!tripRunner?.routeFailed && route === null) {
      return null;
    }
    return {
      positions: [
        [userLocation.lat, userLocation.lng],
        [runnerActiveSpot.lat, runnerActiveSpot.lng],
      ],
      isRoad: false,
    };
  }, [runnerActiveSpot, userLocation, tripRunner?.route, tripRunner?.routeFailed]);

  /* ------------------------------------------------- transient clustering overlay */
  const [overlayVisible, setOverlayVisible] = useState(false);
  const overlayTimerRef = useRef<number | null>(null);
  const overlayStateRef = useRef({
    tripId: null as string | null,
    algorithm: settings.algorithm,
    epsKm: settings.epsKm,
    coreRadiusKm: settings.coreRadiusKm,
    sectorDeg: settings.sectorDeg,
  });

  useEffect(() => {
    const previous = overlayStateRef.current;
    const tripId = activeTrip?.id ?? null;
    const sameTrip = previous.tripId !== null && previous.tripId === tripId;
    const epsChanged = sameTrip && previous.epsKm !== settings.epsKm;
    const radiusChanged = sameTrip && previous.coreRadiusKm !== settings.coreRadiusKm;
    const sectorChanged = sameTrip && previous.sectorDeg !== settings.sectorDeg;
    const algorithmChanged = previous.algorithm !== settings.algorithm;
    const enteringCorridor =
      algorithmChanged && settings.algorithm === ClusteringAlgorithm.CORRIDOR && sameTrip;
    const enteringDbscan =
      algorithmChanged && settings.algorithm === ClusteringAlgorithm.DBSCAN && sameTrip;

    overlayStateRef.current = {
      tripId,
      algorithm: settings.algorithm,
      epsKm: settings.epsKm,
      coreRadiusKm: settings.coreRadiusKm,
      sectorDeg: settings.sectorDeg,
    };

    const shouldShow =
      (settings.algorithm === ClusteringAlgorithm.CORRIDOR &&
        (radiusChanged || sectorChanged || enteringCorridor)) ||
      (settings.algorithm === ClusteringAlgorithm.DBSCAN && (epsChanged || enteringDbscan));

    if (overlayTimerRef.current !== null) {
      window.clearTimeout(overlayTimerRef.current);
      overlayTimerRef.current = null;
    }

    if (!shouldShow) {
      setOverlayVisible(false);
      return;
    }

    setOverlayVisible(true);
    overlayTimerRef.current = window.setTimeout(() => {
      overlayTimerRef.current = null;
      setOverlayVisible(false);
    }, CORRIDOR_OVERLAY_MS);
  }, [
    activeTrip?.id,
    settings.algorithm,
    settings.coreRadiusKm,
    settings.epsKm,
    settings.sectorDeg,
  ]);

  useEffect(
    () => () => {
      if (overlayTimerRef.current !== null) {
        window.clearTimeout(overlayTimerRef.current);
        overlayTimerRef.current = null;
      }
    },
    [],
  );

  const overlayActive = isCorridor && base !== null && overlayVisible;

  const baseIcon = useMemo(() => buildBaseIcon(), []);
  const gpsIcon = useMemo(() => buildGpsIcon(), []);
  const draftPickIcon = useMemo(() => buildDraftPickIcon(), []);

  const accuracyRadius = useMemo(() => {
    if (!userLocation) {
      return null;
    }
    if (typeof userLocation.accuracy !== 'number' || !Number.isFinite(userLocation.accuracy)) {
      return null;
    }
    return Math.min(Math.max(userLocation.accuracy, 20), 400);
  }, [userLocation]);

  const orderedByCluster = useMemo(() => {
    const map = new Map<string, Spot[]>();
    for (const cluster of allClusters) {
      map.set(cluster.key, orderedSpots(cluster));
    }
    return map;
  }, [allClusters, orderedSpots]);

  const spotFocus = useMemo(
    () => resolveSpotRouteFocus(selectedSpotId, clusters, orderedByCluster, base),
    [selectedSpotId, clusters, orderedByCluster, base],
  );

  const spotIcons = useMemo(() => {
    const spotMap = new Map<string, L.DivIcon>();
    for (const cluster of allClusters) {
      const style = styleForClusterKey(cluster.key, allClusters);
      const ordered = orderedByCluster.get(cluster.key) ?? [];
      ordered.forEach((spot, index) => {
        spotMap.set(
          spot.id,
          getCachedSpotIcon(index + 1, style.color, spot.visited === true, spot.id === selectedSpotId),
        );
      });
    }
    return spotMap;
  }, [allClusters, orderedByCluster, selectedSpotId]);

  const poiIcons = useMemo(() => {
    const icons = new Map<string, L.DivIcon>();
    for (const category of Object.keys(POI_ACCENT)) {
      icons.set(category, buildPoiIcon(category, poiAccent(category)));
    }
    return icons;
  }, []);

  const candidatePois = useMemo(
    () => filterExistingPois(availablePois, activeTrip?.spots ?? []),
    [availablePois, activeTrip?.spots],
  );

  const visiblePois = useMemo(() => {
    if (poiCategory === 'all') {
      return candidatePois;
    }
    return candidatePois.filter((poi) => poi.category === poiCategory);
  }, [candidatePois, poiCategory]);

  const poiCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const poi of candidatePois) {
      counts[poi.category] = (counts[poi.category] ?? 0) + 1;
    }
    return counts;
  }, [candidatePois]);

  const visiblePoiCategories = useMemo(
    () =>
      POI_FILTER_CATEGORIES.filter(
        (category) => (poiCounts[category] ?? 0) > 0 || poiCategory === category,
      ),
    [poiCounts, poiCategory],
  );

  const activePoiLabel = poiCategory === 'all' ? t('poi.allCategories') : categoryLabel(poiCategory);
  const activePoiCount = poiCategory === 'all' ? candidatePois.length : (poiCounts[poiCategory] ?? 0);

  useEffect(() => {
    if (!exploreEnabled) {
      setPoiViewport(null);
      setAvailablePois([]);
      setPoiError(null);
      setPoiLoading(false);
      setPoiFetched(false);
      return;
    }
    if (!poiViewport || poiViewport.zoom < POI_MIN_ZOOM) {
      setAvailablePois([]);
      setPoiError(null);
      setPoiLoading(false);
      setPoiFetched(false);
      return;
    }
    const controller = new AbortController();
    setPoiLoading(true);
    setPoiFetched(false);
    setPoiError(null);
    const timer = window.setTimeout(() => {
      const clamped = clampPoiBbox(poiViewport.bounds);
      void loadPoisWithFallback(
        clamped,
        () =>
          client.listPois(
            {
              south: clamped.south,
              west: clamped.west,
              north: clamped.north,
              east: clamped.east,
            },
            controller.signal,
          ),
        controller.signal,
      )
        .then((raw) => {
          setAvailablePois(raw);
          setPoiFetched(true);
        })
        .catch((caught: unknown) => {
          if (caught instanceof DOMException && caught.name === 'AbortError') {
            return;
          }
          setPoiError(describeApiError(caught));
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setPoiLoading(false);
          }
        });
    }, 600);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [exploreEnabled, poiViewport, client]);

  useEffect(() => {
    if (
      !exploreEnabled ||
      poiViewport === null ||
      poiViewport.zoom < POI_MIN_ZOOM ||
      candidatePois.length === 0
    ) {
      setPoiFilterOpen(false);
    }
  }, [exploreEnabled, poiViewport, candidatePois.length]);

  useEffect(() => {
    if (!poiFilterOpen) {
      return;
    }
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) {
        return;
      }
      if (!poiFilterRef.current?.contains(target)) {
        setPoiFilterOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setPoiFilterOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [poiFilterOpen]);

  const addPoi = useCallback(
    async (poi: MapPoi, manualClusterId: string | null) => {
      if (!activeTrip) {
        return;
      }
      setAddingPoiId(poi.id);
      try {
        const created = await planner.createSpot({
          name: poi.name,
          lat: poi.lat,
          lng: poi.lng,
          category: poi.category,
          notes: poi.address ?? '',
          openingHours: poi.openingHours ?? null,
          isCustomName: false,
          manualClusterId,
        });
        if (created) {
          mapRef.current?.closePopup();
        }
      } finally {
        setAddingPoiId(null);
      }
    },
    [planner, activeTrip],
  );

  const fitPoints = useMemo<L.LatLngTuple[]>(() => {
    const points: L.LatLngTuple[] = [];
    if (base) {
      points.push([base.lat, base.lng]);
    }
    for (const spot of visibleSpots) {
      points.push([spot.lat, spot.lng]);
    }
    return points;
  }, [base, visibleSpots]);

  const fitKey = `${activeTrip?.id ?? 'none'}|${settings.algorithm}|${fitPoints.length}`;

  const focusedSpot = useMemo(
    () => (focusSpot ? spotById.get(focusSpot.spotId) ?? null : null),
    [focusSpot, spotById],
  );

  const focusPoint = useMemo(() => {
    if (!focusedSpot) {
      return null;
    }
    return { lat: focusedSpot.lat, lng: focusedSpot.lng };
  }, [focusedSpot]);

  const focusClusterCoords = useMemo<L.LatLngTuple[]>(() => {
    if (!focusCluster) {
      return [];
    }
    const cluster = clusters.find((candidate) => candidate.key === focusCluster.clusterKey);
    if (!cluster) {
      return [];
    }
    return clusterFocusPoints(cluster, orderedByCluster.get(cluster.key) ?? []);
  }, [focusCluster, clusters, orderedByCluster]);

  const focusClusterKey = focusCluster?.clusterKey ?? null;
  const focusClusterSeq = focusCluster?.seq ?? 0;

  const focusSeq = focusSpot?.seq ?? 0;
  const focusZoom = focusedSpot ? 16 : 14;

  const polylines = useMemo(() => {
    // While real road routes are being computed for updated clusters, suppress
    // stale routes and dashed straight-line fallbacks so the map never flashes
    // straight lines in road-route mode.
    if (routesLoading) {
      return { background: [] as Array<{ key: string; clusterKey: string; positions: L.LatLngTuple[]; color: string; isRoad: boolean }>, highlighted: null as { key: string; clusterKey: string; positions: L.LatLngTuple[]; color: string; isRoad: boolean } | null };
    }

    const background: Array<{ key: string; clusterKey: string; positions: L.LatLngTuple[]; color: string; isRoad: boolean }> = [];
    let highlighted: { key: string; clusterKey: string; positions: L.LatLngTuple[]; color: string; isRoad: boolean } | null = null;

    for (const cluster of clusters) {
      if (cluster.key === UNSCHEDULED_DAY_KEY) {
        continue;
      }
      const style = styleForClusterKey(cluster.key, allClusters);
      const route = routeOfCluster(cluster.key);
      const ordered = orderedByCluster.get(cluster.key) ?? [];
      const isRoad = route?.source === 'osrm';
      const segments = buildClusterLegSegments(route, base, ordered);

      if (segments !== null) {
        for (const seg of segments) {
          const isHighlighted =
            spotFocus !== null &&
            spotFocus.clusterKey === cluster.key &&
            spotFocus.highlightedLegIndex === seg.legIndex;
          const entry = {
            key: `route-${cluster.key}-leg-${seg.legIndex}`,
            clusterKey: cluster.key,
            positions: seg.positions,
            color: style.color,
            isRoad,
          };
          if (isHighlighted) {
            highlighted = entry;
          } else {
            background.push(entry);
          }
        }
      } else {
        const positions = buildPolylinePositions(route, base, ordered);
        if (positions.length >= 2) {
          background.push({
            key: `route-${cluster.key}`,
            clusterKey: cluster.key,
            positions,
            color: style.color,
            isRoad,
          });
        }
      }
    }

    return { background, highlighted };
  }, [clusters, allClusters, routeOfCluster, orderedByCluster, base, routesLoading, spotFocus]);

  /** Annular sector wedges describing each outer corridor bucket. */
  const corridorWedges = useMemo(() => {
    if (!overlayActive || !base) {
      return [];
    }
    const anchor: GeoPoint = base;
    return clusters
      .filter(
        (cluster) =>
          cluster.key !== CORE_CLUSTER_KEY &&
          cluster.key !== OUTLIER_CLUSTER_KEY &&
          cluster.spotIds.length > 0,
      )
      .map((cluster) => {
        const points = cluster.spotIds
          .map((spotId) => spotById.get(spotId))
          .filter((spot): spot is Spot => spot !== undefined);
        if (points.length === 0) {
          return null;
        }
        const bearings = points.map((spot) => bearingDeg(anchor, { lat: spot.lat, lng: spot.lng }));
        const distances = points.map((spot) =>
          haversineKm(anchor, { lat: spot.lat, lng: spot.lng }),
        );
        const meanBearing = circularMeanBearingDeg(bearings);
        const outerRadiusKm = Math.max(
          Math.max(...distances) * 1.12,
          settings.coreRadiusKm + 2,
        );
        const startBearing = meanBearing - settings.sectorDeg / 2;
        const endBearing = meanBearing + settings.sectorDeg / 2;
        const positions: L.LatLngTuple[] = [];
        for (let step = 0; step <= SECTOR_ARC_STEPS; step += 1) {
          const bearing = startBearing + ((endBearing - startBearing) * step) / SECTOR_ARC_STEPS;
          const point = destinationPoint(anchor, bearing, outerRadiusKm);
          positions.push([point.lat, point.lng]);
        }
        for (let step = SECTOR_ARC_STEPS; step >= 0; step -= 1) {
          const bearing = startBearing + ((endBearing - startBearing) * step) / SECTOR_ARC_STEPS;
          const point = destinationPoint(anchor, bearing, settings.coreRadiusKm);
          positions.push([point.lat, point.lng]);
        }
        return {
          key: cluster.key,
          positions,
          style: styleForClusterKey(cluster.key, allClusters),
        };
      })
      .filter((wedge): wedge is NonNullable<typeof wedge> => wedge !== null);
  }, [
    overlayActive,
    base,
    clusters,
    spotById,
    allClusters,
    settings.coreRadiusKm,
    settings.sectorDeg,
  ]);

  const dimmed = useCallback(
    (clusterKey: string): boolean => {
      const effectiveHighlightedClusterKey = spotFocus?.clusterKey ?? highlightedClusterKey;
      return effectiveHighlightedClusterKey !== null && effectiveHighlightedClusterKey !== clusterKey;
    },
    [spotFocus, highlightedClusterKey],
  );

  const fitAll = useCallback(() => {
    onReleaseFollow?.();
    const map = mapRef.current;
    map?.closePopup();
    if (map) {
      map.invalidateSize({ animate: false });
      if (isMapReady(map) && fitPoints.length > 0) {
        map.stop();
        if (fitPoints.length === 1) {
          map.flyTo(fitPoints[0] as L.LatLngTuple, 14, { duration: 0.45 });
        } else {
          fitBoundsWithPadding(
            map,
            L.latLngBounds(fitPoints).pad(0.08),
            mobileBottomInset,
            mobileSheetOpen,
            hasMobileDayBar,
            { animate: true, duration: 0.45 },
          );
        }
      }
    }
    onSelectCluster?.(null);
    onClearFocusCluster?.();
  }, [
    fitPoints,
    mobileBottomInset,
    mobileSheetOpen,
    hasMobileDayBar,
    onSelectCluster,
    onClearFocusCluster,
    onReleaseFollow,
  ]);

  const dayFitPoints = useMemo<L.LatLngTuple[]>(() => {
    const points: L.LatLngTuple[] = [];
    if (base) {
      points.push([base.lat, base.lng]);
    }
    const seen = new Set<string>();
    for (const cluster of clusters) {
      for (const spotId of cluster.spotIds) {
        if (seen.has(spotId)) {
          continue;
        }
        seen.add(spotId);
        const spot = spotById.get(spotId);
        if (spot) {
          points.push([spot.lat, spot.lng]);
        }
      }
    }
    return points;
  }, [base, clusters, spotById]);

  const visibleSpotSignature = useMemo(() => {
    const ids = new Set<string>();
    for (const cluster of clusters) {
      for (const spotId of cluster.spotIds) {
        ids.add(spotId);
      }
    }
    return Array.from(ids).sort().join(',');
  }, [clusters]);

  const prevDayFilterRef = useRef(dayFilter);
  const prevVisibleSpotSigRef = useRef(visibleSpotSignature);
  const pendingDayFitRef = useRef<L.LatLngTuple[] | null>(null);
  useEffect(() => {
    if (prevDayFilterRef.current === dayFilter) {
      prevVisibleSpotSigRef.current = visibleSpotSignature;
      return;
    }
    const prevSig = prevVisibleSpotSigRef.current;
    prevDayFilterRef.current = dayFilter;
    prevVisibleSpotSigRef.current = visibleSpotSignature;
    if (prevSig === visibleSpotSignature) {
      return;
    }
    const map = mapRef.current;
    if (!map || dayFitPoints.length === 0) {
      return;
    }
    map.invalidateSize({ animate: false });
    if (!isMapReady(map)) {
      pendingDayFitRef.current = dayFitPoints;
      onClearFocusCluster?.();
      return;
    }
    pendingDayFitRef.current = null;
    map.stop();
    map.closePopup();
    if (dayFitPoints.length === 1) {
      map.setView(dayFitPoints[0] as L.LatLngTuple, 14, { animate: false });
    } else {
      fitBoundsWithPadding(
        map,
        L.latLngBounds(dayFitPoints).pad(0.08),
        mobileBottomInset,
        mobileSheetOpen,
        hasMobileDayBar,
        { animate: false },
      );
    }
    onClearFocusCluster?.();
  }, [
    dayFilter,
    visibleSpotSignature,
    dayFitPoints,
    mobileBottomInset,
    mobileSheetOpen,
    hasMobileDayBar,
    onClearFocusCluster,
  ]);

  useEffect(() => {
    if (!mapInstance) {
      return;
    }
    const handleResize = (): void => {
      const pending = pendingDayFitRef.current;
      if (pending === null || !isMapReady(mapInstance)) {
        return;
      }
      pendingDayFitRef.current = null;
      mapInstance.stop();
      mapInstance.closePopup();
      if (pending.length === 1) {
        mapInstance.setView(pending[0] as L.LatLngTuple, 14, { animate: false });
      } else if (pending.length > 1) {
        fitBoundsWithPadding(
          mapInstance,
          L.latLngBounds(pending).pad(0.08),
          mobileBottomInset,
          mobileSheetOpen,
          hasMobileDayBar,
          { animate: false },
        );
      }
    };
    mapInstance.on('resize', handleResize);
    return () => {
      mapInstance.off('resize', handleResize);
    };
  }, [mapInstance, mobileBottomInset, mobileSheetOpen, hasMobileDayBar]);

  const dayLabel =
    dayFilter === 'all'
      ? null
      : dayFilter === 'unscheduled'
        ? t('itinerary.unscheduled')
        : formatDayChipLabel(dayFilter, activeTrip?.startDate, 'desktop', t);
  const mobileDayLabel =
    dayFilter === 'all'
      ? null
      : dayFilter === 'unscheduled'
        ? t('itinerary.unscheduled')
        : formatDayChipLabel(dayFilter, activeTrip?.startDate, 'mobile', t);
  const visibleSpotCount = useMemo(
    () => clusters.reduce((sum, cluster) => sum + cluster.spotIds.length, 0),
    [clusters],
  );

  const spotFilterSummary = useMemo(() => {
    const labels: string[] = [];
    if (categoryFilter !== 'all') {
      labels.push(t(findCategoryFilter(categoryFilter).labelKey));
    }
    if (visitedFilter === 'pending') {
      labels.push(t('spotFilters.pending'));
    }
    if (visitedFilter === 'visited') {
      labels.push(t('spotFilters.visited'));
    }
    if (openNowOnly) {
      labels.push(t('spotFilters.openNow'));
    }
    return labels.join(' · ');
  }, [categoryFilter, visitedFilter, openNowOnly, t]);

  return (
    <div
      className={`relative h-full w-full ${
        pickMode ? '[&_.leaflet-container]:cursor-crosshair!' : ''
      } ${
        runnerVisible
          ? `map-mobile-attr--runner ${hideBottomControls ? 'map-mobile-attr--hidden' : ''}`
          : mobileBottomInset && clusters.length > 0
            ? `${hasMobileDayBar ? 'map-mobile-attr--days' : 'map-mobile-attr--sheet'} ${
                hideBottomControls ? 'map-mobile-attr--hidden' : ''
              }`
            : ''
      } ${className}`}
    >
      <MapContainer
        center={DEFAULT_CENTER}
        zoom={DEFAULT_ZOOM}
        scrollWheelZoom
        zoomControl={false}
        rotate
        touchRotate
        touchPitch={false}
        shiftKeyRotate
        pitchDrag={false}
        rotateControl={false}
      >
        <TileLayer url={OSM_TILE_URL} attribution={OSM_ATTRIBUTION} maxZoom={19} />
        <MapHandle
          onReady={(instance) => {
            mapRef.current = instance;
            setMapInstance(instance);
          }}
        />
        <MapRotationController onBearingChange={setMapBearingState} />
        <MapFollowController
          gpsMode={effectiveGpsMode}
          userLocation={userLocation}
          recenterSeq={gpsRecenterSeq}
          mobileBottomInset={mobileBottomInset}
          runnerVisible={runnerVisible}
          onReleaseFollow={onReleaseFollow}
        />
        <MapCanvasClickHandler
          pickMode={pickMode}
          onClearFocus={() => {
            onSelectCluster?.(null);
            onClearFocusCluster?.();
          }}
          onDraftPick={handleDraftPick}
        />
        <MapViewport
          fitKey={fitKey}
          tripId={activeTrip?.id ?? null}
          pauseAutoFit={exploreEnabled}
          points={fitPoints}
          focusSpotLat={focusPoint?.lat ?? null}
          focusSpotLng={focusPoint?.lng ?? null}
          focusSpotSeq={focusSeq}
          focusSpotZoom={focusZoom}
          focusedSpotId={focusedSpot?.id ?? null}
          focusClusterKey={focusClusterKey}
          focusClusterSeq={focusClusterSeq}
          focusClusterPoints={focusClusterCoords}
          mobileBottomInset={mobileBottomInset}
          mobileSheetOpen={mobileSheetOpen}
          mobileHasDayBar={hasMobileDayBar}
          getMarker={(spotId) => markerRefs.current.get(spotId) ?? null}
        />
        {exploreEnabled ? (
          <MapPoiWatcher onViewport={(viewport) => setPoiViewport(viewport)} />
        ) : null}

        {overlayActive && base ? (
          <Circle
            center={[base.lat, base.lng]}
            radius={settings.coreRadiusKm * 1000}
            interactive={false}
            pathOptions={{
              color: '#7C3AED',
              weight: 1.5,
              opacity: 0.55,
              dashArray: '6 6',
              fillColor: '#7C3AED',
              fillOpacity: 0.06,
            }}
          />
        ) : null}

        {overlayVisible && settings.algorithm === ClusteringAlgorithm.DBSCAN
          ? clusters.flatMap((cluster) => {
              const color =
                cluster.key === OUTLIER_CLUSTER_KEY
                  ? OUTLIER_COLOR
                  : styleForClusterKey(cluster.key, allClusters).color;
              const ordered = orderedByCluster.get(cluster.key) ?? [];
              return ordered.map((spot) => (
                <Circle
                  key={`eps-${spot.id}`}
                  center={[spot.lat, spot.lng]}
                  radius={(settings.epsKm * 1000) / 2}
                  interactive={false}
                  pathOptions={{
                    color,
                    weight: 1.25,
                    opacity: 0.5,
                    dashArray: '5 5',
                    fillColor: color,
                    fillOpacity: 0.06,
                  }}
                />
              ));
            })
          : null}

        {corridorWedges.map((wedge) => (
          <Polygon
            key={`wedge-${wedge.key}`}
            positions={wedge.positions}
            interactive={false}
            pathOptions={{
              color: wedge.style.color,
              weight: 1.25,
              opacity: dimmed(wedge.key) ? 0.18 : 0.75,
              dashArray: '4 6',
              fillColor: wedge.style.color,
              fillOpacity: dimmed(wedge.key) ? 0.03 : 0.1,
            }}
          />
        ))}

        {polylines.background.map((entry) => {
          const fadedBySpot = spotFocus !== null && polylines.highlighted !== null;
          const fadedByCluster = !fadedBySpot && dimmed(entry.clusterKey);
          return (
            <Polyline
              key={entry.key}
              positions={entry.positions}
              pathOptions={{
                color: entry.color,
                weight: runnerActive
                  ? 3
                  : fadedBySpot
                    ? entry.isRoad
                      ? 3.5
                      : 3
                    : entry.isRoad
                      ? 5
                      : 4,
                opacity: runnerActive
                  ? 0.14
                  : fadedBySpot
                    ? 0.16
                    : fadedByCluster
                      ? 0.24
                      : entry.isRoad
                        ? 0.92
                        : 0.72,
                dashArray: entry.isRoad ? undefined : STRAIGHT_DASH,
                lineCap: 'round',
                lineJoin: 'round',
              }}
            />
          );
        })}
        {polylines.highlighted ? (
          <>
            <Polyline
              key={`${polylines.highlighted.key}-casing`}
              positions={polylines.highlighted.positions}
              interactive={false}
              pathOptions={{
                color: '#ffffff',
                weight: runnerActive ? 3 : polylines.highlighted.isRoad ? 9 : 8,
                opacity: runnerActive ? 0 : 0.9,
                dashArray: polylines.highlighted.isRoad ? undefined : STRAIGHT_DASH,
                lineCap: 'round',
                lineJoin: 'round',
              }}
            />
            <Polyline
              key={polylines.highlighted.key}
              positions={polylines.highlighted.positions}
              pathOptions={{
                color: polylines.highlighted.color,
                weight: runnerActive ? 3 : polylines.highlighted.isRoad ? 6 : 5,
                opacity: runnerActive ? 0.14 : 1,
                dashArray: polylines.highlighted.isRoad ? undefined : STRAIGHT_DASH,
                lineCap: 'round',
                lineJoin: 'round',
              }}
            />
          </>
        ) : null}

        {liveRunnerRoute ? (
          <>
            <Polyline
              key="live-runner-route-casing"
              positions={liveRunnerRoute.positions}
              interactive={false}
              pathOptions={{
                color: '#ffffff',
                weight: 9,
                opacity: 0.92,
                lineCap: 'round',
                lineJoin: 'round',
              }}
            />
            <Polyline
              key="live-runner-route"
              positions={liveRunnerRoute.positions}
              interactive={false}
              pathOptions={{
                color: '#0D9488',
                weight: 5.5,
                opacity: 1,
                dashArray: liveRunnerRoute.isRoad ? undefined : STRAIGHT_DASH,
                lineCap: 'round',
                lineJoin: 'round',
              }}
            />
          </>
        ) : null}

        {base && showBase ? (
          <Marker
            position={[base.lat, base.lng]}
            icon={baseIcon}
            opacity={runnerActive ? 0.3 : spotFocus ? (spotFocus.highlightBase ? 1 : 0.35) : 1}
            zIndexOffset={runnerActive ? 0 : spotFocus?.highlightBase ? 420 : 250}
          >
            <Tooltip direction="top" offset={[0, -14]} opacity={1} className="map-tooltip">
              {activeTrip?.baseName ?? t('common.base')}
            </Tooltip>
            <Popup
              className="map-popup"
              closeButton={false}
              autoPan
              autoPanPaddingTopLeft={[16, 110]}
              autoPanPaddingBottomRight={popupBottomInset}
            >
              <div className="px-4 py-3">
                <p className="text-[11px] font-semibold text-violet-700">
                  {t('map.basePopupHeader')}
                </p>
                <p className="mt-0.5 text-sm font-semibold text-slate-900">
                  {activeTrip?.baseName ?? t('common.unnamed')}
                </p>
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${base.lat},${base.lng}`}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 transition hover:text-emerald-700"
                >
                  {t('map.openGoogleMaps')}
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </Popup>
          </Marker>
        ) : null}

        <SmoothGpsLayer
          userLocation={userLocation}
          accuracyRadius={accuracyRadius}
          icon={gpsIcon}
          tooltipLabel={t('map.youAreHere')}
          zIndexOffset={runnerActive ? 560 : 450}
        />

        {pickMode && draftPick ? (
          <Marker
            position={[draftPick.lat, draftPick.lng]}
            icon={draftPickIcon}
            draggable
            zIndexOffset={1000}
            eventHandlers={{
              dragend: (event) => {
                const marker = event.target as L.Marker;
                const position = marker.getLatLng();
                setDraftPick({ lat: roundTo(position.lat, 6), lng: roundTo(position.lng, 6) });
              },
            }}
          />
        ) : null}

        {clusters.flatMap((cluster) => {
          const style = styleForClusterKey(cluster.key, allClusters);
          const schedule = clusterScheduleOf(cluster.key);
          const badgeSchedule = {
            startDate: activeTrip?.startDate ?? null,
            dayNumber: schedule.dayNumber,
            startTime: schedule.startTime,
          };
          const ordered = orderedByCluster.get(cluster.key) ?? [];
          const faded = dimmed(cluster.key);
          return ordered.map((spot, index) => {
            const isSelected = spotFocus?.spotId === spot.id;
            const isVivid = spotFocus !== null ? spotFocus.vividSpotIds.has(spot.id) : !faded;
            const isRunnerTarget = runnerActiveSpot?.id === spot.id;
            return (
            <Marker
              key={`spot-${spot.id}`}
              position={[spot.lat, spot.lng]}
              icon={
                spotIcons.get(spot.id) ??
                getCachedSpotIcon(index + 1, style.color, spot.visited === true, isSelected)
              }
              zIndexOffset={
                runnerActive
                  ? isRunnerTarget
                    ? 540
                    : 0
                  : isSelected
                    ? 520
                    : spotFocus !== null
                      ? isVivid
                        ? 440
                        : 0
                      : faded
                        ? 0
                        : 300 + index
              }
              opacity={
                runnerActive
                  ? isRunnerTarget
                    ? 1
                    : 0.32
                  : spotFocus !== null
                    ? isVivid
                      ? 1
                      : 0.32
                    : faded
                      ? 0.4
                      : 1
              }
              ref={(instance) => {
                markerRefs.current.set(spot.id, instance);
              }}
              eventHandlers={{
                click: () => {
                  if (onSelectSpot) {
                    onSelectSpot(spot.id, cluster.key);
                  } else {
                    onSelectCluster?.(cluster.key);
                  }
                },
                popupclose: () => {
                  onClearSpotIfSelected?.(spot.id);
                },
              }}
            >
              <Popup
                className="map-popup"
                closeButton={false}
                autoPan
                autoPanPaddingTopLeft={[16, 110]}
                autoPanPaddingBottomRight={popupBottomInset}
              >
                <div className="px-4 py-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 flex-1 text-sm font-semibold leading-snug text-slate-900">
                      {spot.name}
                    </p>
                    <span
                      className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                      style={{ background: style.soft, color: style.text }}
                    >
                      {categoryLabel(spot.category)}
                    </span>
                  </div>
                  {spot.openingHours ? (
                    <OpeningHoursBadge
                      openingHours={spot.openingHours}
                      size="sm"
                      className="mt-1"
                      schedule={badgeSchedule}
                    />
                  ) : null}
                  {spot.notes ? (
                    <p className="mt-1.5 line-clamp-3 text-[11px] leading-relaxed text-slate-500">
                      {spot.notes}
                    </p>
                  ) : null}
                  <span
                    className="mt-2 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold text-slate-600"
                    style={{ background: withAlpha(OUTLIER_COLOR, 0.12) }}
                  >
                    <Building2 className="h-3 w-3" />
                    {t('map.distanceFromBase', { distance: formatDistanceFromBase(spot, base) })}
                  </span>
                  <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2">
                    <a
                      href={googleMapsSpotUrl(spot)}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 transition hover:text-emerald-700"
                    >
                      {t('map.openGoogleMaps')}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                    {onStartNavigation ? (
                      <button
                        type="button"
                        onClick={() => {
                          mapRef.current?.closePopup();
                          onStartNavigation(spot, cluster.key);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-brand-600 px-2 py-1 text-[11px] font-semibold text-white transition hover:bg-brand-700"
                      >
                        <Navigation className="h-3 w-3" />
                        {t('navigation.startGoing')}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => onEditSpot(spot)}
                      className="ml-auto inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-200"
                    >
                      <Pencil className="h-3 w-3" />
                      {t('common.edit')}
                    </button>
                  </div>
                </div>
              </Popup>
            </Marker>
            );
          });
        })}

        {visiblePois.map((poi) => {
          const nearest = findNearestCluster(
            { lat: poi.lat, lng: poi.lng },
            clusters,
            spotById,
          );
          return (
            <Marker
              key={`poi-${poi.id}`}
              position={[poi.lat, poi.lng]}
              icon={poiIcons.get(poi.category) ?? buildPoiIcon(poi.category, poiAccent(poi.category))}
              zIndexOffset={100}
            >
              <Tooltip direction="top" offset={[0, -12]} opacity={1} className="map-tooltip">
                {poi.name}
              </Tooltip>
              <Popup
                className="map-popup"
                closeButton={false}
                autoPan
                autoPanPaddingTopLeft={[16, 160]}
                autoPanPaddingBottomRight={popupBottomInset}
              >
                <div className="px-4 py-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 flex-1 text-sm font-semibold leading-snug text-slate-900">
                      {poi.name}
                    </p>
                    <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                      {categoryLabel(poi.category)}
                    </span>
                  </div>
                  {poi.openingHours ? (
                    <OpeningHoursBadge
                      openingHours={poi.openingHours}
                      size="sm"
                      className="mt-1"
                    />
                  ) : null}
                  {poi.address ? (
                    <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-slate-500">
                      {poi.address}
                    </p>
                  ) : null}
                  {base ? (
                    <span
                      className="mt-2 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold text-slate-600"
                      style={{ background: withAlpha(OUTLIER_COLOR, 0.12) }}
                    >
                      <Building2 className="h-3 w-3" />
                      {t('map.distanceFromBase', { distance: formatDistanceFromBase(poi, base) })}
                    </span>
                  ) : null}
                  <div className="mt-2.5 space-y-1.5 border-t border-slate-100 pt-2.5">
                    {activeTrip ? (
                      <>
                        {nearest ? (
                          <button
                            type="button"
                            disabled={addingPoiId === poi.id}
                            onClick={() => void addPoi(poi, nearest.cluster.key)}
                            className="w-full rounded-xl bg-brand-600 px-3 py-2 text-left text-xs font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60"
                          >
                            <span className="block">
                              {addingPoiId === poi.id ? t('poi.adding') : t('poi.addToNearestCluster')}
                            </span>
                            <span className="block text-[10px] font-medium text-white/80">
                              {nearest.cluster.name} · {formatKm(nearest.distanceKm)}
                            </span>
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={addingPoiId === poi.id}
                          onClick={() => void addPoi(poi, null)}
                          className="w-full rounded-xl bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-200 disabled:opacity-60"
                        >
                          {addingPoiId === poi.id ? t('poi.adding') : t('poi.addToMainList')}
                        </button>
                      </>
                    ) : null}
                    <a
                      href={`https://www.google.com/maps/search/?api=1&query=${poi.lat},${poi.lng}`}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 transition hover:text-emerald-700"
                    >
                      {t('map.openGoogleMaps')}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>
              </Popup>
            </Marker>
          );
        })}
      </MapContainer>

      <div className="pointer-events-none absolute inset-0 z-[1000]">
        {mobileFullscreen ? (
          <>
            <button
              type="button"
              onClick={onToggleMobileFullscreen}
              aria-label={t('mobile.exitFullscreenAria')}
              className="pointer-events-auto absolute right-3 top-3 inline-flex h-[34px] items-center gap-1.5 rounded-xl bg-white/95 px-3 text-xs font-semibold text-slate-800 shadow-lg ring-1 ring-slate-900/10 backdrop-blur transition hover:bg-white hover:text-slate-950 active:scale-95"
            >
              <Minimize2 className="h-3.5 w-3.5" />
              <span>{t('mobile.exitFullscreen')}</span>
            </button>
            {dayFilter !== 'all' || hasActiveSpotFilter ? (
              <div className="pointer-events-auto absolute left-3 top-3 flex max-w-[calc(100%-8.5rem)] flex-col items-start gap-1.5">
                {dayFilter !== 'all' ? (
                  <div className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-white/95 px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 shadow-lg ring-1 ring-slate-900/10 backdrop-blur">
                    <Calendar className="h-3 w-3 shrink-0 text-brand-600" aria-hidden="true" />
                    <span className="min-w-0 truncate">
                      {t('itinerary.mapDayBadgeCompact', {
                        label: mobileDayLabel ?? '',
                        spots: visibleSpotCount,
                      })}
                    </span>
                    <button
                      type="button"
                      onClick={() => setDayFilter('all')}
                      aria-label={t('itinerary.clearDayFilterAria')}
                      className="-mr-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ) : null}
                {hasActiveSpotFilter ? (
                  <div className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-white/95 px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 shadow-lg ring-1 ring-slate-900/10 backdrop-blur">
                    <Filter className="h-3 w-3 shrink-0 text-brand-600" aria-hidden="true" />
                    <span className="min-w-0 truncate">
                      {t('spotFilters.activeMapBadgeCompact', {
                        visible: visibleSpots.length,
                        total: spots.length,
                      })}
                    </span>
                    <button
                      type="button"
                      onClick={resetSpotFilters}
                      aria-label={t('spotFilters.clearFilterAria')}
                      className="-mr-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </>
        ) : (
          <>
            {showMobileFullscreenToggle ? (
              <button
                type="button"
                onClick={onToggleMobileFullscreen}
                aria-label={t('mobile.fullscreenAria')}
                title={t('mobile.fullscreenTitle')}
                className="pointer-events-auto absolute left-3 top-3 inline-flex h-[34px] w-[34px] items-center justify-center rounded-xl bg-white/95 text-slate-700 shadow-lg ring-1 ring-slate-900/10 backdrop-blur transition hover:bg-white hover:text-slate-950 active:scale-95"
              >
                <Expand className="h-4 w-4" />
              </button>
            ) : null}
            {hasActiveSpotFilter ? (
              <div className="pointer-events-auto absolute left-3 top-[54px] max-w-[calc(100%-1.5rem)] md:hidden">
                <div className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-white/95 px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 shadow-lg ring-1 ring-slate-900/10 backdrop-blur">
                  <Filter className="h-3 w-3 shrink-0 text-brand-600" aria-hidden="true" />
                  <span className="min-w-0 truncate">
                    {t('spotFilters.activeMapBadgeCompact', {
                      visible: visibleSpots.length,
                      total: spots.length,
                    })}
                  </span>
                  <button
                    type="button"
                    onClick={resetSpotFilters}
                    aria-label={t('spotFilters.clearFilterAria')}
                    className="-mr-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              </div>
            ) : null}
            {dayFilter !== 'all' || hasActiveSpotFilter ? (
              <div className="hidden md:flex pointer-events-auto absolute left-3 top-3 max-w-[calc(100%-18rem)] flex-col items-start gap-1.5">
                {dayFilter !== 'all' ? (
                  <div className="inline-flex max-w-full items-center gap-2 rounded-full bg-white/95 px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-lg ring-1 ring-slate-900/10 backdrop-blur">
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-600"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 truncate">
                      {t('itinerary.mapDayBadge', {
                        label: dayLabel ?? '',
                        clusters: clusters.length,
                        spots: visibleSpotCount,
                      })}
                    </span>
                    <button
                      type="button"
                      onClick={() => setDayFilter('all')}
                      aria-label={t('itinerary.clearDayFilterAria')}
                      className="-mr-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ) : null}
                {hasActiveSpotFilter ? (
                  <div className="inline-flex max-w-full items-center gap-2 rounded-full bg-white/95 px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-lg ring-1 ring-slate-900/10 backdrop-blur">
                    <Filter className="h-3.5 w-3.5 shrink-0 text-brand-600" aria-hidden="true" />
                    <span className="min-w-0 truncate">
                      {t('spotFilters.activeMapBadge', {
                        summary: spotFilterSummary,
                        visible: visibleSpots.length,
                        total: spots.length,
                      })}
                    </span>
                    <button
                      type="button"
                      onClick={resetSpotFilters}
                      aria-label={t('spotFilters.clearFilterAria')}
                      className="-mr-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
            <div className="pointer-events-auto absolute right-3 top-3 flex flex-col items-end gap-2">
          <div className="flex items-center gap-1.5">
            {base ? (
              <button
                type="button"
                onClick={() => setShowBase(!showBase)}
                aria-pressed={showBase}
                title={showBase ? t('map.hideBase') : t('map.showBase')}
                className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-xl bg-white/95 text-slate-600 shadow-lg ring-1 ring-slate-900/10 transition hover:text-slate-900"
              >
                {showBase ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              </button>
            ) : null}
            <button
              type="button"
              data-tour="explore"
              onClick={() => setExploreEnabled((value) => !value)}
              aria-pressed={exploreEnabled}
              title={t('poi.exploreToggleTitle')}
              className={`inline-flex h-[34px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold shadow-lg ring-1 transition ${
                exploreEnabled
                  ? 'bg-brand-600 text-white ring-brand-700'
                  : 'bg-white/95 text-slate-700 ring-slate-900/10 hover:text-slate-900'
              }`}
            >
              <Compass className="h-3.5 w-3.5" />
              <span>{t('poi.exploreToggle')}</span>
            </button>
            {showMobileClusterToggle ? (
              <button
                type="button"
                data-tour="clustering"
                onClick={onToggleMobileCluster}
                aria-pressed={mobileClusterOpen}
                aria-label={t('settings.toggleAria')}
                className={`inline-flex h-[34px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold shadow-lg ring-1 transition ${
                  mobileClusterOpen
                    ? 'bg-brand-600 text-white ring-brand-700'
                    : 'bg-white/95 text-slate-700 ring-slate-900/10 hover:text-slate-900'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>{t('settings.heading')}</span>
              </button>
            ) : null}
          </div>
          {routesLoading ? (
            <span className="rounded-full bg-slate-900/80 px-2.5 py-1 text-[10px] font-semibold text-white">
              {t('map.routingLoading')}
            </span>
          ) : null}
          {exploreEnabled && poiViewport !== null && poiViewport.zoom < POI_MIN_ZOOM ? (
            <span className="rounded-full bg-slate-900/80 px-2.5 py-1 text-[10px] font-semibold text-white">
              {t('poi.zoomInHint')}
            </span>
          ) : null}
          {exploreEnabled && poiLoading ? (
            <span className="rounded-full bg-brand-600/90 px-2.5 py-1 text-[10px] font-semibold text-white">
              {t('poi.loading')}
            </span>
          ) : null}
          {exploreEnabled && poiError ? (
            <span className="rounded-full bg-rose-600/90 px-2.5 py-1 text-[10px] font-semibold text-white">
              {poiError}
            </span>
          ) : null}
          {exploreEnabled &&
          poiFetched &&
          poiViewport !== null &&
          poiViewport.zoom >= POI_MIN_ZOOM &&
          candidatePois.length === 0 &&
          !poiLoading &&
          !poiError ? (
            <span className="rounded-full bg-slate-900/80 px-2.5 py-1 text-[10px] font-semibold text-white">
              {t('poi.empty')}
            </span>
          ) : null}
          {exploreEnabled &&
          poiViewport !== null &&
          poiViewport.zoom >= POI_MIN_ZOOM &&
          candidatePois.length > 0 ? (
            <div ref={poiFilterRef} className="relative flex items-center gap-1">
              <button
                type="button"
                onClick={() => setPoiFilterOpen((open) => !open)}
                aria-expanded={poiFilterOpen}
                aria-haspopup="listbox"
                aria-label={t('poi.categoryFilterAria')}
                className={`inline-flex h-[30px] max-w-[216px] items-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold shadow-md transition ${
                  poiCategory !== 'all'
                    ? 'bg-slate-900 text-white'
                    : 'bg-white/95 text-slate-700 ring-1 ring-slate-900/10 hover:bg-white hover:text-slate-950'
                }`}
              >
                <Filter className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{t('poi.filterButtonLabel', { label: activePoiLabel })}</span>
                <span className="shrink-0 tabular-nums opacity-75">{activePoiCount}</span>
                <ChevronDown
                  className={`h-3 w-3 shrink-0 transition-transform ${poiFilterOpen ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>
              {poiCategory !== 'all' ? (
                <button
                  type="button"
                  onClick={() => {
                    setPoiCategory('all');
                    setPoiFilterOpen(false);
                  }}
                  aria-label={t('poi.clearFilterAria')}
                  className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-white/95 text-slate-600 shadow-md ring-1 ring-slate-900/10 transition hover:bg-slate-100 hover:text-slate-900"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
              {poiFilterOpen ? (
                <div
                  role="listbox"
                  aria-label={t('poi.categoryFilterAria')}
                  className="absolute right-0 top-[calc(100%+6px)] z-20 w-[228px] max-w-[calc(100vw-24px)] overflow-hidden rounded-xl bg-white/95 p-1 shadow-xl ring-1 ring-slate-900/10 backdrop-blur"
                >
                  <button
                    type="button"
                    role="option"
                    aria-selected={poiCategory === 'all'}
                    onClick={() => {
                      setPoiCategory('all');
                      setPoiFilterOpen(false);
                    }}
                    className={`flex min-h-[34px] w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-semibold transition ${
                      poiCategory === 'all' ? 'bg-slate-100 text-slate-900' : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="h-2 w-2 shrink-0 rounded-full bg-slate-400" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{t('poi.allCategories')}</span>
                    <span className="shrink-0 tabular-nums text-[11px] text-slate-500">{candidatePois.length}</span>
                    {poiCategory === 'all' ? <Check className="h-3.5 w-3.5 shrink-0 text-brand-600" /> : null}
                  </button>
                  {visiblePoiCategories.map((category) => {
                    const active = poiCategory === category;
                    return (
                      <button
                        key={category}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => {
                          setPoiCategory(category);
                          setPoiFilterOpen(false);
                        }}
                        className={`flex min-h-[34px] w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-semibold transition ${
                          active ? 'bg-slate-100 text-slate-900' : 'text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: POI_ACCENT[category] ?? '#64748B' }}
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1 truncate">{categoryLabel(category)}</span>
                        <span className="shrink-0 tabular-nums text-[11px] text-slate-500">
                          {poiCounts[category] ?? 0}
                        </span>
                        {active ? <Check className="h-3.5 w-3.5 shrink-0 text-brand-600" /> : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
          ) : null}
            </div>
          </>
        )}

        <div
          data-tour="map-controls"
          className={`absolute ${
            runnerVisible
              ? 'bottom-[11rem]'
              : mobileFullscreen
                ? 'bottom-5'
                : hasMobileDayBar
                  ? 'bottom-[13.5rem]'
                  : 'bottom-[10.5rem]'
          } left-3 z-[1000] flex flex-col gap-2 transition-opacity duration-150 md:bottom-4 md:left-auto md:right-3 ${
            hideBottomControls ? 'pointer-events-none opacity-0' : 'pointer-events-auto'
          }`}
        >
          <div className="flex flex-col overflow-hidden rounded-xl bg-white/95 shadow-lg ring-1 ring-slate-900/10 backdrop-blur">
            <button
              type="button"
              onClick={() => {
                if (onToggleGps) {
                  onToggleGps();
                  return;
                }
                locateMe();
              }}
              disabled={onToggleGps ? false : locatingUser}
              title={gpsTooltip}
              aria-label={gpsTooltip}
              aria-pressed={effectiveGpsMode !== 'idle'}
              className={`flex h-9 w-9 items-center justify-center transition ${gpsButtonTone}`}
            >
              {effectiveGpsMode === 'locating' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <LocateFixed className="h-4 w-4" />
              )}
            </button>
            {base ? (
              <>
                <span className="h-px bg-slate-200" />
                <button
                  type="button"
                  onClick={goToBase}
                  title={t('map.goToBase')}
                  aria-label={t('map.goToBase')}
                  className="flex h-9 w-9 items-center justify-center text-slate-600 transition hover:bg-teal-50 hover:text-teal-700"
                >
                  <Home className="h-4 w-4" />
                </button>
              </>
            ) : null}
          </div>

          <div className="flex flex-col overflow-hidden rounded-xl bg-white/95 shadow-lg ring-1 ring-slate-900/10 backdrop-blur">
            <button
              type="button"
              onClick={() => mapRef.current?.zoomIn()}
              title={t('map.zoomIn')}
              aria-label={t('map.zoomIn')}
              className="flex h-9 w-9 items-center justify-center text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
            >
              <Plus className="h-4 w-4" />
            </button>
            <span className="h-px bg-slate-200" />
            <button
              type="button"
              onClick={() => mapRef.current?.zoomOut()}
              title={t('map.zoomOut')}
              aria-label={t('map.zoomOut')}
              className="flex h-9 w-9 items-center justify-center text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
            >
              <Minus className="h-4 w-4" />
            </button>
            <span className="h-px bg-slate-200" />
            <button
              type="button"
              onClick={fitAll}
              title={t('map.fitAll')}
              aria-label={t('map.fitAll')}
              className="flex h-9 w-9 items-center justify-center text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
            >
              <Maximize2 className="h-4 w-4" />
            </button>
          </div>

          <div
            className={`${
              isMapRotated ? 'flex' : 'hidden md:flex'
            } flex-col overflow-hidden rounded-xl bg-white/95 shadow-lg ring-1 ring-slate-900/10 backdrop-blur`}
          >
            <button
              type="button"
              onClick={() => resetMapNorth(mapRef.current)}
              title={isMapRotated ? t('map.resetNorth') : t('map.compassHint')}
              aria-label={t('map.resetNorth')}
              className={`flex h-9 w-9 items-center justify-center transition ${
                isMapRotated
                  ? 'text-rose-600 hover:bg-rose-50'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <svg
                viewBox="0 0 24 24"
                className="h-4 w-4 transition-transform duration-150"
                style={{ transform: `rotate(${-mapBearing}deg)` }}
                aria-hidden="true"
              >
                <polygon points="12,3 15,12 9,12" fill="currentColor" className="text-rose-500" />
                <polygon points="12,21 15,12 9,12" fill="currentColor" className="text-slate-300" />
              </svg>
            </button>
            <div className="hidden md:flex flex-col">
              <span className="h-px bg-slate-200" />
              <div className="flex">
                <button
                  type="button"
                  onClick={() => setMapBearing(mapRef.current, mapBearing - 30, true)}
                  title={t('map.rotateLeft')}
                  aria-label={t('map.rotateLeft')}
                  className="flex h-7 w-[18px] items-center justify-center text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
                >
                  <RotateCcw className="h-3 w-3" />
                </button>
                <span className="w-px bg-slate-200" />
                <button
                  type="button"
                  onClick={() => setMapBearing(mapRef.current, mapBearing + 30, true)}
                  title={t('map.rotateRight')}
                  aria-label={t('map.rotateRight')}
                  className="flex h-7 w-[17px] items-center justify-center text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
                >
                  <RotateCw className="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {tripRunner && runnerVisible ? (
          <div className="hidden md:block">
            <TripRunnerBar runner={tripRunner} variant="desktop" />
          </div>
        ) : null}

        {pickMode ? (
          <div className="pointer-events-auto absolute inset-x-0 bottom-5 z-[1010] flex justify-center px-3 md:inset-x-auto md:bottom-auto md:left-1/2 md:top-4 md:-translate-x-1/2 md:px-0">
            <div className="w-full max-w-md rounded-2xl bg-white/95 p-3 shadow-xl ring-1 ring-slate-900/10 backdrop-blur">
              <p className="text-center text-xs font-semibold text-slate-700">
                {pickMode === 'base' ? t('mapPicker.bannerBase') : t('mapPicker.bannerSpot')}
              </p>
              {draftPick ? (
                <p className="mt-1 text-center text-[11px] font-medium tabular-nums text-slate-500">
                  {draftPick.lat.toFixed(6)}, {draftPick.lng.toFixed(6)}
                </p>
              ) : null}
              <div className="mt-2 flex items-center justify-center gap-2">
                <button
                  type="button"
                  disabled={draftPick === null}
                  onClick={() => {
                    if (draftPick) {
                      onConfirmPick?.(draftPick);
                    }
                  }}
                  className="inline-flex items-center justify-center rounded-xl bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60"
                >
                  {t('mapPicker.confirm')}
                </button>
                <button
                  type="button"
                  onClick={() => onCancelPick?.()}
                  className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  {t('mapPicker.cancel')}
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- helpers */

function buildPolylinePositions(
  route: RoutePlan | null,
  base: GeoPoint | null,
  orderedSpots: readonly Spot[],
): L.LatLngTuple[] {
  if (route && route.geometry.length >= 2) {
    return route.geometry.map(([lat, lng]) => [lat, lng] as L.LatLngTuple);
  }
  const points: L.LatLngTuple[] = [];
  if (base) {
    points.push([base.lat, base.lng]);
  }
  for (const spot of orderedSpots) {
    points.push([spot.lat, spot.lng]);
  }
  return points;
}

/** `2.4 km · 12 min` caption reused by the sidebar and the mobile sheet. */
export function routeCaption(route: RoutePlan | null): string {
  if (!route) {
    return i18n.t('format.noRoute');
  }
  return `${formatKm(route.totalDistanceKm)} · ${formatDuration(route.totalDurationMin)}`;
}

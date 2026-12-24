import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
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
  Route,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  ClusteringAlgorithm,
  CORE_CLUSTER_KEY,
  MessageCode,
  OUTLIER_CLUSTER_KEY,
  POI_MIN_ZOOM,
  SpotCategory,
  UNSCHEDULED_DAY_KEY,
  bearingDeg,
  buildGoogleMapsSpotUrl,
  circularMeanBearingDeg,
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
import { clusterFocusPoints } from '../lib/mapFocus';
import {
  DEFAULT_CENTER_LNGLAT,
  DEFAULT_ZOOM_MAPLIBRE,
  EMPTY_LINE_COLLECTION,
  EMPTY_POLYGON_COLLECTION,
  VECTOR_STYLE_URL,
  attachVectorFallback,
  buildCirclePolygon,
  buildRouteFeatureCollection,
  buildSectorPolygon,
  getMapBearing,
  isMapReady,
  leafletZoomToMapLibre,
  maplibregl,
  normalizeBearingDeg,
  resetMapNorth,
  setMapBearing,
  signedBearingOffsetDeg,
  toLngLat,
  toMapLibrePadding,
  transformCalmVectorStyle,
  tuplesToLngLatBounds,
  type PolygonFeature,
  type RouteSegmentInput,
} from '../lib/maplibre';
import {
  clampPoiBbox,
  filterExistingPois,
  findNearestCluster,
  loadPoisWithFallback,
  type PoiBounds,
} from '../lib/poi';
import { buildClusterLegSegments, resolveSpotRouteFocus } from '../lib/routeSegments';
import { formatDayChipLabel } from './DayFilterBar';
import { OpeningHoursBadge } from './OpeningHoursBadge';
import { TripRunnerBar } from './TripRunnerBar';

/** Corner radius overlay stays visible for this long after a settings change. */
const CORRIDOR_OVERLAY_MS = 2800;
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

function googleMapsSpotUrl(spot: Spot): string {
  return buildGoogleMapsSpotUrl(spot);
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

/* ----------------------------------------------------------- DOM markers */

function createBaseMarkerEl(title: string): HTMLDivElement {
  const color = baseTone().color;
  const wrapper = document.createElement('div');
  wrapper.className = 'map-pin';
  wrapper.title = title;
  wrapper.style.cursor = 'pointer';
  const inner = document.createElement('div');
  inner.className = 'map-pin__base';
  inner.style.background = color;
  inner.innerHTML =
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" ' +
    'stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-6h6v6"/></svg>';
  wrapper.appendChild(inner);
  return wrapper;
}

function createSpotMarkerEl(
  order: number,
  color: string,
  visited: boolean,
  selected: boolean,
): HTMLDivElement {
  const wrapper = document.createElement('div');
  wrapper.className = 'map-pin';
  wrapper.style.cursor = 'pointer';
  const inner = document.createElement('div');
  inner.className =
    `map-pin__spot${visited ? ' map-pin__spot--visited' : ''}` +
    `${selected ? ' map-pin__spot--selected' : ''}`;
  inner.style.background = color;
  inner.textContent = String(order);
  wrapper.appendChild(inner);
  return wrapper;
}

function updateSpotMarkerEl(
  el: HTMLElement,
  order: number,
  color: string,
  visited: boolean,
  selected: boolean,
  opacity: number,
  zIndex: number,
): void {
  el.style.zIndex = String(zIndex);
  el.style.opacity = String(opacity);
  const inner = el.firstElementChild as HTMLElement | null;
  if (!inner) {
    return;
  }
  inner.className =
    `map-pin__spot${visited ? ' map-pin__spot--visited' : ''}` +
    `${selected ? ' map-pin__spot--selected' : ''}`;
  inner.style.background = color;
  const label = String(order);
  if (inner.textContent !== label) {
    inner.textContent = label;
  }
}

function createPoiMarkerEl(category: string, name: string): HTMLDivElement {
  const svg = POI_SVG[category] ?? POI_SVG.other ?? '';
  const color = poiAccent(category);
  const wrapper = document.createElement('div');
  wrapper.className = 'map-pin';
  wrapper.title = name;
  wrapper.style.cursor = 'pointer';
  wrapper.style.zIndex = '100';
  const inner = document.createElement('div');
  inner.className = 'map-pin__poi';
  inner.style.background = color;
  inner.innerHTML =
    '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" ' +
    'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    `${svg}</svg>`;
  wrapper.appendChild(inner);
  return wrapper;
}

function createGpsMarkerEl(title: string): HTMLDivElement {
  const wrapper = document.createElement('div');
  wrapper.className = 'map-pin';
  wrapper.title = title;
  const dot = document.createElement('div');
  dot.className = 'map-pin__gps';
  wrapper.appendChild(dot);
  return wrapper;
}

function createNavPuckEl(title: string): HTMLDivElement {
  const wrapper = document.createElement('div');
  wrapper.className = 'map-pin';
  wrapper.title = title;
  const puck = document.createElement('div');
  puck.className = 'map-pin__nav-puck';
  puck.innerHTML =
    '<svg class="map-pin__nav-puck__arrow" viewBox="0 0 24 24" fill="currentColor">' +
    '<path d="M12 2L4.5 20.29l.71.71L12 18l6.79 3 .71-.71z"/></svg>';
  wrapper.appendChild(puck);
  return wrapper;
}

function applyNavPuckRotation(
  el: HTMLElement,
  headingDeg: number | null,
  bearingDeg: number,
): void {
  const arrow = el.querySelector<SVGElement>('.map-pin__nav-puck__arrow');
  if (arrow) {
    arrow.style.transform = `rotate(${normalizeBearingDeg((headingDeg ?? 0) - bearingDeg)}deg)`;
  }
}

function createDraftPickEl(): HTMLDivElement {
  const wrapper = document.createElement('div');
  wrapper.className = 'map-pin';
  wrapper.style.zIndex = '1000';
  const dot = document.createElement('div');
  dot.className = 'map-pin__draft';
  wrapper.appendChild(dot);
  return wrapper;
}

/* ---------------------------------------------------------------- types */

interface PoiViewport {
  zoom: number;
  bounds: PoiBounds;
}

type ActivePopup =
  | { kind: 'base' }
  | { kind: 'spot'; spot: Spot; clusterKey: string }
  | { kind: 'poi'; poi: MapPoi };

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

function buildPolylinePositions(
  route: RoutePlan | null,
  base: GeoPoint | null,
  orderedSpots: readonly Spot[],
): [number, number][] {
  if (route && route.geometry.length >= 2) {
    return route.geometry.map(([lat, lng]) => [lat, lng] as [number, number]);
  }
  const points: [number, number][] = [];
  if (base) {
    points.push([base.lat, base.lng]);
  }
  for (const spot of orderedSpots) {
    points.push([spot.lat, spot.lng]);
  }
  return points;
}

function fitBoundsSafe(
  map: maplibregl.Map,
  points: readonly (readonly [number, number])[],
  mobileBottomInset: boolean,
  mobileSheetOpen: boolean,
  hasDayBar: boolean,
  options: { animate: boolean; duration?: number; maxZoom?: number },
): void {
  if (!isMapReady(map) || points.length === 0) {
    return;
  }
  if (points.length === 1) {
    const [lat, lng] = points[0]!;
    const targetZoom = leafletZoomToMapLibre(14);
    if (options.animate) {
      map.flyTo({ center: [lng, lat], zoom: targetZoom, duration: options.duration ?? 450 });
    } else {
      map.jumpTo({ center: [lng, lat], zoom: targetZoom });
    }
    return;
  }
  const bounds = tuplesToLngLatBounds(points);
  if (!bounds) {
    return;
  }
  const container = map.getContainer();
  const padding = toMapLibrePadding(
    container.clientHeight,
    mobileBottomInset,
    mobileSheetOpen,
    hasDayBar,
  );
  const innerW = container.clientWidth - (Number(padding.left) || 0) - (Number(padding.right) || 0);
  const innerH = container.clientHeight - (Number(padding.top) || 0) - (Number(padding.bottom) || 0);
  if (innerW <= 16 || innerH <= 16) {
    map.fitBounds(bounds, {
      padding: 24,
      maxZoom: options.maxZoom ?? leafletZoomToMapLibre(14),
      animate: false,
    });
    return;
  }
  if (options.animate) {
    map.fitBounds(bounds, {
      padding,
      ...(options.maxZoom !== undefined ? { maxZoom: options.maxZoom } : {}),
      duration: options.duration ?? 450,
    });
  } else {
    map.fitBounds(bounds, {
      padding,
      ...(options.maxZoom !== undefined ? { maxZoom: options.maxZoom } : {}),
      animate: false,
    });
  }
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

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const popupContainerRef = useRef<HTMLDivElement | null>(null);
  const baseMarkerRef = useRef<maplibregl.Marker | null>(null);
  const spotMarkersRef = useRef(
    new Map<string, { marker: maplibregl.Marker; clusterKey: string }>(),
  );
  const poiMarkersRef = useRef(new Map<string, maplibregl.Marker>());
  const draftMarkerRef = useRef<maplibregl.Marker | null>(null);
  const gpsMarkerRef = useRef<maplibregl.Marker | null>(null);
  const gpsMarkerKindRef = useRef<'dot' | 'puck' | null>(null);
  const gpsFrameRef = useRef<number | null>(null);
  const gpsCurrentRef = useRef<{ lat: number; lng: number; radius: number } | null>(null);
  const gpsLastFixAtRef = useRef<number | null>(null);
  const replacingPopupRef = useRef(false);
  const activePopupRef = useRef<ActivePopup | null>(null);

  const [styleVersion, setStyleVersion] = useState(0);
  const [showBase, setShowBase] = useState(true);
  const [mapBearing, setMapBearingState] = useState(0);
  const [activePopup, setActivePopup] = useState<ActivePopup | null>(null);
  activePopupRef.current = activePopup;

  const isMapRotated = Math.abs(signedBearingOffsetDeg(mapBearing)) > 0.5;

  // Refs for latest callbacks inside native MapLibre listeners.
  const pickModeRef = useRef(pickMode);
  pickModeRef.current = pickMode;
  const onSelectClusterRef = useRef(onSelectCluster);
  onSelectClusterRef.current = onSelectCluster;
  const onClearFocusClusterRef = useRef(onClearFocusCluster);
  onClearFocusClusterRef.current = onClearFocusCluster;
  const onSelectSpotRef = useRef(onSelectSpot);
  onSelectSpotRef.current = onSelectSpot;
  const onClearSpotIfSelectedRef = useRef(onClearSpotIfSelected);
  onClearSpotIfSelectedRef.current = onClearSpotIfSelected;
  const onReleaseFollowRef = useRef(onReleaseFollow);
  onReleaseFollowRef.current = onReleaseFollow;

  if (popupContainerRef.current === null && typeof document !== 'undefined') {
    popupContainerRef.current = document.createElement('div');
  }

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

  /* ------------------------------------------------------------ poi explorer */
  const [exploreEnabled, setExploreEnabled] = useState(false);
  const exploreEnabledRef = useRef(exploreEnabled);
  exploreEnabledRef.current = exploreEnabled;
  const [poiViewport, setPoiViewport] = useState<PoiViewport | null>(null);
  const [availablePois, setAvailablePois] = useState<MapPoi[]>([]);
  const [poiLoading, setPoiLoading] = useState(false);
  const [poiFetched, setPoiFetched] = useState(false);
  const [poiError, setPoiError] = useState<string | null>(null);
  const [poiCategory, setPoiCategory] = useState('all');
  const [addingPoiId, setAddingPoiId] = useState<string | null>(null);
  const [poiFilterOpen, setPoiFilterOpen] = useState(false);
  const poiFilterRef = useRef<HTMLDivElement | null>(null);

  const closePopup = useCallback((notifyClear = false): void => {
    const prev = activePopupRef.current;
    popupRef.current?.remove();
    activePopupRef.current = null;
    setActivePopup(null);
    if (notifyClear && prev?.kind === 'spot') {
      onClearSpotIfSelectedRef.current?.(prev.spot.id);
    }
  }, []);

  const openPopupAt = useCallback((lngLat: [number, number], content: ActivePopup): void => {
    const map = mapRef.current;
    const container = popupContainerRef.current;
    if (!map || !container) {
      return;
    }
    replacingPopupRef.current = true;
    popupRef.current?.remove();
    const popup = new maplibregl.Popup({
      closeButton: false,
      maxWidth: '280px',
      offset: 18,
      className: 'map-popup',
    });
    popupRef.current = popup;
    popup.setLngLat(lngLat).setDOMContent(container).addTo(map);
    activePopupRef.current = content;
    setActivePopup(content);
    replacingPopupRef.current = false;
    popup.on('close', () => {
      if (replacingPopupRef.current) {
        return;
      }
      const closed = activePopupRef.current;
      activePopupRef.current = null;
      setActivePopup(null);
      if (closed?.kind === 'spot') {
        onClearSpotIfSelectedRef.current?.(closed.spot.id);
      }
    });
  }, []);

  const reportPoiViewport = useCallback((map: maplibregl.Map): void => {
    if (!exploreEnabledRef.current || activePopupRef.current?.kind === 'poi') {
      return;
    }
    if (!isMapReady(map)) {
      return;
    }
    const bounds = map.getBounds();
    setPoiViewport({
      zoom: map.getZoom() + 1,
      bounds: {
        south: bounds.getSouth(),
        west: bounds.getWest(),
        north: bounds.getNorth(),
        east: bounds.getEast(),
      },
    });
  }, []);

  // Initialize native MapLibre GL map (OpenFreeMap Liberty + OSM raster fallback).
  const pendingFitRef = useRef(false);
  const pendingFocusSpotRef = useRef(false);
  const pendingFocusClusterRef = useRef(false);
  const pendingDayFitRef = useRef<[number, number][] | null>(null);
  const runPendingResizeRef = useRef<() => void>(() => {});

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const map = new maplibregl.Map({
      container,
      style: VECTOR_STYLE_URL,
      transformStyle: transformCalmVectorStyle,
      center: DEFAULT_CENTER_LNGLAT,
      zoom: DEFAULT_ZOOM_MAPLIBRE,
      maxZoom: 19,
      dragRotate: true,
      touchZoomRotate: true,
      pitchWithRotate: false,
      touchPitch: false,
      maxPitch: 60,
      attributionControl: false,
    });
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
    mapRef.current = map;

    const detachStyleFallback = attachVectorFallback(map, () => {
      setStyleVersion((v) => v + 1);
    });

    const onRotate = (): void => {
      setMapBearingState(getMapBearing(map));
    };

    const onDragStart = (
      event: maplibregl.MapLibreEvent<MouseEvent | TouchEvent | WheelEvent | undefined>,
    ): void => {
      if (!event.originalEvent) {
        return;
      }
      onReleaseFollowRef.current?.();
    };

    const onCanvasClick = (event: maplibregl.MapMouseEvent): void => {
      if (pickModeRef.current) {
        setDraftPick({
          lat: roundTo(event.lngLat.lat, 6),
          lng: roundTo(event.lngLat.lng, 6),
        });
        return;
      }
      const target =
        event.originalEvent.target instanceof Element ? event.originalEvent.target : null;
      if (target?.closest('.map-pin, .maplibregl-popup')) {
        return;
      }
      onSelectClusterRef.current?.(null);
      onClearFocusClusterRef.current?.();
    };

    const onMoveEnd = (): void => {
      reportPoiViewport(map);
    };

    const onResize = (): void => {
      runPendingResizeRef.current();
    };

    map.on('rotate', onRotate);
    map.on('dragstart', onDragStart);
    map.on('click', onCanvasClick);
    map.on('moveend', onMoveEnd);
    map.on('resize', onResize);

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            map.resize();
          })
        : null;
    resizeObserver?.observe(container);

    const spotMarkers = spotMarkersRef.current;
    const poiMarkers = poiMarkersRef.current;

    return () => {
      detachStyleFallback();
      resizeObserver?.disconnect();
      if (gpsFrameRef.current !== null) {
        window.cancelAnimationFrame(gpsFrameRef.current);
        gpsFrameRef.current = null;
      }
      gpsMarkerRef.current?.remove();
      gpsMarkerRef.current = null;
      gpsMarkerKindRef.current = null;
      gpsCurrentRef.current = null;
      gpsLastFixAtRef.current = null;
      draftMarkerRef.current?.remove();
      draftMarkerRef.current = null;
      baseMarkerRef.current?.remove();
      baseMarkerRef.current = null;
      popupRef.current?.remove();
      popupRef.current = null;
      for (const entry of spotMarkers.values()) {
        entry.marker.remove();
      }
      spotMarkers.clear();
      for (const marker of poiMarkers.values()) {
        marker.remove();
      }
      poiMarkers.clear();
      map.remove();
      mapRef.current = null;
    };
  }, [reportPoiViewport]);

  // Trigger initial POI viewport capture whenever Explore turns on.
  useEffect(() => {
    const map = mapRef.current;
    if (exploreEnabled && map) {
      reportPoiViewport(map);
    }
  }, [exploreEnabled, reportPoiViewport]);

  const locateMe = useCallback(() => {
    setLocatingUser(true);
    requestCurrentLocation()
      .then((location) => {
        setInternalUserLocation(location);
        onUserLocationChange?.(location);
        const map = mapRef.current;
        if (map && isMapReady(map)) {
          map.flyTo({
            center: toLngLat(location),
            zoom: Math.max(map.getZoom(), leafletZoomToMapLibre(15)),
            duration: 450,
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
    if (!map || !isMapReady(map)) {
      return;
    }
    map.stop();
    const targetLngLat = toLngLat(base);
    const currentZoom = map.getZoom();
    const targetZoom = Math.max(currentZoom, leafletZoomToMapLibre(15));
    const currentPt = map.project(map.getCenter());
    const targetPt = map.project(targetLngLat);
    const distPx = Math.hypot(currentPt.x - targetPt.x, currentPt.y - targetPt.y);
    if (distPx < 4 && Math.abs(currentZoom - targetZoom) < 0.01) {
      return;
    }
    map.easeTo({
      center: targetLngLat,
      zoom: targetZoom,
      duration: Math.abs(currentZoom - targetZoom) < 0.01 ? 350 : 450,
    });
  }, [base, onReleaseFollow]);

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
      closePopup(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedSpotId, pickMode, closePopup]);

  const isCorridor = settings.algorithm === ClusteringAlgorithm.CORRIDOR;
  const hasMobileDayBar = planner.tripDays.days.length > 0;
  const runnerActiveSpot = tripRunner?.status === 'active' ? tripRunner.activeSpot : null;
  const runnerActive = runnerActiveSpot !== null;
  const runnerVisible = tripRunner !== undefined && tripRunner.status !== 'idle';
  const navCameraMode = tripRunner?.navCameraMode ?? 'follow3d';
  const navOrientation = tripRunner?.navOrientation ?? 'heading';
  const navHeadingDeg = tripRunner?.headingDeg ?? null;
  const navHeadingDegRef = useRef<number | null>(navHeadingDeg);
  navHeadingDegRef.current = navHeadingDeg;

  const preNavCameraRef = useRef<{
    center: [number, number];
    zoom: number;
    bearing: number;
    pitch: number;
  } | null>(null);
  const wasRunnerVisibleRef = useRef(false);
  const baseRef = useRef(base);
  baseRef.current = base;

  useEffect(() => {
    const map = mapRef.current;
    const wasVisible = wasRunnerVisibleRef.current;
    wasRunnerVisibleRef.current = runnerVisible;
    if (!map || !isMapReady(map)) {
      return;
    }
    if (!wasVisible && runnerVisible) {
      const center = map.getCenter();
      preNavCameraRef.current = {
        center: [center.lng, center.lat],
        zoom: map.getZoom(),
        bearing: map.getBearing(),
        pitch: map.getPitch(),
      };
      return;
    }
    if (wasVisible && !runnerVisible) {
      const snap = preNavCameraRef.current;
      preNavCameraRef.current = null;
      map.stop();
      if (snap) {
        map.easeTo({
          center: snap.center,
          zoom: snap.zoom,
          bearing: 0,
          pitch: 0,
          offset: [0, 0],
          duration: 450,
        });
      } else {
        map.easeTo({ bearing: 0, pitch: 0, offset: [0, 0], duration: 450 });
      }
    }
  }, [runnerVisible]);

  const liveRunnerRoute = useMemo<{
    positions: [number, number][];
    isRoad: boolean;
  } | null>(() => {
    if (!runnerActiveSpot || !userLocation) {
      return null;
    }
    const route = tripRunner?.route ?? null;
    if (route && route.source === 'osrm' && route.geometry.length >= 2) {
      return {
        positions: route.geometry.map(([lat, lng]) => [lat, lng] as [number, number]),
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

  const dimmed = useCallback(
    (clusterKey: string): boolean => {
      const effectiveHighlightedClusterKey = spotFocus?.clusterKey ?? highlightedClusterKey;
      return effectiveHighlightedClusterKey !== null && effectiveHighlightedClusterKey !== clusterKey;
    },
    [spotFocus, highlightedClusterKey],
  );

  /* --------------------------------------------------- smooth 60fps GPS layer */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) {
      return;
    }
    const cancelFrame = (): void => {
      if (gpsFrameRef.current !== null) {
        window.cancelAnimationFrame(gpsFrameRef.current);
        gpsFrameRef.current = null;
      }
    };
    const updateAccuracySource = (lat: number, lng: number, radiusM: number): void => {
      const source = map.getSource('gps-accuracy-source') as maplibregl.GeoJSONSource | undefined;
      if (!source) {
        return;
      }
      source.setData({
        type: 'FeatureCollection',
        features: [
          buildCirclePolygon(
            { lat, lng },
            radiusM,
            {
              color: '#3B82F6',
              fillOpacity: 0.14,
              strokeOpacity: 0.85,
              strokeWidth: 1,
              dashed: false,
            },
            36,
          ),
        ],
      });
    };

    if (!userLocation) {
      cancelFrame();
      gpsMarkerRef.current?.remove();
      gpsMarkerRef.current = null;
      gpsMarkerKindRef.current = null;
      gpsCurrentRef.current = null;
      gpsLastFixAtRef.current = null;
      const source = map.getSource('gps-accuracy-source') as maplibregl.GeoJSONSource | undefined;
      source?.setData(EMPTY_POLYGON_COLLECTION);
      return;
    }

    const now = performance.now();
    const dtMs = gpsLastFixAtRef.current !== null ? now - gpsLastFixAtRef.current : 850;
    const durationMs = Math.min(1200, Math.max(420, dtMs * 0.92));
    gpsLastFixAtRef.current = now;

    const targetLat = userLocation.lat;
    const targetLng = userLocation.lng;
    const targetRadius = accuracyRadius ?? 20;
    const zIndex = runnerActive ? 560 : 450;
    const desiredKind: 'dot' | 'puck' = runnerActive ? 'puck' : 'dot';

    if (gpsMarkerRef.current && gpsMarkerKindRef.current !== desiredKind) {
      cancelFrame();
      const currentLngLat = gpsMarkerRef.current.getLngLat();
      gpsMarkerRef.current.remove();
      gpsMarkerRef.current = null;
      gpsMarkerKindRef.current = null;
      const nextEl =
        desiredKind === 'puck'
          ? createNavPuckEl(t('map.youAreHere'))
          : createGpsMarkerEl(t('map.youAreHere'));
      nextEl.style.zIndex = String(zIndex);
      gpsMarkerRef.current = new maplibregl.Marker({ element: nextEl, anchor: 'center' })
        .setLngLat([currentLngLat.lng, currentLngLat.lat])
        .addTo(map);
      gpsMarkerKindRef.current = desiredKind;
    }

    if (!gpsMarkerRef.current) {
      const el =
        desiredKind === 'puck'
          ? createNavPuckEl(t('map.youAreHere'))
          : createGpsMarkerEl(t('map.youAreHere'));
      el.style.zIndex = String(zIndex);
      if (desiredKind === 'puck') {
        applyNavPuckRotation(el, navHeadingDegRef.current, getMapBearing(map));
      }
      gpsMarkerRef.current = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([targetLng, targetLat])
        .addTo(map);
      gpsMarkerKindRef.current = desiredKind;
      gpsCurrentRef.current = { lat: targetLat, lng: targetLng, radius: targetRadius };
      updateAccuracySource(targetLat, targetLng, targetRadius);
      return;
    }

    const el = gpsMarkerRef.current.getElement();
    el.style.zIndex = String(zIndex);
    el.title = t('map.youAreHere');
    if (desiredKind === 'puck') {
      applyNavPuckRotation(el, navHeadingDegRef.current, getMapBearing(map));
    }

    const start = gpsCurrentRef.current ?? { lat: targetLat, lng: targetLng, radius: targetRadius };
    const distKm = haversineKm(
      { lat: start.lat, lng: start.lng },
      { lat: targetLat, lng: targetLng },
    );
    if (distKm > GPS_SNAP_DISTANCE_KM) {
      cancelFrame();
      gpsMarkerRef.current.setLngLat([targetLng, targetLat]);
      gpsCurrentRef.current = { lat: targetLat, lng: targetLng, radius: targetRadius };
      updateAccuracySource(targetLat, targetLng, targetRadius);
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
      gpsMarkerRef.current?.setLngLat([lng, lat]);
      gpsCurrentRef.current = { lat, lng, radius };
      updateAccuracySource(lat, lng, radius);
      if (progress < 1) {
        gpsFrameRef.current = window.requestAnimationFrame(step);
      } else {
        gpsFrameRef.current = null;
      }
    };
    gpsFrameRef.current = window.requestAnimationFrame(step);
  }, [userLocation, accuracyRadius, runnerActive, styleVersion, t]);

  // Rotate the navigation puck immediately when heading or map bearing changes.
  useEffect(() => {
    const marker = gpsMarkerRef.current;
    if (!runnerActive || !marker) {
      return;
    }
    applyNavPuckRotation(marker.getElement(), navHeadingDeg, mapBearing);
  }, [runnerActive, navHeadingDeg, mapBearing]);

  /* --------------------------------------------------- GPS follow controller */
  const followLastSeqRef = useRef(-1);
  const followHasCenteredRef = useRef(false);
  const followLastCoordsRef = useRef<[number, number] | null>(null);
  const followLastPanAtRef = useRef(0);
  const followLastNavModeRef = useRef('');
  const navNoGpsFitSpotRef = useRef<string | null>(null);
  const followInsetRef = useRef({ mobileBottomInset, runnerVisible });
  followInsetRef.current = { mobileBottomInset, runnerVisible };

  useEffect(() => {
    const map = mapRef.current;
    if (!map) {
      return;
    }

    if (runnerActive) {
      if (navCameraMode === 'overview2d') {
        const points: [number, number][] = [];
        if (userLocation) {
          points.push([userLocation.lat, userLocation.lng]);
        }
        if (runnerActiveSpot) {
          points.push([runnerActiveSpot.lat, runnerActiveSpot.lng]);
        }
        const routeGeometry = tripRunner?.route?.geometry;
        if (routeGeometry && routeGeometry.length > 0) {
          for (const point of routeGeometry) {
            points.push([point[0], point[1]]);
          }
        }
        const bounds = tuplesToLngLatBounds(points);
        if (bounds && isMapReady(map)) {
          map.stop();
          map.fitBounds(bounds, {
            padding: { top: 112, bottom: 148, left: 48, right: 72 },
            maxZoom: 16,
            pitch: 0,
            bearing: 0,
            duration: 450,
          });
        }
        return;
      }

      if (!userLocation && runnerActiveSpot) {
        if (navNoGpsFitSpotRef.current !== runnerActiveSpot.id) {
          navNoGpsFitSpotRef.current = runnerActiveSpot.id;
          const points: [number, number][] = [];
          if (baseRef.current) {
            points.push([baseRef.current.lat, baseRef.current.lng]);
          }
          points.push([runnerActiveSpot.lat, runnerActiveSpot.lng]);
          const bounds = tuplesToLngLatBounds(points);
          if (bounds && isMapReady(map)) {
            map.stop();
            map.fitBounds(bounds, {
              padding: { top: 112, bottom: 148, left: 48, right: 72 },
              maxZoom: 15,
              pitch: 0,
              bearing: 0,
              duration: 450,
            });
          }
        }
        return;
      }

      if (effectiveGpsMode === 'following' && userLocation && isMapReady(map)) {
        navNoGpsFitSpotRef.current = null;
        const targetBearing =
          navOrientation === 'heading' ? normalizeBearingDeg(navHeadingDeg ?? 0) : 0;
        const yOffset = Math.round(map.getContainer().clientHeight * 0.22);
        const targetZoom = Math.max(map.getZoom(), 16.2);
        const navModeKey = `${navCameraMode}:${navOrientation}`;
        const explicitRecenter =
          gpsRecenterSeq !== followLastSeqRef.current ||
          !followHasCenteredRef.current ||
          followLastNavModeRef.current !== navModeKey;
        followLastNavModeRef.current = navModeKey;
        const targetLngLat: [number, number] = [userLocation.lng, userLocation.lat];

        if (explicitRecenter) {
          map.stop();
          map.easeTo({
            center: targetLngLat,
            zoom: targetZoom,
            pitch: 52,
            bearing: targetBearing,
            offset: [0, yOffset],
            duration: 550,
          });
          followLastSeqRef.current = gpsRecenterSeq;
          followHasCenteredRef.current = true;
          followLastCoordsRef.current = targetLngLat;
          followLastPanAtRef.current = performance.now();
          return;
        }

        const now = performance.now();
        const last = followLastCoordsRef.current;
        const moved =
          last === null || last[0] !== targetLngLat[0] || last[1] !== targetLngLat[1];
        const headingChanged =
          Math.abs(signedBearingOffsetDeg(targetBearing - map.getBearing())) >= 8;
        const pitchChanged = Math.abs(map.getPitch() - 52) >= 2;
        const currentPt = map.project(map.getCenter());
        const targetPt = map.project(targetLngLat);
        const distPx = Math.hypot(currentPt.x - targetPt.x, currentPt.y - targetPt.y - yOffset);
        if (
          (distPx >= 12 || headingChanged || pitchChanged) &&
          (now - followLastPanAtRef.current >= 650 || headingChanged || pitchChanged) &&
          (moved || headingChanged || pitchChanged)
        ) {
          map.easeTo({
            center: targetLngLat,
            zoom: targetZoom,
            pitch: 52,
            bearing: targetBearing,
            offset: [0, yOffset],
            duration: 650,
          });
          followLastCoordsRef.current = targetLngLat;
          followLastPanAtRef.current = now;
        }
        return;
      }
      return;
    }

    navNoGpsFitSpotRef.current = null;
    followLastNavModeRef.current = '';

    if (effectiveGpsMode !== 'following') {
      if (effectiveGpsMode === 'idle') {
        followHasCenteredRef.current = false;
        followLastSeqRef.current = -1;
        followLastCoordsRef.current = null;
        followLastPanAtRef.current = 0;
      }
      return;
    }
    if (!userLocation || !isMapReady(map)) {
      return;
    }
    const inset = followInsetRef.current;
    const isMobileInset =
      (inset.mobileBottomInset || inset.runnerVisible) && map.getContainer().clientWidth < 768;
    const yOffset = isMobileInset ? -80 : 0;
    const targetZoom = Math.max(map.getZoom(), leafletZoomToMapLibre(15));
    const targetLngLat: [number, number] = [userLocation.lng, userLocation.lat];
    const currentZoom = map.getZoom();
    const currentPt = map.project(map.getCenter());
    const targetPt = map.project(targetLngLat);
    const distPx = Math.hypot(currentPt.x - targetPt.x, currentPt.y - targetPt.y - yOffset);

    const explicitRecenter =
      gpsRecenterSeq !== followLastSeqRef.current || !followHasCenteredRef.current;
    if (explicitRecenter) {
      if (distPx >= 4 || Math.abs(currentZoom - targetZoom) >= 0.01) {
        map.stop();
        map.easeTo({
          center: targetLngLat,
          zoom: targetZoom,
          offset: [0, yOffset],
          duration: Math.abs(currentZoom - targetZoom) < 0.01 ? 350 : 450,
        });
      }
      followLastSeqRef.current = gpsRecenterSeq;
      followHasCenteredRef.current = true;
      followLastCoordsRef.current = targetLngLat;
      followLastPanAtRef.current = performance.now();
      return;
    }

    const now = performance.now();
    const last = followLastCoordsRef.current;
    const moved =
      last === null || last[0] !== targetLngLat[0] || last[1] !== targetLngLat[1];
    if (
      distPx >= FOLLOW_PASSIVE_DEADBAND_PX &&
      now - followLastPanAtRef.current >= FOLLOW_PASSIVE_COOLDOWN_MS &&
      moved
    ) {
      map.easeTo({
        center: targetLngLat,
        zoom: targetZoom,
        offset: [0, yOffset],
        duration: 800,
      });
      followLastCoordsRef.current = targetLngLat;
      followLastPanAtRef.current = now;
    }
  }, [
    effectiveGpsMode,
    userLocation,
    gpsRecenterSeq,
    runnerActive,
    runnerActiveSpot,
    navCameraMode,
    navOrientation,
    navHeadingDeg,
    tripRunner?.route,
  ]);

  /* ------------------------------------------------------------- POI fetching */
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
          address: poi.address ?? null,
          lat: poi.lat,
          lng: poi.lng,
          category: poi.category,
          notes: poi.address ?? '',
          openingHours: poi.openingHours ?? null,
          isCustomName: false,
          manualClusterId,
        });
        if (created) {
          closePopup(false);
        }
      } finally {
        setAddingPoiId(null);
      }
    },
    [planner, activeTrip, closePopup],
  );

  /* --------------------------------------------------- GeoJSON routes sync */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleVersion === 0) {
      return;
    }
    const source = map.getSource('routes-source') as maplibregl.GeoJSONSource | undefined;
    if (!source) {
      return;
    }
    if (routesLoading) {
      source.setData(EMPTY_LINE_COLLECTION);
      return;
    }

    const bgEntries: Array<{
      positions: [number, number][];
      color: string;
      isRoad: boolean;
      clusterKey: string;
    }> = [];
    let highlighted: RouteSegmentInput | null = null;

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
          if (isHighlighted) {
            highlighted = {
              positions: seg.positions,
              color: style.color,
              isRoad,
              runnerActive,
            };
          } else {
            bgEntries.push({
              positions: seg.positions,
              color: style.color,
              isRoad,
              clusterKey: cluster.key,
            });
          }
        }
      } else {
        const positions = buildPolylinePositions(route, base, ordered);
        if (positions.length >= 2) {
          bgEntries.push({
            positions,
            color: style.color,
            isRoad,
            clusterKey: cluster.key,
          });
        }
      }
    }

    const fadedBySpot = spotFocus !== null && highlighted !== null;
    const background: RouteSegmentInput[] = bgEntries.map((entry) => ({
      positions: entry.positions,
      color: entry.color,
      isRoad: entry.isRoad,
      runnerActive,
      fadedBySpot,
      fadedByCluster: !fadedBySpot && dimmed(entry.clusterKey),
    }));

    source.setData(buildRouteFeatureCollection(background, highlighted, liveRunnerRoute));
  }, [
    styleVersion,
    clusters,
    allClusters,
    routeOfCluster,
    orderedByCluster,
    base,
    routesLoading,
    spotFocus,
    runnerActive,
    liveRunnerRoute,
    dimmed,
  ]);

  /* --------------------------------------------------- GeoJSON guides sync */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleVersion === 0) {
      return;
    }
    const source = map.getSource('guides-source') as maplibregl.GeoJSONSource | undefined;
    if (!source) {
      return;
    }
    const features: PolygonFeature[] = [];

    if (overlayActive && base) {
      features.push(
        buildCirclePolygon(base, settings.coreRadiusKm * 1000, {
          color: '#7C3AED',
          fillOpacity: 0.06,
          strokeOpacity: 0.55,
          strokeWidth: 1.5,
          dashed: true,
        }),
      );
      for (const cluster of clusters) {
        if (
          cluster.key === CORE_CLUSTER_KEY ||
          cluster.key === OUTLIER_CLUSTER_KEY ||
          cluster.spotIds.length === 0
        ) {
          continue;
        }
        const points = cluster.spotIds
          .map((spotId) => spotById.get(spotId))
          .filter((spot): spot is Spot => spot !== undefined);
        if (points.length === 0) {
          continue;
        }
        const bearings = points.map((spot) => bearingDeg(base, { lat: spot.lat, lng: spot.lng }));
        const distances = points.map((spot) => haversineKm(base, { lat: spot.lat, lng: spot.lng }));
        const meanBearing = circularMeanBearingDeg(bearings);
        const outerRadiusKm = Math.max(Math.max(...distances) * 1.12, settings.coreRadiusKm + 2);
        const style = styleForClusterKey(cluster.key, allClusters);
        const isDimmed = dimmed(cluster.key);
        features.push(
          buildSectorPolygon(
            base,
            settings.coreRadiusKm,
            outerRadiusKm,
            meanBearing - settings.sectorDeg / 2,
            meanBearing + settings.sectorDeg / 2,
            {
              color: style.color,
              fillOpacity: isDimmed ? 0.03 : 0.1,
              strokeOpacity: isDimmed ? 0.18 : 0.75,
              strokeWidth: 1.25,
              dashed: true,
            },
          ),
        );
      }
    }

    if (overlayVisible && settings.algorithm === ClusteringAlgorithm.DBSCAN) {
      for (const cluster of clusters) {
        const color =
          cluster.key === OUTLIER_CLUSTER_KEY
            ? OUTLIER_COLOR
            : styleForClusterKey(cluster.key, allClusters).color;
        const ordered = orderedByCluster.get(cluster.key) ?? [];
        for (const spot of ordered) {
          features.push(
            buildCirclePolygon(spot, (settings.epsKm * 1000) / 2, {
              color,
              fillOpacity: 0.06,
              strokeOpacity: 0.5,
              strokeWidth: 1.25,
              dashed: true,
            }),
          );
        }
      }
    }

    source.setData({ type: 'FeatureCollection', features });
  }, [
    styleVersion,
    overlayActive,
    overlayVisible,
    base,
    clusters,
    allClusters,
    spotById,
    orderedByCluster,
    settings.algorithm,
    settings.coreRadiusKm,
    settings.epsKm,
    settings.sectorDeg,
    dimmed,
  ]);

  /* ------------------------------------------------------ Base marker sync */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) {
      return;
    }
    if (!base || !showBase) {
      baseMarkerRef.current?.remove();
      baseMarkerRef.current = null;
      return;
    }
    const title = activeTrip?.baseName ?? t('common.base');
    let marker = baseMarkerRef.current;
    if (!marker) {
      const el = createBaseMarkerEl(title);
      el.addEventListener('click', (event) => {
        event.stopPropagation();
        if (pickModeRef.current) {
          return;
        }
        openPopupAt(toLngLat(base), { kind: 'base' });
      });
      marker = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat(toLngLat(base))
        .addTo(map);
      baseMarkerRef.current = marker;
    } else {
      marker.setLngLat(toLngLat(base));
      marker.getElement().title = title;
    }
    const el = marker.getElement();
    el.style.opacity = String(
      runnerActive ? 0.3 : spotFocus ? (spotFocus.highlightBase ? 1 : 0.35) : 1,
    );
    el.style.zIndex = String(runnerActive ? 0 : spotFocus?.highlightBase ? 420 : 250);
  }, [base, showBase, activeTrip?.baseName, runnerActive, spotFocus, t, openPopupAt]);

  /* ------------------------------------------------- Draft pin-on-map sync */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) {
      return;
    }
    if (!pickMode || !draftPick) {
      draftMarkerRef.current?.remove();
      draftMarkerRef.current = null;
      return;
    }
    let marker = draftMarkerRef.current;
    if (!marker) {
      const el = createDraftPickEl();
      marker = new maplibregl.Marker({ element: el, anchor: 'center', draggable: true })
        .setLngLat(toLngLat(draftPick))
        .addTo(map);
      marker.on('dragend', () => {
        const lngLat = marker?.getLngLat();
        if (lngLat) {
          setDraftPick({ lat: roundTo(lngLat.lat, 6), lng: roundTo(lngLat.lng, 6) });
        }
      });
      draftMarkerRef.current = marker;
    } else {
      marker.setLngLat(toLngLat(draftPick));
    }
  }, [pickMode, draftPick]);

  /* ----------------------------------------------------- Spot markers sync */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) {
      return;
    }
    const existing = spotMarkersRef.current;
    const nextIds = new Set<string>();

    for (const cluster of clusters) {
      const style = styleForClusterKey(cluster.key, allClusters);
      const ordered = orderedByCluster.get(cluster.key) ?? [];
      const faded = dimmed(cluster.key);

      ordered.forEach((spot, index) => {
        nextIds.add(spot.id);
        const isSelected = spotFocus?.spotId === spot.id;
        const isVivid = spotFocus !== null ? spotFocus.vividSpotIds.has(spot.id) : !faded;
        const isRunnerTarget = runnerActiveSpot?.id === spot.id;
        const zIndex = runnerActive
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
                : 300 + index;
        const opacity = runnerActive
          ? isRunnerTarget
            ? 1
            : 0.32
          : spotFocus !== null
            ? isVivid
              ? 1
              : 0.32
            : faded
              ? 0.4
              : 1;

        const current = existing.get(spot.id);
        if (!current) {
          const el = createSpotMarkerEl(index + 1, style.color, spot.visited === true, isSelected);
          el.style.zIndex = String(zIndex);
          el.style.opacity = String(opacity);
          el.addEventListener('click', (event) => {
            event.stopPropagation();
            if (pickModeRef.current) {
              return;
            }
            if (onSelectSpotRef.current) {
              onSelectSpotRef.current(spot.id, cluster.key);
            } else {
              onSelectClusterRef.current?.(cluster.key);
            }
            openPopupAt(toLngLat(spot), { kind: 'spot', spot, clusterKey: cluster.key });
          });
          const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
            .setLngLat(toLngLat(spot))
            .addTo(map);
          existing.set(spot.id, { marker, clusterKey: cluster.key });
        } else {
          current.clusterKey = cluster.key;
          current.marker.setLngLat(toLngLat(spot));
          updateSpotMarkerEl(
            current.marker.getElement(),
            index + 1,
            style.color,
            spot.visited === true,
            isSelected,
            opacity,
            zIndex,
          );
        }
      });
    }

    for (const [spotId, entry] of existing.entries()) {
      if (!nextIds.has(spotId)) {
        entry.marker.remove();
        existing.delete(spotId);
      }
    }
  }, [
    clusters,
    allClusters,
    orderedByCluster,
    spotFocus,
    runnerActive,
    runnerActiveSpot,
    dimmed,
    openPopupAt,
  ]);

  /* ------------------------------------------------------ POI markers sync */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) {
      return;
    }
    const existing = poiMarkersRef.current;
    const nextIds = new Set<string>();

    for (const poi of visiblePois) {
      nextIds.add(poi.id);
      if (!existing.has(poi.id)) {
        const el = createPoiMarkerEl(poi.category, poi.name);
        el.addEventListener('click', (event) => {
          event.stopPropagation();
          if (pickModeRef.current) {
            return;
          }
          openPopupAt(toLngLat(poi), { kind: 'poi', poi });
        });
        const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
          .setLngLat(toLngLat(poi))
          .addTo(map);
        existing.set(poi.id, marker);
      }
    }

    for (const [poiId, marker] of existing.entries()) {
      if (!nextIds.has(poiId)) {
        marker.remove();
        existing.delete(poiId);
      }
    }
  }, [visiblePois, openPopupAt]);

  /* ---------------------------------------------------- viewport & fitting */
  const fitPoints = useMemo<[number, number][]>(() => {
    const points: [number, number][] = [];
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
  const focusClusterCoords = useMemo<[number, number][]>(() => {
    if (!focusCluster) {
      return [];
    }
    const cluster = clusters.find((candidate) => candidate.key === focusCluster.clusterKey);
    if (!cluster) {
      return [];
    }
    return clusterFocusPoints(cluster, orderedByCluster.get(cluster.key) ?? []);
  }, [focusCluster, clusters, orderedByCluster]);

  const fitPointsRef = useRef(fitPoints);
  fitPointsRef.current = fitPoints;
  const focusClusterCoordsRef = useRef(focusClusterCoords);
  focusClusterCoordsRef.current = focusClusterCoords;
  const mobileBottomInsetRef = useRef(mobileBottomInset);
  mobileBottomInsetRef.current = mobileBottomInset;
  const mobileSheetOpenRef = useRef(mobileSheetOpen);
  mobileSheetOpenRef.current = mobileSheetOpen;
  const mobileHasDayBarRef = useRef(hasMobileDayBar);
  mobileHasDayBarRef.current = hasMobileDayBar;
  const lastTripIdRef = useRef<string | null>(activeTrip?.id ?? null);
  const skipInitialFitRef = useRef(focusedSpot !== null || focusCluster !== null);

  const focusedSpotTargetRef = useRef<{ spot: Spot; clusterKey: string } | null>(null);
  focusedSpotTargetRef.current = focusedSpot
    ? {
        spot: focusedSpot,
        clusterKey:
          clusters.find((c) => c.spotIds.includes(focusedSpot.id))?.key ??
          allClusters[0]?.key ??
          '',
      }
    : null;

  const openSpotPopupAfterFly = useCallback(
    (map: maplibregl.Map, target: { spot: Spot; clusterKey: string }): (() => void) => {
      map.stop();
      map.flyTo({
        center: toLngLat(target.spot),
        zoom: Math.max(map.getZoom(), leafletZoomToMapLibre(16)),
        duration: 450,
      });
      let opened = false;
      const show = (): void => {
        if (opened) {
          return;
        }
        opened = true;
        openPopupAt(toLngLat(target.spot), {
          kind: 'spot',
          spot: target.spot,
          clusterKey: target.clusterKey,
        });
      };
      map.once('moveend', show);
      const timer = window.setTimeout(show, 520);
      return () => {
        map.off('moveend', show);
        window.clearTimeout(timer);
      };
    },
    [openPopupAt],
  );

  // Auto-fit when active trip / algorithm / spot count changes.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) {
      return;
    }
    const tripId = activeTrip?.id ?? null;
    const sameTrip = lastTripIdRef.current === tripId;
    lastTripIdRef.current = tripId;
    if (skipInitialFitRef.current) {
      skipInitialFitRef.current = false;
      return;
    }
    if (exploreEnabledRef.current && sameTrip) {
      return;
    }
    if (!isMapReady(map)) {
      pendingFitRef.current = true;
      return;
    }
    pendingFitRef.current = false;
    const pts = fitPointsRef.current;
    if (pts.length === 0) {
      map.jumpTo({ center: DEFAULT_CENTER_LNGLAT, zoom: DEFAULT_ZOOM_MAPLIBRE });
      return;
    }
    fitBoundsSafe(
      map,
      pts,
      mobileBottomInsetRef.current,
      mobileSheetOpenRef.current,
      mobileHasDayBarRef.current,
      { animate: false },
    );
  }, [fitKey, activeTrip?.id]);

  // Focus single spot + open popup.
  const focusSeq = focusSpot?.seq ?? 0;
  useEffect(() => {
    const map = mapRef.current;
    const target = focusedSpotTargetRef.current;
    if (!map || !target) {
      return;
    }
    if (!isMapReady(map)) {
      pendingFocusSpotRef.current = true;
      return;
    }
    pendingFocusSpotRef.current = false;
    return openSpotPopupAfterFly(map, target);
  }, [focusedSpot?.id, focusSeq, openSpotPopupAfterFly]);

  // Focus cluster bounds.
  const focusClusterKey = focusCluster?.clusterKey ?? null;
  const focusClusterSeq = focusCluster?.seq ?? 0;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusClusterKey) {
      return;
    }
    const pts = focusClusterCoordsRef.current;
    if (pts.length === 0) {
      return;
    }
    if (!isMapReady(map)) {
      pendingFocusClusterRef.current = true;
      return;
    }
    pendingFocusClusterRef.current = false;
    closePopup(false);
    map.stop();
    fitBoundsSafe(
      map,
      pts,
      mobileBottomInsetRef.current,
      mobileSheetOpenRef.current,
      mobileHasDayBarRef.current,
      { animate: true, duration: 450, maxZoom: leafletZoomToMapLibre(15) },
    );
  }, [focusClusterKey, focusClusterSeq, closePopup]);

  // Day filter auto-fit.
  const dayFitPoints = useMemo<[number, number][]>(() => {
    const points: [number, number][] = [];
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
    if (!isMapReady(map)) {
      pendingDayFitRef.current = dayFitPoints;
      onClearFocusCluster?.();
      return;
    }
    pendingDayFitRef.current = null;
    map.stop();
    closePopup(false);
    fitBoundsSafe(map, dayFitPoints, mobileBottomInset, mobileSheetOpen, hasMobileDayBar, {
      animate: false,
    });
    onClearFocusCluster?.();
  }, [
    dayFilter,
    visibleSpotSignature,
    dayFitPoints,
    mobileBottomInset,
    mobileSheetOpen,
    hasMobileDayBar,
    onClearFocusCluster,
    closePopup,
  ]);

  runPendingResizeRef.current = () => {
    const map = mapRef.current;
    if (!map || !isMapReady(map)) {
      return;
    }
    if (pendingFocusSpotRef.current) {
      pendingFocusSpotRef.current = false;
      pendingFitRef.current = false;
      pendingFocusClusterRef.current = false;
      if (focusedSpotTargetRef.current) {
        openSpotPopupAfterFly(map, focusedSpotTargetRef.current);
      }
      return;
    }
    if (pendingFocusClusterRef.current) {
      pendingFocusClusterRef.current = false;
      pendingFitRef.current = false;
      const pts = focusClusterCoordsRef.current;
      if (pts.length > 0) {
        fitBoundsSafe(
          map,
          pts,
          mobileBottomInsetRef.current,
          mobileSheetOpenRef.current,
          mobileHasDayBarRef.current,
          { animate: true, duration: 450, maxZoom: leafletZoomToMapLibre(15) },
        );
      }
      return;
    }
    if (pendingDayFitRef.current) {
      const pending = pendingDayFitRef.current;
      pendingDayFitRef.current = null;
      fitBoundsSafe(
        map,
        pending,
        mobileBottomInsetRef.current,
        mobileSheetOpenRef.current,
        mobileHasDayBarRef.current,
        { animate: false },
      );
      return;
    }
    if (pendingFitRef.current) {
      pendingFitRef.current = false;
      const pts = fitPointsRef.current;
      if (pts.length === 0) {
        map.jumpTo({ center: DEFAULT_CENTER_LNGLAT, zoom: DEFAULT_ZOOM_MAPLIBRE });
        return;
      }
      fitBoundsSafe(
        map,
        pts,
        mobileBottomInsetRef.current,
        mobileSheetOpenRef.current,
        mobileHasDayBarRef.current,
        { animate: false },
      );
    }
  };

  const fitAll = useCallback(() => {
    onReleaseFollow?.();
    const map = mapRef.current;
    closePopup(false);
    if (map && isMapReady(map) && fitPoints.length > 0) {
      map.stop();
      fitBoundsSafe(map, fitPoints, mobileBottomInset, mobileSheetOpen, hasMobileDayBar, {
        animate: true,
        duration: 450,
      });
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
    closePopup,
  ]);

  /* --------------------------------------------------- labels & popup node */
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

  const popupNode = useMemo(() => {
    if (!activePopup) {
      return null;
    }
    if (activePopup.kind === 'base' && base) {
      return (
        <div className="px-4 py-3">
          <p className="text-[11px] font-semibold text-violet-700">{t('map.basePopupHeader')}</p>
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
      );
    }
    if (activePopup.kind === 'spot') {
      const { spot, clusterKey } = activePopup;
      const style = styleForClusterKey(clusterKey, allClusters);
      const schedule = clusterScheduleOf(clusterKey);
      const badgeSchedule = {
        startDate: activeTrip?.startDate ?? null,
        dayNumber: schedule.dayNumber,
        startTime: schedule.startTime,
      };
      return (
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
                  closePopup(false);
                  onStartNavigation(spot, clusterKey);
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
      );
    }
    if (activePopup.kind === 'poi') {
      const { poi } = activePopup;
      const nearest = findNearestCluster({ lat: poi.lat, lng: poi.lng }, clusters, spotById);
      return (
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
            <OpeningHoursBadge openingHours={poi.openingHours} size="sm" className="mt-1" />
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
              href={buildGoogleMapsSpotUrl({
                name: poi.name,
                address: poi.address,
                lat: poi.lat,
                lng: poi.lng,
              })}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 transition hover:text-emerald-700"
            >
              {t('map.openGoogleMaps')}
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
      );
    }
    return null;
  }, [
    activePopup,
    base,
    activeTrip,
    allClusters,
    clusters,
    spotById,
    clusterScheduleOf,
    addingPoiId,
    addPoi,
    closePopup,
    onEditSpot,
    onStartNavigation,
    t,
  ]);

  return (
    <div
      className={`relative h-full w-full ${
        pickMode ? '[&_.maplibregl-canvas-container]:cursor-crosshair!' : ''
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
      <div ref={containerRef} className="h-full w-full" />
      {popupContainerRef.current && popupNode
        ? createPortal(popupNode, popupContainerRef.current)
        : null}

      <div className="pointer-events-none absolute inset-0 z-[1000]">
        {runnerVisible ? null : mobileFullscreen ? (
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
              <div className="pointer-events-auto absolute left-3 top-3 hidden max-w-[calc(100%-18rem)] flex-col items-start gap-1.5 md:flex">
                {dayFilter !== 'all' ? (
                  <div className="inline-flex max-w-full items-center gap-2 rounded-full bg-white/95 px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-lg ring-1 ring-slate-900/10 backdrop-blur">
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-600"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 truncate">
                      {t('itinerary.mapDayBadge', {
                        label: dayLabel ?? '',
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
                  className={`inline-flex h-[34px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold shadow-lg ring-1 backdrop-blur transition ${
                    exploreEnabled
                      ? 'bg-brand-600 text-white ring-brand-600'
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
                    className={`inline-flex h-[34px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold shadow-lg ring-1 backdrop-blur transition ${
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

              {exploreEnabled && poiViewport !== null && poiViewport.zoom < POI_MIN_ZOOM ? (
                <div className="rounded-xl bg-white/95 px-3 py-1.5 text-[11px] font-medium text-slate-600 shadow-lg ring-1 ring-slate-900/10 backdrop-blur">
                  {t('poi.zoomInHint')}
                </div>
              ) : null}

              {exploreEnabled && poiLoading ? (
                <div className="inline-flex items-center gap-1.5 rounded-xl bg-white/95 px-3 py-1.5 text-[11px] font-medium text-slate-600 shadow-lg ring-1 ring-slate-900/10 backdrop-blur">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  {t('poi.loading')}
                </div>
              ) : null}

              {exploreEnabled && !poiLoading && poiError ? (
                <div className="max-w-[260px] rounded-xl bg-rose-50 px-3 py-1.5 text-[11px] font-medium text-rose-700 shadow-lg ring-1 ring-rose-200">
                  {poiError}
                </div>
              ) : null}

              {exploreEnabled &&
              !poiLoading &&
              !poiError &&
              poiFetched &&
              poiViewport !== null &&
              poiViewport.zoom >= POI_MIN_ZOOM &&
              candidatePois.length === 0 ? (
                <div className="rounded-xl bg-white/95 px-3 py-1.5 text-[11px] font-medium text-slate-500 shadow-lg ring-1 ring-slate-900/10 backdrop-blur">
                  {t('poi.empty')}
                </div>
              ) : null}

              {exploreEnabled &&
              poiViewport !== null &&
              poiViewport.zoom >= POI_MIN_ZOOM &&
              candidatePois.length > 0 ? (
                <div ref={poiFilterRef} className="relative">
                  <div className="inline-flex items-center overflow-hidden rounded-full bg-white/95 shadow-lg ring-1 ring-slate-900/10 backdrop-blur">
                    <button
                      type="button"
                      onClick={() => setPoiFilterOpen((current) => !current)}
                      aria-expanded={poiFilterOpen}
                      aria-haspopup="listbox"
                      aria-label={t('poi.categoryFilterAria')}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-50"
                    >
                      <Filter className="h-3 w-3 shrink-0 text-slate-400" aria-hidden="true" />
                      {poiCategory !== 'all' ? (
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ background: poiAccent(poiCategory) }}
                          aria-hidden="true"
                        />
                      ) : null}
                      <span>{t('poi.filterButtonLabel', { label: activePoiLabel })}</span>
                      <span className="tabular-nums text-slate-400">{activePoiCount}</span>
                      <ChevronDown
                        className={`h-3 w-3 shrink-0 transition-transform ${
                          poiFilterOpen ? 'rotate-180' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                    {poiCategory !== 'all' ? (
                      <>
                        <span className="h-3.5 w-px bg-slate-200" aria-hidden="true" />
                        <button
                          type="button"
                          onClick={() => {
                            setPoiCategory('all');
                            setPoiFilterOpen(false);
                          }}
                          aria-label={t('poi.clearFilterAria')}
                          className="inline-flex h-7 w-7 items-center justify-center text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </>
                    ) : null}
                  </div>
                  {poiFilterOpen ? (
                    <div
                      role="listbox"
                      aria-label={t('poi.categoryFilterAria')}
                      className="absolute right-0 top-full mt-1.5 w-[228px] overflow-hidden rounded-2xl bg-white/95 p-1.5 shadow-xl ring-1 ring-slate-900/10 backdrop-blur"
                    >
                      <button
                        type="button"
                        role="option"
                        aria-selected={poiCategory === 'all'}
                        onClick={() => {
                          setPoiCategory('all');
                          setPoiFilterOpen(false);
                        }}
                        className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[11.5px] font-semibold transition ${
                          poiCategory === 'all'
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <span className="flex-1">{t('poi.allCategories')}</span>
                        <span
                          className={`tabular-nums ${
                            poiCategory === 'all' ? 'text-white/70' : 'text-slate-400'
                          }`}
                        >
                          {candidatePois.length}
                        </span>
                        {poiCategory === 'all' ? <Check className="h-3.5 w-3.5 shrink-0" /> : null}
                      </button>
                      {visiblePoiCategories.map((category) => {
                        const active = poiCategory === category;
                        const count = poiCounts[category] ?? 0;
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
                            className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[11.5px] font-semibold transition ${
                              active
                                ? 'bg-slate-900 text-white'
                                : 'text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ background: active ? '#ffffff' : poiAccent(category) }}
                              aria-hidden="true"
                            />
                            <span className="flex-1">{categoryLabel(category)}</span>
                            <span
                              className={`tabular-nums ${
                                active ? 'text-white/70' : 'text-slate-400'
                              }`}
                            >
                              {count}
                            </span>
                            {active ? <Check className="h-3.5 w-3.5 shrink-0" /> : null}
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

        {!runnerVisible ? (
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
            <div className="hidden flex-col md:flex">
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
        ) : null}

        {tripRunner && runnerVisible ? (
          <div className="hidden md:block">
            <TripRunnerBar runner={tripRunner} variant="desktop" />
          </div>
        ) : null}

        {runnerActive && tripRunner ? (
          <div className="pointer-events-auto absolute right-3 top-1/2 z-[1005] flex -translate-y-1/2 flex-col items-end gap-2">
            <button
              type="button"
              onClick={tripRunner.toggleOrientation}
              title={navOrientation === 'heading' ? t('navigation.headingUp') : t('navigation.northUp')}
              aria-label={navOrientation === 'heading' ? t('navigation.headingUp') : t('navigation.northUp')}
              aria-pressed={navOrientation === 'heading'}
              className={`flex h-10 w-10 items-center justify-center rounded-full shadow-lg ring-1 ring-slate-900/10 backdrop-blur transition ${
                navOrientation === 'heading'
                  ? 'bg-brand-600 text-white hover:bg-brand-700'
                  : 'bg-white/95 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Compass className="h-4.5 w-4.5" />
            </button>
            <button
              type="button"
              onClick={tripRunner.toggleCameraMode}
              title={navCameraMode === 'overview2d' ? t('navigation.nav3dMode') : t('navigation.overviewMode')}
              aria-label={navCameraMode === 'overview2d' ? t('navigation.nav3dMode') : t('navigation.overviewMode')}
              aria-pressed={navCameraMode === 'overview2d'}
              className={`flex h-10 w-10 items-center justify-center rounded-full shadow-lg ring-1 ring-slate-900/10 backdrop-blur transition ${
                navCameraMode === 'overview2d'
                  ? 'bg-brand-600 text-white hover:bg-brand-700'
                  : 'bg-white/95 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {navCameraMode === 'overview2d' ? (
                <Navigation className="h-4 w-4" />
              ) : (
                <Route className="h-4 w-4" />
              )}
            </button>
            {effectiveGpsMode === 'following' && navCameraMode === 'follow3d' ? (
              <button
                type="button"
                onClick={tripRunner.recenter}
                title={t('navigation.recenterAria')}
                aria-label={t('navigation.recenterAria')}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-600 text-white shadow-lg ring-1 ring-white/40 transition hover:bg-brand-700"
              >
                <LocateFixed className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={tripRunner.recenter}
                title={t('navigation.recenterAria')}
                aria-label={t('navigation.recenterAria')}
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-white/95 px-3.5 text-xs font-bold text-brand-700 shadow-lg ring-1 ring-slate-900/10 backdrop-blur transition hover:bg-brand-50"
              >
                <LocateFixed className="h-4 w-4 shrink-0" />
                <span>{t('navigation.recenter')}</span>
              </button>
            )}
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

/** `2.4 km · 12 min` caption reused by the sidebar and the mobile sheet. */
export function routeCaption(route: RoutePlan | null): string {
  if (!route) {
    return i18n.t('format.noRoute');
  }
  return `${formatKm(route.totalDistanceKm)} · ${formatDuration(route.totalDurationMin)}`;
}

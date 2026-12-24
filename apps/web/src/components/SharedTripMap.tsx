import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ExternalLink, Maximize2, Minus, Plus, RotateCcw, RotateCw } from 'lucide-react';
import {
  UNSCHEDULED_DAY_KEY,
  type Cluster,
  type ClusterScheduleContext,
  type GeoPoint,
  type RoutePlan,
  type Spot,
} from '@travel-planner/shared';
import {
  DEFAULT_CENTER_LNGLAT,
  DEFAULT_ZOOM_MAPLIBRE,
  EMPTY_LINE_COLLECTION,
  VECTOR_STYLE_URL,
  attachVectorFallback,
  buildRouteFeatureCollection,
  getMapBearing,
  isMapReady,
  leafletZoomToMapLibre,
  maplibregl,
  resetMapNorth,
  setMapBearing,
  signedBearingOffsetDeg,
  toLngLat,
  toMapLibrePadding,
  transformCalmVectorStyle,
  tuplesToLngLatBounds,
  type RouteSegmentInput,
} from '../lib/maplibre';
import { baseTone, styleForClusterKey } from '../lib/clusterColors';
import { categoryLabel } from '../lib/categories';
import { clusterFocusPoints } from '../lib/mapFocus';
import { buildClusterLegSegments, resolveSpotRouteFocus } from '../lib/routeSegments';
import { OpeningHoursBadge } from './OpeningHoursBadge';

function googleMapsPointUrl(point: GeoPoint): string {
  return `https://www.google.com/maps/search/?api=1&query=${point.lat},${point.lng}`;
}

function googleMapsSpotUrl(spot: Spot): string {
  return `https://www.google.com/maps/search/?api=1&query=${spot.lat},${spot.lng}`;
}

function createBaseMarkerElement(title: string): HTMLDivElement {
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

function createSpotMarkerElement(order: number, color: string, selected: boolean): HTMLDivElement {
  const wrapper = document.createElement('div');
  wrapper.className = 'map-pin';
  wrapper.style.cursor = 'pointer';
  const inner = document.createElement('div');
  inner.className = `map-pin__spot${selected ? ' map-pin__spot--selected' : ''}`;
  inner.style.background = color;
  inner.textContent = String(order);
  wrapper.appendChild(inner);
  return wrapper;
}

function updateSpotMarkerElement(
  el: HTMLElement,
  order: number,
  color: string,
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
  inner.className = `map-pin__spot${selected ? ' map-pin__spot--selected' : ''}`;
  inner.style.background = color;
  const label = String(order);
  if (inner.textContent !== label) {
    inner.textContent = label;
  }
}

function buildPolylinePositions(
  route: RoutePlan | null,
  base: GeoPoint | null,
  ordered: readonly Spot[],
): [number, number][] {
  if (route && route.geometry.length >= 2) {
    return route.geometry.map(([lat, lng]) => [lat, lng] as [number, number]);
  }
  const points: [number, number][] = [];
  if (base) {
    points.push([base.lat, base.lng]);
  }
  for (const spot of ordered) {
    points.push([spot.lat, spot.lng]);
  }
  return points;
}

type SharedActivePopup =
  | { kind: 'base' }
  | { kind: 'spot'; spot: Spot; clusterKey: string };

export interface SharedTripMapProps {
  tripTitle: string;
  baseName?: string | null;
  base: GeoPoint | null;
  clusters: Cluster[];
  allClusters: Cluster[];
  spotById: Map<string, Spot>;
  orderedSpots: (cluster: Cluster) => Spot[];
  routes: Record<string, RoutePlan>;
  routesLoading: boolean;
  highlightedClusterKey: string | null;
  onSelectCluster: (clusterKey: string | null) => void;
  focusCluster: { clusterKey: string; seq: number } | null;
  scheduleOfCluster: (clusterKey: string) => ClusterScheduleContext;
  mobileLayout?: boolean;
  mobileSheetOpen?: boolean;
  selectedSpotId?: string | null;
  focusSpot?: { spotId: string; seq: number } | null;
  onSelectSpot?: (spotId: string, clusterKey: string) => void;
  onClearSpotIfSelected?: (spotId: string) => void;
}

export function SharedTripMap({
  tripTitle,
  baseName = null,
  base,
  clusters,
  allClusters,
  spotById,
  orderedSpots,
  routes,
  routesLoading,
  highlightedClusterKey,
  onSelectCluster,
  focusCluster,
  scheduleOfCluster,
  mobileLayout = false,
  mobileSheetOpen = false,
  selectedSpotId = null,
  focusSpot = null,
  onSelectSpot,
  onClearSpotIfSelected,
}: SharedTripMapProps): React.JSX.Element {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const popupContainerRef = useRef<HTMLDivElement | null>(null);
  const baseMarkerRef = useRef<maplibregl.Marker | null>(null);
  const spotMarkersRef = useRef(
    new Map<string, { marker: maplibregl.Marker; clusterKey: string }>(),
  );
  const replacingPopupRef = useRef(false);
  const activePopupRef = useRef<SharedActivePopup | null>(null);
  const lastFitSignatureRef = useRef<string | null>(null);
  const pendingFitRef = useRef(false);
  const runPendingResizeRef = useRef<() => void>(() => {});

  const [styleVersion, setStyleVersion] = useState(0);
  const [mapBearing, setMapBearingState] = useState(0);
  const [activePopup, setActivePopup] = useState<SharedActivePopup | null>(null);
  activePopupRef.current = activePopup;

  const isMapRotated = Math.abs(signedBearingOffsetDeg(mapBearing)) > 0.5;

  const onSelectClusterRef = useRef(onSelectCluster);
  onSelectClusterRef.current = onSelectCluster;
  const onSelectSpotRef = useRef(onSelectSpot);
  onSelectSpotRef.current = onSelectSpot;
  const onClearSpotIfSelectedRef = useRef(onClearSpotIfSelected);
  onClearSpotIfSelectedRef.current = onClearSpotIfSelected;

  if (popupContainerRef.current === null && typeof document !== 'undefined') {
    popupContainerRef.current = document.createElement('div');
  }

  const closePopup = useCallback((notifyClear = false): void => {
    const prev = activePopupRef.current;
    popupRef.current?.remove();
    activePopupRef.current = null;
    setActivePopup(null);
    if (notifyClear && prev?.kind === 'spot') {
      onClearSpotIfSelectedRef.current?.(prev.spot.id);
    }
  }, []);

  const openPopupAt = useCallback((lngLat: [number, number], content: SharedActivePopup): void => {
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

  // Initialize native MapLibre GL instance with OpenFreeMap Liberty + OSM raster fallback.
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
      maxPitch: 0,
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

    const onCanvasClick = (event: maplibregl.MapMouseEvent): void => {
      const target = event.originalEvent.target instanceof Element ? event.originalEvent.target : null;
      if (target?.closest('.map-pin, .maplibregl-popup')) {
        return;
      }
      onSelectClusterRef.current(null);
    };

    const onResize = (): void => {
      runPendingResizeRef.current();
    };

    map.on('rotate', onRotate);
    map.on('click', onCanvasClick);
    map.on('resize', onResize);

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            map.resize();
          })
        : null;
    resizeObserver?.observe(container);

    const spotMarkers = spotMarkersRef.current;

    return () => {
      detachStyleFallback();
      resizeObserver?.disconnect();
      popupRef.current?.remove();
      popupRef.current = null;
      baseMarkerRef.current?.remove();
      baseMarkerRef.current = null;
      for (const entry of spotMarkers.values()) {
        entry.marker.remove();
      }
      spotMarkers.clear();
      lastFitSignatureRef.current = null;
      pendingFitRef.current = false;
      map.remove();
      mapRef.current = null;
    };
  }, []);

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

  useEffect(() => {
    if (selectedSpotId === null) {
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
  }, [selectedSpotId, closePopup]);

  const visibleSpotSignature = useMemo(() => {
    const ids = new Set<string>();
    for (const cluster of clusters) {
      for (const spotId of cluster.spotIds) {
        ids.add(spotId);
      }
    }
    return Array.from(ids).sort().join(',');
  }, [clusters]);

  const fitPoints = useMemo<[number, number][]>(() => {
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

  const fitPointsRef = useRef(fitPoints);
  fitPointsRef.current = fitPoints;
  const visibleSpotSignatureRef = useRef(visibleSpotSignature);
  visibleSpotSignatureRef.current = visibleSpotSignature;

  const fitViewportPoints = useCallback((map: maplibregl.Map, points: [number, number][]): void => {
    map.stop();
    if (points.length === 1) {
      map.jumpTo({
        center: [points[0]![1], points[0]![0]],
        zoom: leafletZoomToMapLibre(14),
      });
      return;
    }
    const bounds = tuplesToLngLatBounds(points);
    if (bounds) {
      map.fitBounds(bounds, {
        padding: 48,
        animate: false,
      });
    }
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || lastFitSignatureRef.current === visibleSpotSignature) {
      return;
    }
    const points = fitPointsRef.current;
    if (points.length === 0) {
      return;
    }
    if (!isMapReady(map)) {
      pendingFitRef.current = true;
      return;
    }
    pendingFitRef.current = false;
    lastFitSignatureRef.current = visibleSpotSignature;
    fitViewportPoints(map, points);
  }, [visibleSpotSignature, styleVersion, fitViewportPoints]);

  runPendingResizeRef.current = () => {
    const map = mapRef.current;
    if (!map || !pendingFitRef.current || !isMapReady(map)) {
      return;
    }
    const points = fitPointsRef.current;
    if (points.length === 0) {
      return;
    }
    pendingFitRef.current = false;
    lastFitSignatureRef.current = visibleSpotSignatureRef.current;
    fitViewportPoints(map, points);
  };

  const focusClusterCoords = useMemo<[number, number][]>(() => {
    if (!focusCluster) {
      return [];
    }
    const cluster =
      clusters.find((candidate) => candidate.key === focusCluster.clusterKey) ??
      allClusters.find((candidate) => candidate.key === focusCluster.clusterKey);
    if (!cluster) {
      return [];
    }
    const ordered = orderedByCluster.get(cluster.key) ?? orderedSpots(cluster);
    return clusterFocusPoints(cluster, ordered);
  }, [focusCluster, clusters, allClusters, orderedByCluster, orderedSpots]);

  const focusClusterCoordsRef = useRef(focusClusterCoords);
  focusClusterCoordsRef.current = focusClusterCoords;
  const mobileLayoutRef = useRef(mobileLayout);
  mobileLayoutRef.current = mobileLayout;
  const mobileSheetOpenRef = useRef(mobileSheetOpen);
  mobileSheetOpenRef.current = mobileSheetOpen;

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusCluster) {
      return;
    }
    const pts = focusClusterCoordsRef.current;
    if (pts.length === 0 || !isMapReady(map)) {
      return;
    }
    const bounds = tuplesToLngLatBounds(pts);
    if (!bounds) {
      return;
    }
    closePopup(false);
    map.stop();
    map.fitBounds(bounds, {
      padding: toMapLibrePadding(
        map.getContainer().clientHeight,
        mobileLayoutRef.current,
        mobileSheetOpenRef.current,
      ),
      maxZoom: leafletZoomToMapLibre(15),
      duration: 450,
    });
  }, [focusCluster?.clusterKey, focusCluster?.seq, closePopup]);

  const focusSpotTarget = useMemo(() => {
    if (!focusSpot) {
      return null;
    }
    const spot = spotById.get(focusSpot.spotId);
    if (!spot) {
      return null;
    }
    const cluster = clusters.find((c) => c.spotIds.includes(spot.id));
    return {
      spot,
      clusterKey: cluster?.key ?? allClusters[0]?.key ?? '',
      seq: focusSpot.seq,
    };
  }, [focusSpot, spotById, clusters, allClusters]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusSpotTarget) {
      return;
    }
    map.stop();
    map.flyTo({
      center: toLngLat(focusSpotTarget.spot),
      zoom: Math.max(map.getZoom(), leafletZoomToMapLibre(16)),
      duration: 450,
    });
    let opened = false;
    const show = (): void => {
      if (opened) {
        return;
      }
      opened = true;
      openPopupAt(toLngLat(focusSpotTarget.spot), {
        kind: 'spot',
        spot: focusSpotTarget.spot,
        clusterKey: focusSpotTarget.clusterKey,
      });
    };
    map.once('moveend', show);
    const timer = window.setTimeout(show, 520);
    return () => {
      map.off('moveend', show);
      window.clearTimeout(timer);
    };
  }, [focusSpotTarget?.spot.id, focusSpotTarget?.seq, openPopupAt]);

  const dimmed = useCallback(
    (clusterKey: string): boolean => {
      const effectiveHighlightedClusterKey = spotFocus?.clusterKey ?? highlightedClusterKey;
      return effectiveHighlightedClusterKey !== null && effectiveHighlightedClusterKey !== clusterKey;
    },
    [spotFocus, highlightedClusterKey],
  );

  // Sync routes GeoJSON source.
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
      const route = routes[cluster.key] ?? null;
      const ordered = orderedByCluster.get(cluster.key) ?? orderedSpots(cluster);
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
      fadedBySpot,
      fadedByCluster: !fadedBySpot && dimmed(entry.clusterKey),
    }));

    source.setData(buildRouteFeatureCollection(background, highlighted, null));
  }, [
    styleVersion,
    clusters,
    allClusters,
    routes,
    orderedByCluster,
    orderedSpots,
    base,
    routesLoading,
    spotFocus,
    dimmed,
  ]);

  // Sync base marker.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) {
      return;
    }
    if (!base) {
      baseMarkerRef.current?.remove();
      baseMarkerRef.current = null;
      return;
    }
    const title = baseName ?? t('common.base');
    let marker = baseMarkerRef.current;
    if (!marker) {
      const el = createBaseMarkerElement(title);
      el.addEventListener('click', (event) => {
        event.stopPropagation();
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
    el.style.opacity = String(spotFocus ? (spotFocus.highlightBase ? 1 : 0.35) : 1);
    el.style.zIndex = String(spotFocus?.highlightBase ? 420 : 250);
  }, [base, baseName, spotFocus, t, openPopupAt]);

  // Reconcile spot markers without recreating unchanged DOM nodes.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) {
      return;
    }
    const existing = spotMarkersRef.current;
    const nextIds = new Set<string>();

    for (const cluster of clusters) {
      const style = styleForClusterKey(cluster.key, allClusters);
      const ordered = orderedByCluster.get(cluster.key) ?? orderedSpots(cluster);
      const faded = dimmed(cluster.key);

      ordered.forEach((spot, index) => {
        nextIds.add(spot.id);
        const isSelected = spotFocus?.spotId === spot.id;
        const isVivid = spotFocus !== null ? spotFocus.vividSpotIds.has(spot.id) : !faded;
        const zIndex = isSelected
          ? 520
          : spotFocus !== null
            ? isVivid
              ? 440
              : 0
            : faded
              ? 0
              : 300 + index;
        const opacity = spotFocus !== null ? (isVivid ? 1 : 0.32) : faded ? 0.4 : 1;

        const current = existing.get(spot.id);
        if (!current) {
          const el = createSpotMarkerElement(index + 1, style.color, isSelected);
          el.style.opacity = String(opacity);
          el.style.zIndex = String(zIndex);
          el.addEventListener('click', (event) => {
            event.stopPropagation();
            if (onSelectSpotRef.current) {
              onSelectSpotRef.current(spot.id, cluster.key);
            } else {
              onSelectClusterRef.current(cluster.key);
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
          updateSpotMarkerElement(
            current.marker.getElement(),
            index + 1,
            style.color,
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
  }, [clusters, allClusters, orderedByCluster, orderedSpots, spotFocus, dimmed, openPopupAt]);

  const fitAll = useCallback(() => {
    const map = mapRef.current;
    closePopup(false);
    if (map && fitPoints.length > 0 && isMapReady(map)) {
      map.stop();
      if (fitPoints.length === 1) {
        map.jumpTo({
          center: [fitPoints[0]![1], fitPoints[0]![0]],
          zoom: leafletZoomToMapLibre(14),
        });
      } else {
        const bounds = tuplesToLngLatBounds(fitPoints);
        if (bounds) {
          map.fitBounds(bounds, { padding: 48, animate: false });
        }
      }
    }
    onSelectCluster(null);
  }, [fitPoints, onSelectCluster, closePopup]);

  const popupNode = useMemo(() => {
    if (!activePopup) {
      return null;
    }
    if (activePopup.kind === 'base' && base) {
      return (
        <div className="px-4 py-3">
          <p className="text-[11px] font-semibold text-violet-700">{t('common.base')}</p>
          <p className="mt-0.5 text-sm font-semibold text-slate-900">
            {baseName ?? t('common.unnamed')}
          </p>
          <a
            href={googleMapsPointUrl(base)}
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
      const schedule = scheduleOfCluster(clusterKey);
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
              schedule={schedule}
            />
          ) : null}
          {spot.notes ? (
            <p className="mt-1.5 line-clamp-3 text-[11px] leading-relaxed text-slate-500">
              {spot.notes}
            </p>
          ) : null}
          <div className="mt-2.5 flex items-center gap-2 border-t border-slate-100 pt-2">
            <a
              href={googleMapsSpotUrl(spot)}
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
  }, [activePopup, base, baseName, allClusters, scheduleOfCluster, t]);

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" />
      {popupContainerRef.current && popupNode
        ? createPortal(popupNode, popupContainerRef.current)
        : null}

      <div className="pointer-events-none absolute inset-0 z-[1000]" aria-label={tripTitle}>
        {!(mobileLayout && mobileSheetOpen) ? (
          <div className="pointer-events-auto absolute bottom-3 right-3 flex flex-col gap-2">
            <div className="flex flex-col overflow-hidden rounded-xl bg-white/95 shadow-lg ring-1 ring-slate-900/10 backdrop-blur">
              <button
                type="button"
                onClick={() => mapRef.current?.zoomIn()}
                title={t('share.zoomInAria')}
                aria-label={t('share.zoomInAria')}
                className="flex h-9 w-9 items-center justify-center text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
              >
                <Plus className="h-4 w-4" />
              </button>
              <span className="h-px bg-slate-200" />
              <button
                type="button"
                onClick={() => mapRef.current?.zoomOut()}
                title={t('share.zoomOutAria')}
                aria-label={t('share.zoomOutAria')}
                className="flex h-9 w-9 items-center justify-center text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
              >
                <Minus className="h-4 w-4" />
              </button>
              <span className="h-px bg-slate-200" />
              <button
                type="button"
                onClick={fitAll}
                title={t('share.fitAllAria')}
                aria-label={t('share.fitAllAria')}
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
      </div>
    </div>
  );
}

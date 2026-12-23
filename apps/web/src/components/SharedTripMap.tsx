import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import { ExternalLink, Maximize2, Minus, Plus, RotateCcw, RotateCw } from 'lucide-react';
import {
  L,
  getMapBearing,
  resetMapNorth,
  setMapBearing,
  signedBearingOffsetDeg,
} from '../lib/leafletRotate';
import {
  UNSCHEDULED_DAY_KEY,
  type Cluster,
  type ClusterScheduleContext,
  type GeoPoint,
  type RoutePlan,
  type Spot,
} from '@travel-planner/shared';
import { baseTone, styleForClusterKey } from '../lib/clusterColors';
import { categoryLabel } from '../lib/categories';
import { clusterFocusPoints, computeClusterFocusPadding } from '../lib/mapFocus';
import { buildClusterLegSegments, resolveSpotRouteFocus } from '../lib/routeSegments';
import { OpeningHoursBadge } from './OpeningHoursBadge';

const OSM_TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

const DEFAULT_CENTER: L.LatLngTuple = [11.9404, 108.4419];
const DEFAULT_ZOOM = 13;

const BASE_PIN_SIZE = 32;
const STRAIGHT_DASH = '9 8';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function googleMapsPointUrl(point: GeoPoint): string {
  return `https://www.google.com/maps/search/?api=1&query=${point.lat},${point.lng}`;
}

function googleMapsSpotUrl(spot: Spot): string {
  return `https://www.google.com/maps/search/?api=1&query=${spot.lat},${spot.lng}`;
}

function buildBaseIcon(): L.DivIcon {
  const color = baseTone().color;
  return L.divIcon({
    className: 'map-pin',
    html:
      `<div class="map-pin__base" style="background:${escapeHtml(color)}">` +
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" ' +
      'stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-6h6v6"/></svg>' +
      '</div>',
    iconSize: [BASE_PIN_SIZE, BASE_PIN_SIZE],
    iconAnchor: [BASE_PIN_SIZE / 2, BASE_PIN_SIZE / 2],
    popupAnchor: [0, -(BASE_PIN_SIZE / 2)],
  });
}

function buildSpotIcon(order: number, color: string, selected: boolean): L.DivIcon {
  return L.divIcon({
    className: 'map-pin',
    html:
      `<div class="map-pin__spot${selected ? ' map-pin__spot--selected' : ''}" style="background:${escapeHtml(color)}">` +
      `${escapeHtml(String(order))}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  });
}

/** Shared read-only marker icon cache keyed by order + cluster colour. */
const spotIconCache = new Map<string, L.DivIcon>();
function getCachedSpotIcon(order: number, color: string, selected: boolean): L.DivIcon {
  const key = `${order}|${color}|${selected ? '1' : '0'}`;
  const existing = spotIconCache.get(key);
  if (existing) {
    return existing;
  }
  const created = buildSpotIcon(order, color, selected);
  spotIconCache.set(key, created);
  return created;
}

function buildPolylinePositions(
  route: RoutePlan | null,
  base: GeoPoint | null,
  ordered: readonly Spot[],
): L.LatLngTuple[] {
  if (route && route.geometry.length >= 2) {
    return route.geometry.map(([lat, lng]) => [lat, lng] as L.LatLngTuple);
  }
  const points: L.LatLngTuple[] = [];
  if (base) {
    points.push([base.lat, base.lng]);
  }
  for (const spot of ordered) {
    points.push([spot.lat, spot.lng]);
  }
  return points;
}

function SharedMapRotationController({
  onBearingChange,
}: {
  onBearingChange: (bearing: number) => void;
}): null {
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

function MapCanvasClickHandler({ onClear }: { onClear: () => void }): null {
  useMapEvents({
    click(event) {
      const target =
        event.originalEvent.target instanceof Element ? event.originalEvent.target : null;
      if (target?.closest('.leaflet-marker-icon, .leaflet-popup, .map-pin')) {
        return;
      }
      onClear();
    },
  });
  return null;
}

interface SharedMapViewportProps {
  fitSignature: string;
  fitPoints: L.LatLngTuple[];
  focusCluster: { clusterKey: string; seq: number } | null;
  focusClusterPoints: L.LatLngTuple[];
  mobileBottomInset: boolean;
  mobileSheetOpen: boolean;
  focusSpotLat: number | null;
  focusSpotLng: number | null;
  focusSpotSeq: number;
  focusedSpotId: string | null;
  getMarker: (spotId: string) => L.Marker | null;
}

function SharedMapViewport({
  fitSignature,
  fitPoints,
  focusCluster,
  focusClusterPoints,
  mobileBottomInset,
  mobileSheetOpen,
  focusSpotLat,
  focusSpotLng,
  focusSpotSeq,
  focusedSpotId,
  getMarker,
}: SharedMapViewportProps): null {
  const map = useMap();
  const fitPointsRef = useRef(fitPoints);
  fitPointsRef.current = fitPoints;
  const focusClusterPointsRef = useRef(focusClusterPoints);
  focusClusterPointsRef.current = focusClusterPoints;
  const mobileBottomInsetRef = useRef(mobileBottomInset);
  mobileBottomInsetRef.current = mobileBottomInset;
  const mobileSheetOpenRef = useRef(mobileSheetOpen);
  mobileSheetOpenRef.current = mobileSheetOpen;
  const getMarkerRef = useRef(getMarker);
  getMarkerRef.current = getMarker;
  const lastFitSignatureRef = useRef<string | null>(null);

  useEffect(() => {
    if (lastFitSignatureRef.current === fitSignature) {
      return;
    }
    lastFitSignatureRef.current = fitSignature;
    const points = fitPointsRef.current;
    if (points.length === 0) {
      return;
    }
    map.stop();
    if (points.length === 1) {
      map.setView(points[0] as L.LatLngTuple, 14, { animate: false });
      return;
    }
    map.fitBounds(L.latLngBounds(points).pad(0.18), { animate: false });
  }, [fitSignature, map]);

  useEffect(() => {
    if (focusSpotLat === null || focusSpotLng === null) {
      return;
    }
    map.stop();
    map.flyTo([focusSpotLat, focusSpotLng], Math.max(map.getZoom(), 16), {
      duration: 0.45,
    });
    if (!focusedSpotId) {
      return;
    }
    let opened = false;
    const openMarkerPopup = (): void => {
      if (opened) {
        return;
      }
      opened = true;
      getMarkerRef.current(focusedSpotId)?.openPopup();
    };
    map.once('moveend', openMarkerPopup);
    const fallbackTimer = window.setTimeout(openMarkerPopup, 520);
    return () => {
      map.off('moveend', openMarkerPopup);
      window.clearTimeout(fallbackTimer);
    };
    // `focusSpotSeq` lets a repeated request for the same target re-run the fly.
  }, [focusSpotLat, focusSpotLng, focusSpotSeq, focusedSpotId, map]);

  useEffect(() => {
    if (!focusCluster) {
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
    const padding = computeClusterFocusPadding(
      map.getSize().y,
      mobileBottomInsetRef.current,
      mobileSheetOpenRef.current,
    );
    map.stop();
    map.closePopup();
    map.flyToBounds(bounds, {
      paddingTopLeft: padding.paddingTopLeft,
      paddingBottomRight: padding.paddingBottomRight,
      maxZoom: 15,
      duration: 0.45,
    });
    // `seq` lets a repeated selection re-fly the same cluster.
  }, [focusCluster?.clusterKey, focusCluster?.seq, map]);

  return null;
}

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
  const mapRef = useRef<L.Map | null>(null);
  const markerRefs = useRef(new Map<string, L.Marker | null>());
  const [mapBearing, setMapBearingState] = useState(0);
  const isMapRotated = Math.abs(signedBearingOffsetDeg(mapBearing)) > 0.5;
  const baseIcon = useMemo(() => buildBaseIcon(), []);
  const popupBottomInset: [number, number] = mobileLayout ? [16, 190] : [16, 24];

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

  const getMarker = useCallback((spotId: string): L.Marker | null => {
    return markerRefs.current.get(spotId) ?? null;
  }, []);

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
      mapRef.current?.closePopup();
      onClearSpotIfSelected?.(selectedSpotId);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedSpotId, onClearSpotIfSelected]);

  const visibleSpotSignature = useMemo(() => {
    const ids = new Set<string>();
    for (const cluster of clusters) {
      for (const spotId of cluster.spotIds) {
        ids.add(spotId);
      }
    }
    return Array.from(ids).sort().join(',');
  }, [clusters]);

  const fitPoints = useMemo<L.LatLngTuple[]>(() => {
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

  const focusClusterCoords = useMemo<L.LatLngTuple[]>(() => {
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
    return clusterFocusPoints(cluster, ordered).map(
      ([lat, lng]) => [lat, lng] as L.LatLngTuple,
    );
  }, [focusCluster, clusters, allClusters, orderedByCluster, orderedSpots]);

  const focusSpotTarget = useMemo(() => {
    if (!focusSpot) {
      return null;
    }
    const spot = spotById.get(focusSpot.spotId);
    if (!spot) {
      return null;
    }
    return { lat: spot.lat, lng: spot.lng, spotId: spot.id, seq: focusSpot.seq };
  }, [focusSpot, spotById]);

  const polylines = useMemo(() => {
    if (routesLoading) {
      return {
        background: [] as Array<{
          key: string;
          clusterKey: string;
          positions: L.LatLngTuple[];
          color: string;
          isRoad: boolean;
        }>,
        highlighted: null as {
          key: string;
          clusterKey: string;
          positions: L.LatLngTuple[];
          color: string;
          isRoad: boolean;
        } | null,
      };
    }

    const background: Array<{
      key: string;
      clusterKey: string;
      positions: L.LatLngTuple[];
      color: string;
      isRoad: boolean;
    }> = [];
    let highlighted: {
      key: string;
      clusterKey: string;
      positions: L.LatLngTuple[];
      color: string;
      isRoad: boolean;
    } | null = null;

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
  }, [
    clusters,
    allClusters,
    routes,
    orderedByCluster,
    orderedSpots,
    base,
    routesLoading,
    spotFocus,
  ]);

  const dimmed = useCallback(
    (clusterKey: string): boolean => {
      const effectiveHighlightedClusterKey = spotFocus?.clusterKey ?? highlightedClusterKey;
      return effectiveHighlightedClusterKey !== null && effectiveHighlightedClusterKey !== clusterKey;
    },
    [spotFocus, highlightedClusterKey],
  );

  const fitAll = useCallback(() => {
    const map = mapRef.current;
    map?.closePopup();
    if (map && fitPoints.length > 0) {
      map.stop();
      if (fitPoints.length === 1) {
        map.setView(fitPoints[0] as L.LatLngTuple, 14, { animate: false });
      } else {
        map.fitBounds(L.latLngBounds(fitPoints).pad(0.18), { animate: false });
      }
    }
    onSelectCluster(null);
  }, [fitPoints, onSelectCluster]);

  return (
    <div className="relative h-full w-full">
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
        className="h-full w-full"
      >
        <TileLayer url={OSM_TILE_URL} attribution={OSM_ATTRIBUTION} maxZoom={19} />
        <MapHandle
          onReady={(instance) => {
            mapRef.current = instance;
          }}
        />
        <SharedMapRotationController onBearingChange={setMapBearingState} />
        <MapCanvasClickHandler onClear={() => onSelectCluster(null)} />
        <SharedMapViewport
          fitSignature={visibleSpotSignature}
          fitPoints={fitPoints}
          focusCluster={focusCluster}
          focusClusterPoints={focusClusterCoords}
          mobileBottomInset={mobileLayout}
          mobileSheetOpen={mobileSheetOpen}
          focusSpotLat={focusSpotTarget?.lat ?? null}
          focusSpotLng={focusSpotTarget?.lng ?? null}
          focusSpotSeq={focusSpotTarget?.seq ?? 0}
          focusedSpotId={focusSpotTarget?.spotId ?? null}
          getMarker={getMarker}
        />

        {polylines.background.map((entry) => {
          const fadedBySpot = spotFocus !== null && polylines.highlighted !== null;
          const fadedByCluster = !fadedBySpot && dimmed(entry.clusterKey);
          return (
            <Polyline
              key={entry.key}
              positions={entry.positions}
              pathOptions={{
                color: entry.color,
                weight: fadedBySpot ? (entry.isRoad ? 3.5 : 3) : entry.isRoad ? 5 : 4,
                opacity: fadedBySpot ? 0.16 : fadedByCluster ? 0.24 : entry.isRoad ? 0.92 : 0.72,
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
                weight: polylines.highlighted.isRoad ? 9 : 8,
                opacity: 0.9,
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
                weight: polylines.highlighted.isRoad ? 6 : 5,
                opacity: 1,
                dashArray: polylines.highlighted.isRoad ? undefined : STRAIGHT_DASH,
                lineCap: 'round',
                lineJoin: 'round',
              }}
            />
          </>
        ) : null}

        {base ? (
          <Marker
            position={[base.lat, base.lng]}
            icon={baseIcon}
            opacity={spotFocus ? (spotFocus.highlightBase ? 1 : 0.35) : 1}
            zIndexOffset={spotFocus?.highlightBase ? 420 : 250}
          >
            <Tooltip direction="top" offset={[0, -14]} opacity={1} className="map-tooltip">
              {baseName ?? t('common.base')}
            </Tooltip>
            <Popup
              className="map-popup"
              closeButton={false}
              autoPan
              autoPanPaddingTopLeft={[16, 110]}
              autoPanPaddingBottomRight={popupBottomInset}
            >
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
            </Popup>
          </Marker>
        ) : null}

        {clusters.flatMap((cluster) => {
          const style = styleForClusterKey(cluster.key, allClusters);
          const schedule = scheduleOfCluster(cluster.key);
          const ordered = orderedByCluster.get(cluster.key) ?? orderedSpots(cluster);
          const faded = dimmed(cluster.key);
          return ordered.map((spot, index) => {
            const isSelected = spotFocus?.spotId === spot.id;
            const isVivid = spotFocus !== null ? spotFocus.vividSpotIds.has(spot.id) : !faded;
            return (
            <Marker
              key={`shared-spot-${cluster.key}-${spot.id}`}
              position={[spot.lat, spot.lng]}
              icon={getCachedSpotIcon(index + 1, style.color, isSelected)}
              zIndexOffset={isSelected ? 520 : spotFocus !== null ? (isVivid ? 440 : 0) : faded ? 0 : 300 + index}
              opacity={spotFocus !== null ? (isVivid ? 1 : 0.32) : faded ? 0.4 : 1}
              ref={(instance) => {
                markerRefs.current.set(spot.id, instance);
              }}
              eventHandlers={{
                click: () => {
                  if (onSelectSpot) {
                    onSelectSpot(spot.id, cluster.key);
                  } else {
                    onSelectCluster(cluster.key);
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
              </Popup>
            </Marker>
            );
          });
        })}
      </MapContainer>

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
        ) : null}
      </div>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import L from 'leaflet';
import {
  Circle,
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import { Building2, ExternalLink, Eye, EyeOff, MapPin, Pencil } from 'lucide-react';
import { ClusteringAlgorithm, type Cluster, type RoutePlan, type Spot } from '@travel-planner/shared';
import type { TripPlanner } from '../hooks/useTripPlanner';
import { i18n } from '../i18n';
import { OUTLIER_COLOR, baseTone, styleForClusterKey, withAlpha } from '../lib/clusterColors';
import { categoryLabel } from '../lib/categories';
import { formatDistanceFromBase, formatDuration, formatKm } from '../lib/format';
import { Segmented } from './common';

const OSM_TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

const DEFAULT_CENTER: L.LatLngTuple = [11.9404, 108.4419];
const DEFAULT_ZOOM = 13;

const BASE_PIN_SIZE = 32;

const STRAIGHT_DASH = '9 8';

function googleMapsSpotUrl(spot: Spot): string {
  return `https://www.google.com/maps/search/?api=1&query=${spot.lat},${spot.lng}`;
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

function buildSpotIcon(order: number, color: string, visited: boolean): L.DivIcon {
  return L.divIcon({
    className: 'map-pin',
    html:
      `<div class="map-pin__spot${visited ? ' map-pin__spot--visited' : ''}" ` +
      `style="background:${color}">${order}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  });
}

/* ------------------------------------------------------------ map plumbing */

function MapClickHandler({
  enabled,
  onPick,
}: {
  enabled: boolean;
  onPick: (lat: number, lng: number) => void;
}): null {
  useMapEvents({
    click(event) {
      if (!enabled) {
        return;
      }
      onPick(event.latlng.lat, event.latlng.lng);
    },
  });
  return null;
}

function MapViewport({
  fitKey,
  points,
  focusLat,
  focusLng,
  focusSeq,
  focusZoom,
  focusedSpotId,
  getMarker,
}: {
  fitKey: string;
  points: L.LatLngTuple[];
  focusLat: number | null;
  focusLng: number | null;
  focusSeq: number;
  focusZoom: number;
  focusedSpotId: string | null;
  getMarker: (spotId: string) => L.Marker | null;
}): null {
  const map = useMap();
  const pointsRef = useRef(points);
  pointsRef.current = points;
  const getMarkerRef = useRef(getMarker);
  getMarkerRef.current = getMarker;
  const skipInitialFitRef = useRef(focusLat !== null && focusLng !== null);

  useEffect(() => {
    if (skipInitialFitRef.current) {
      skipInitialFitRef.current = false;
      return;
    }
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
    map.fitBounds(L.latLngBounds(current).pad(0.18), { animate: false });
  }, [fitKey, map]);

  useEffect(() => {
    if (focusLat === null || focusLng === null) {
      return;
    }
    map.stop();
    map.flyTo([focusLat, focusLng], Math.max(map.getZoom(), focusZoom), { duration: 0.45 });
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
    // `focusSeq` lets a repeated request for the same target re-run the fly.
  }, [focusLat, focusLng, focusSeq, focusZoom, focusedSpotId, map]);

  return null;
}

/* ------------------------------------------------------------------- view */

export interface MapFocusSpot {
  spotId: string;
  /** Bumped on every request so repeated clicks re-focus the same spot. */
  seq: number;
}

export interface MapViewProps {
  planner: TripPlanner;
  onEditSpot: (spot: Spot) => void;
  onRequestCreateAt: (lat: number, lng: number) => void;
  onSelectCluster?: (clusterKey: string) => void;
  focusClusterKey?: string | null;
  /** Spot the sidebar asked to reveal on the map. */
  focusSpot?: MapFocusSpot | null;
  className?: string;
}

export function MapView({
  planner,
  onEditSpot,
  onRequestCreateAt,
  onSelectCluster,
  focusClusterKey = null,
  focusSpot = null,
  className = '',
}: MapViewProps): React.JSX.Element {
  const { t } = useTranslation();
  const { base, activeTrip, clusters, settings, routeMode, pinsEnabled } = planner;
  const [showBase, setShowBase] = useState(true);
  const markerRefs = useRef(new Map<string, L.Marker | null>());

  const isCorridor = settings.algorithm === ClusteringAlgorithm.CORRIDOR;

  const baseIcon = useMemo(() => buildBaseIcon(), []);

  const orderedByCluster = useMemo(() => {
    const map = new Map<string, Spot[]>();
    for (const cluster of clusters) {
      map.set(cluster.key, planner.orderedSpots(cluster));
    }
    return map;
  }, [clusters, planner]);

  const spotIcons = useMemo(() => {
    const spotMap = new Map<string, L.DivIcon>();
    for (const cluster of clusters) {
      const style = styleForClusterKey(cluster.key, clusters);
      const ordered = orderedByCluster.get(cluster.key) ?? [];
      ordered.forEach((spot, index) => {
        spotMap.set(spot.id, buildSpotIcon(index + 1, style.color, spot.visited === true));
      });
    }
    return spotMap;
  }, [clusters, orderedByCluster]);

  const fitPoints = useMemo<L.LatLngTuple[]>(() => {
    const points: L.LatLngTuple[] = [];
    if (base) {
      points.push([base.lat, base.lng]);
    }
    for (const spot of planner.visibleSpots) {
      points.push([spot.lat, spot.lng]);
    }
    return points;
  }, [base, planner.visibleSpots]);

  const fitKey = `${activeTrip?.id ?? 'none'}|${settings.algorithm}|${fitPoints.length}`;

  const focusedSpot = useMemo(
    () => (focusSpot ? planner.spotById.get(focusSpot.spotId) ?? null : null),
    [focusSpot, planner.spotById],
  );

  const focusPoint = useMemo(() => {
    if (focusedSpot) {
      return { lat: focusedSpot.lat, lng: focusedSpot.lng };
    }
    if (!focusClusterKey) {
      return null;
    }
    const cluster = clusters.find((candidate) => candidate.key === focusClusterKey);
    if (!cluster) {
      return null;
    }
    if (cluster.centroid) {
      return { lat: cluster.centroid.lat, lng: cluster.centroid.lng };
    }
    const firstSpot = firstSpotOf(cluster, planner);
    return firstSpot ? { lat: firstSpot.lat, lng: firstSpot.lng } : null;
  }, [focusedSpot, focusClusterKey, clusters, planner]);

  const focusSeq = focusSpot?.seq ?? 0;
  const focusZoom = focusedSpot ? 16 : 14;

  const polylines = useMemo(
    () =>
      clusters
        .map((cluster) => ({
          cluster,
          style: styleForClusterKey(cluster.key, clusters),
          route: planner.routeOfCluster(cluster.key),
        }))
        .map((entry) => ({ ...entry, positions: buildPolylinePositions(entry.route, entry.cluster, planner) }))
        .filter((entry) => entry.positions.length >= 2),
    // `planner` is already a fresh object each render; narrow deps keep this cheap.
    [clusters, planner],
  );

  return (
    <div className={`relative h-full w-full ${className}`}>
      <MapContainer
        center={DEFAULT_CENTER}
        zoom={DEFAULT_ZOOM}
        scrollWheelZoom
        zoomControl={false}
        className={pinsEnabled ? 'cursor-crosshair' : undefined}
      >
        <TileLayer url={OSM_TILE_URL} attribution={OSM_ATTRIBUTION} maxZoom={19} />
        <MapClickHandler
          enabled={pinsEnabled}
          onPick={(lat, lng) => onRequestCreateAt(Number(lat.toFixed(6)), Number(lng.toFixed(6)))}
        />
        <MapViewport
          fitKey={fitKey}
          points={fitPoints}
          focusLat={focusPoint?.lat ?? null}
          focusLng={focusPoint?.lng ?? null}
          focusSeq={focusSeq}
          focusZoom={focusZoom}
          focusedSpotId={focusedSpot?.id ?? null}
          getMarker={(spotId) => markerRefs.current.get(spotId) ?? null}
        />

        {isCorridor && base ? (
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

        {polylines.map(({ cluster, style, route, positions }) => (
          <Polyline
            key={`route-${cluster.key}`}
            positions={positions}
            pathOptions={{
              color: style.color,
              weight: route?.source === 'osrm' ? 5 : 4,
              opacity: route?.source === 'osrm' ? 0.92 : 0.72,
              dashArray: route?.source === 'osrm' ? undefined : STRAIGHT_DASH,
              lineCap: 'round',
              lineJoin: 'round',
            }}
          />
        ))}

        {base && showBase ? (
          <Marker position={[base.lat, base.lng]} icon={baseIcon} zIndexOffset={250}>
            <Tooltip direction="top" offset={[0, -14]} opacity={1} className="map-tooltip">
              {activeTrip?.baseName ?? t('common.base')}
            </Tooltip>
            <Popup
              className="map-popup"
              closeButton={false}
              autoPan
              autoPanPaddingTopLeft={[16, 110]}
              autoPanPaddingBottomRight={[16, 24]}
            >
              <div className="px-4 py-3">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-violet-500">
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

        {clusters.flatMap((cluster) => {
          const style = styleForClusterKey(cluster.key, clusters);
          const ordered = orderedByCluster.get(cluster.key) ?? [];
          return ordered.map((spot, index) => (
            <Marker
              key={`spot-${spot.id}`}
              position={[spot.lat, spot.lng]}
              icon={spotIcons.get(spot.id) ?? buildSpotIcon(index + 1, style.color, spot.visited === true)}
              zIndexOffset={300 + index}
              ref={(instance) => {
                markerRefs.current.set(spot.id, instance);
              }}
              eventHandlers={{ click: () => onSelectCluster?.(cluster.key) }}
            >
              <Popup
                className="map-popup"
                closeButton={false}
                autoPan
                autoPanPaddingTopLeft={[16, 110]}
                autoPanPaddingBottomRight={[16, 24]}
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
          ));
        })}
      </MapContainer>

      <div className="pointer-events-none absolute inset-0 z-[1000]">
        <div className="pointer-events-auto absolute right-3 top-3 flex flex-col items-end gap-2">
          <div className="w-[252px] rounded-xl bg-white/95 p-1 shadow-lg ring-1 ring-slate-900/10 backdrop-blur">
            <Segmented
              ariaLabel={t('map.routeModeAria')}
              size="sm"
              value={routeMode}
              onChange={planner.setRouteMode}
              options={[
                { value: 'osrm', label: t('map.routeOsrm') },
                { value: 'straight', label: t('map.routeStraight') },
              ]}
            />
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => planner.setPinsEnabled(!pinsEnabled)}
              aria-pressed={pinsEnabled}
              title={t('map.pinTooltip')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[11px] font-semibold shadow-lg ring-1 transition ${
                pinsEnabled
                  ? 'bg-brand-600 text-white ring-brand-700/30'
                  : 'bg-white/95 text-slate-600 ring-slate-900/10 hover:text-slate-900'
              }`}
            >
              <MapPin className="h-3.5 w-3.5" />
              {pinsEnabled ? t('map.pinningLabel') : t('map.clickToPin')}
            </button>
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
          </div>
          {planner.routesLoading ? (
            <span className="rounded-full bg-slate-900/80 px-2.5 py-1 text-[10px] font-semibold text-white">
              {t('map.routingLoading')}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- helpers */

function firstSpotOf(cluster: Cluster, planner: TripPlanner): Spot | null {
  for (const spotId of cluster.spotIds) {
    const spot = planner.spotById.get(spotId);
    if (spot) {
      return spot;
    }
  }
  return null;
}

function buildPolylinePositions(
  route: RoutePlan | null,
  cluster: Cluster,
  planner: TripPlanner,
): L.LatLngTuple[] {
  if (route && route.geometry.length >= 2) {
    return route.geometry.map(([lat, lng]) => [lat, lng] as L.LatLngTuple);
  }
  const points: L.LatLngTuple[] = [];
  if (planner.base) {
    points.push([planner.base.lat, planner.base.lng]);
  }
  for (const spot of planner.orderedSpots(cluster)) {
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

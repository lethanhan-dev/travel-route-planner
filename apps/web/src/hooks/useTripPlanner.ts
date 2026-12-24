import {
  ClusteringAlgorithm,
  DAY_CLUSTER_KEY_PREFIX,
  DEFAULT_CORE_RADIUS_KM,
  DEFAULT_EPS_KM,
  DEFAULT_SECTOR_DEG,
  ExportFormat,
  MAX_EPS_KM,
  MAX_TRIP_DAYS,
  MIN_EPS_KM,
  SpotCategory,
  UNSCHEDULED_DAY_KEY,
  buildDayClusters,
  buildGoogleMapsUrl,
  buildHaversineRoute,
  clusterSpots,
  dayClusterKey,
  filterDayClustersByDay,
  hasActiveCustomOrder,
  hasExplicitSpotDays,
  isClusterMetaEmpty,
  isDayClusterKey,
  isValidDayNumber,
  isValidStartTime,
  listTripDaysFromSpots,
  orderClusterSpots,
  orderRouteNearestNeighbor,
  parseDayClusterKey,
  resolveDayStartTime,
  resolveEffectiveSpotDays,
  type Cluster,
  type ClusterMetaEntry,
  type DayFilter,
  type GeoPoint,
  type MessageRef,
  type RoutePlan,
  type SampleTripTemplateId,
  type Spot,
  type Trip,
  type TripDaysSummary,
  type TripShareStatus,
} from '@travel-planner/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../contexts/AuthContext';
import { i18n, type AppLocale } from '../i18n';
import {
  describeApiError,
  type ApiClient,
  type BatchAssignSpotDaysPayload,
  type ClusterSchedulePayload,
  type CreateTripPayload,
  type SpotPayload,
  type UpdateTripPayload,
} from '../lib/api';
import { downloadTextFile, pickTextFile, slugifyFilename } from '../lib/download';
import {
  localizeCluster,
  localizeClusterName,
  localizeSpotName,
  localizeTrip,
  localizeTripTitle,
} from '../lib/localizeContent';
import {
  countSpotFilterOptions,
  filterTripSpots,
  hasActiveSpotFilters,
  type SpotFilterCounts,
} from '../lib/spotFilters';
import type { SpotVisitedFilter } from '../lib/spotList';
import { styleForClusterKey } from '../lib/clusterColors';
import { GuestTripLimitError, createGuestClient } from '../lib/guestStore';

export interface PlannerSettings {
  algorithm: ClusteringAlgorithm;
  epsKm: number;
  sectorDeg: number;
  coreRadiusKm: number;
}

export type PlannerViewMode = 'clusters' | 'days' | 'all';

export interface SpotDraft {
  name: string;
  address?: string | null;
  lat: number;
  lng: number;
  category: SpotCategory;
  notes: string;
  openingHours?: string | null;
  isCustomName?: boolean;
  manualClusterId?: string | null;
  dayNumber?: number | null;
}

export interface BaseDraft {
  name: string;
  lat: number;
  lng: number;
}

export interface ClusterPreview {
  key: string;
  name: string;
  color: string;
  badge: string;
}

export interface MutatedSpotNotice {
  spotId: string;
  clusterKey: string | null;
  kind: 'added' | 'updated';
  seq: number;
}

/** Describes how a trip's spot list changed while editing. */
export interface TripSpotsDiff {
  added: SpotPayload[];
  removedIds: string[];
  updatedCategories: Array<{ id: string; category: SpotCategory }>;
  updatedNames?: Array<{ id: string; name: string }>;
}

export type ToastKind = 'success' | 'error' | 'info';

export interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
}

export interface PlannerSnapshot {
  trips: Trip[];
  activeTrip: Trip | null;
  activeTripId: string | null;
  spots: Spot[];
  visibleSpots: Spot[];
  clusters: Cluster[];
  allClusters: Cluster[];
  viewMode: PlannerViewMode;
  isDayRouteMode: boolean;
  fullGeoClusters: Cluster[];
  allGeoClusters: Cluster[];
  allDayClusters: Cluster[];
  effectiveSpotDays: Map<string, number | null>;
  extraDays: number[];
  dayFilter: DayFilter;
  tripDays: TripDaysSummary;
  spotById: Map<string, Spot>;
  settings: PlannerSettings;
  routes: Record<string, RoutePlan>;
  routesLoading: boolean;
  categoryFilter: string;
  visitedFilter: SpotVisitedFilter;
  openNowOnly: boolean;
  hasActiveSpotFilter: boolean;
  spotFilterCounts: SpotFilterCounts;
  loading: boolean;
  loaded: boolean;
  saving: boolean;
  error: string | null;
  toast: Toast | null;
  hasBase: boolean;
  base: GeoPoint | null;
  hasManualClusters: boolean;
  lastMutatedSpot: MutatedSpotNotice | null;
}

export interface PlannerActions {
  client: ApiClient;
  reload: (preferredTripId?: string | null) => Promise<void>;
  selectTrip: (tripId: string) => void;
  createTrip: (payload: CreateTripPayload) => Promise<Trip>;
  updateTrip: (tripId: string, payload: UpdateTripPayload, spotDiff?: TripSpotsDiff) => Promise<Trip>;
  updateTripShare: (enabled: boolean, regenerate?: boolean) => Promise<TripShareStatus | null>;
  deleteTrip: (tripId: string) => Promise<void>;
  seedDalat: () => Promise<void>;
  seedTemplate: (templateId: SampleTripTemplateId) => Promise<void>;
  setSettings: (patch: Partial<PlannerSettings>) => void;
  setCategoryFilter: (id: string) => void;
  setVisitedFilter: (filter: SpotVisitedFilter) => void;
  setOpenNowOnly: (openNow: boolean) => void;
  setDayFilter: (filter: DayFilter) => void;
  setViewMode: (mode: PlannerViewMode) => void;
  resetSpotFilters: () => void;
  dismissToast: () => void;
  notify: (message: string, kind?: ToastKind) => void;
  createSpot: (draft: SpotDraft) => Promise<Spot | null>;
  updateSpotById: (spotId: string, draft: SpotDraft) => Promise<Spot | null>;
  deleteSpotById: (spotId: string) => Promise<void>;
  toggleVisited: (spot: Spot) => Promise<void>;
  moveSpotToCluster: (spot: Spot, clusterKey: string | null) => Promise<void>;
  renameCluster: (clusterKey: string, name: string) => Promise<void>;
  hasCustomOrder: (cluster: Cluster) => boolean;
  reorderCluster: (clusterKey: string, spotIds: string[]) => void;
  resetClusterOrder: (clusterKey: string) => Promise<void>;
  updateBase: (draft: BaseDraft) => Promise<void>;
  clearManualClusters: () => Promise<void>;
  exportTrip: (format: ExportFormat) => Promise<void>;
  importTrip: () => Promise<void>;
  orderedSpots: (cluster: Cluster) => Spot[];
  spotsOfCluster: (cluster: Cluster) => Spot[];
  googleMapsFor: (cluster: Cluster) => { url: string; waypointCount: number; warnings: MessageRef[] };
  routeOfCluster: (clusterKey: string) => RoutePlan | null;
  retryRoutes: () => void;
  clusterScheduleOf: (clusterKey: string) => { dayNumber: number | null; startTime: string | null };
  updateClusterSchedule: (clusterKey: string, patch: ClusterSchedulePayload) => Promise<void>;
  /** Removes an itinerary day, moving its groups (and all later days) back one day. */
  deleteDay: (dayNumber: number) => Promise<void>;
  geoClusterOfSpot: (spotId: string) => ClusterPreview | null;
  addDay: () => number;
  assignSpotsToDay: (dayNumber: number, selectedSpotIds: readonly string[]) => Promise<boolean>;
  assignManySpotsToDay: (
    spotIds: readonly string[],
    dayNumber: number | null,
  ) => Promise<boolean>;
  setSpotDay: (spotId: string, dayNumber: number | null) => Promise<void>;
  assignClusterToDay: (
    clusterKey: string,
    dayNumber: number | null,
    mode?: 'all' | 'unscheduledOnly',
  ) => Promise<void>;
  updateTripStartDate: (startDate: string | null) => Promise<void>;
  previewClusterForSpot: (draft: {
    id?: string;
    lat: number;
    lng: number;
    category?: SpotCategory;
    manualClusterId?: string | null;
  }) => ClusterPreview | null;
}

export type TripPlanner = PlannerSnapshot & PlannerActions;

const SETTINGS_DEBOUNCE_MS = 350;
const ROUTE_DEBOUNCE_MS = 350;
const ROUTE_CACHE_MAX = 200;
const ROUTE_RETRY_DELAYS_MS = [2_000, 5_000, 12_000] as const;

function stopCoordSignature(stops: readonly { lat: number; lng: number }[]): string {
  return stops.map((s) => `${s.lat.toFixed(5)},${s.lng.toFixed(5)}`).join('|');
}

function hasDistinctStops(stops: readonly { lat: number; lng: number }[]): boolean {
  if (stops.length < 2) {
    return false;
  }
  const first = stops[0];
  if (!first) {
    return false;
  }
  return stops.some(
    (s) => Math.abs(s.lat - first.lat) > 1e-5 || Math.abs(s.lng - first.lng) > 1e-5,
  );
}

/** Slider bounds mirrored by the settings panel. */
export const MIN_CORE_RADIUS_KM = 0.5;
export const MAX_CORE_RADIUS_KM = 10;
export const MIN_SECTOR_DEG = 15;
export const MAX_SECTOR_DEG = 120;

function settingsFromTrip(trip: Trip | null): PlannerSettings {
  return {
    algorithm: trip?.algorithm ?? ClusteringAlgorithm.DBSCAN,
    epsKm: trip?.epsKm ?? DEFAULT_EPS_KM,
    sectorDeg: trip?.sectorDeg ?? DEFAULT_SECTOR_DEG,
    coreRadiusKm: trip?.coreRadiusKm ?? DEFAULT_CORE_RADIUS_KM,
  };
}

function baseOf(trip: Trip | null): GeoPoint | null {
  if (!trip) {
    return null;
  }
  if (typeof trip.baseLat === 'number' && typeof trip.baseLng === 'number') {
    return { lat: trip.baseLat, lng: trip.baseLng };
  }
  return null;
}

function replaceSpot(trip: Trip, spot: Spot): Trip {
  const exists = trip.spots.some((candidate) => candidate.id === spot.id);
  return {
    ...trip,
    spots: exists
      ? trip.spots.map((candidate) => (candidate.id === spot.id ? spot : candidate))
      : [...trip.spots, spot],
  };
}

function upsertTrip(trips: Trip[], trip: Trip): Trip[] {
  const exists = trips.some((candidate) => candidate.id === trip.id);
  if (!exists) {
    return [trip, ...trips];
  }
  return trips.map((candidate) => (candidate.id === trip.id ? trip : candidate));
}

function mergeMeta(meta: readonly ClusterMetaEntry[], entry: ClusterMetaEntry): ClusterMetaEntry[] {
  const rest = meta.filter((candidate) => candidate.clusterKey !== entry.clusterKey);
  return [...rest, entry];
}

/**
 * Reconciles a server `ClusterMetaEntry` back into the local list. Empty rows
 * (no name and no order) are removed so the local state mirrors the database.
 */
function reconcileMeta(
  meta: readonly ClusterMetaEntry[],
  entry: ClusterMetaEntry,
): ClusterMetaEntry[] {
  if (isClusterMetaEmpty(entry)) {
    return meta.filter((candidate) => candidate.clusterKey !== entry.clusterKey);
  }
  return mergeMeta(meta, entry);
}

function dedupeIds(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const id of ids) {
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    result.push(id);
  }
  return result;
}

function clampEps(value: number): number {
  return Math.min(Math.max(value, MIN_EPS_KM), MAX_EPS_KM);
}

function clampCoreRadius(value: number): number {
  return Math.min(Math.max(value, MIN_CORE_RADIUS_KM), MAX_CORE_RADIUS_KM);
}

function clampSector(value: number): number {
  return Math.min(Math.max(value, MIN_SECTOR_DEG), MAX_SECTOR_DEG);
}

function applyDayAssignmentToTrip(trip: Trip, payload: BatchAssignSpotDaysPayload): Trip {
  const assignments = new Map<string, number | null>();
  for (const assignment of payload.assignments) {
    assignments.set(
      assignment.spotId,
      isValidDayNumber(assignment.dayNumber) ? assignment.dayNumber : null,
    );
  }

  const effectiveDayBySpotId = new Map<string, number | null>();
  for (const spot of trip.spots) {
    effectiveDayBySpotId.set(spot.id, isValidDayNumber(spot.dayNumber) ? spot.dayNumber : null);
  }
  for (const [spotId, dayNumber] of assignments) {
    effectiveDayBySpotId.set(spotId, dayNumber);
  }

  const spots = trip.spots.map((spot) => {
    if (!assignments.has(spot.id)) {
      return spot;
    }
    return { ...spot, dayNumber: assignments.get(spot.id) ?? null };
  });

  let clusterMeta: ClusterMetaEntry[] = [];
  for (const meta of trip.clusterMeta) {
    let next: ClusterMetaEntry = meta;
    const parsedDay = parseDayClusterKey(meta.clusterKey);
    if (typeof parsedDay === 'number') {
      const currentOrder = meta.customOrder ?? [];
      const prunedOrder = currentOrder.filter(
        (spotId) => effectiveDayBySpotId.get(spotId) === parsedDay,
      );
      if (prunedOrder.length !== currentOrder.length) {
        next = { ...next, customOrder: prunedOrder };
      }
    }
    if (
      payload.clearLegacyClusterDays === true &&
      !isDayClusterKey(meta.clusterKey) &&
      next.dayNumber !== null &&
      next.dayNumber !== undefined
    ) {
      next = { ...next, dayNumber: null };
    }
    if (!isClusterMetaEmpty(next)) {
      clusterMeta.push(next);
    }
  }

  if (payload.dayStartTimes) {
    for (const patch of payload.dayStartTimes) {
      if (!isValidDayNumber(patch.dayNumber)) {
        continue;
      }
      const key = dayClusterKey(patch.dayNumber);
      const index = clusterMeta.findIndex((meta) => meta.clusterKey === key);
      const existing = index >= 0 ? clusterMeta[index] : undefined;
      const next: ClusterMetaEntry = {
        clusterKey: key,
        customName: existing?.customName ?? '',
        customOrder: existing?.customOrder ? [...existing.customOrder] : [],
        dayNumber: existing?.dayNumber ?? null,
        startTime: isValidStartTime(patch.startTime) ? patch.startTime : null,
      };
      if (isClusterMetaEmpty(next)) {
        clusterMeta = clusterMeta.filter((meta) => meta.clusterKey !== key);
      } else if (index >= 0) {
        clusterMeta = clusterMeta.map((meta, position) => (position === index ? next : meta));
      } else {
        clusterMeta = [...clusterMeta, next];
      }
    }
  }

  return { ...trip, spots, clusterMeta };
}

function applyDeleteDayToTrip(trip: Trip, dayNumber: number): Trip {
  const spots = trip.spots.map((spot) => {
    const current = isValidDayNumber(spot.dayNumber) ? spot.dayNumber : null;
    if (current === null) {
      return spot;
    }
    if (current === dayNumber) {
      return { ...spot, dayNumber: null };
    }
    if (current > dayNumber) {
      return { ...spot, dayNumber: current - 1 };
    }
    return spot;
  });

  const removedKey = dayClusterKey(dayNumber);
  const clusterMeta: ClusterMetaEntry[] = [];
  for (const meta of trip.clusterMeta) {
    if (meta.clusterKey === removedKey) {
      continue;
    }
    const parsedDay = parseDayClusterKey(meta.clusterKey);
    if (typeof parsedDay === 'number' && parsedDay > dayNumber) {
      clusterMeta.push({ ...meta, clusterKey: dayClusterKey(parsedDay - 1) });
      continue;
    }
    if (isDayClusterKey(meta.clusterKey)) {
      clusterMeta.push(meta);
      continue;
    }
    const legacyDay = isValidDayNumber(meta.dayNumber) ? meta.dayNumber : null;
    if (legacyDay === null || legacyDay < dayNumber) {
      clusterMeta.push(meta);
      continue;
    }
    const nextDay = legacyDay === dayNumber ? null : legacyDay - 1;
    const next: ClusterMetaEntry = { ...meta, dayNumber: nextDay };
    if (!isClusterMetaEmpty(next)) {
      clusterMeta.push(next);
    }
  }

  return { ...trip, spots, clusterMeta };
}

/**
 * Builds the baseline payload needed to materialize legacy geo-cluster day
 * assignments onto explicit `spot.dayNumber` values on the first spot-day write.
 */
export function buildLegacyMaterializePayload(rawTrip: Trip): BatchAssignSpotDaysPayload | null {
  if (hasExplicitSpotDays(rawTrip.spots)) {
    return null;
  }
  const legacyMeta = rawTrip.clusterMeta.filter(
    (meta) =>
      !meta.clusterKey.startsWith(DAY_CLUSTER_KEY_PREFIX) && isValidDayNumber(meta.dayNumber),
  );
  if (legacyMeta.length === 0) {
    return null;
  }

  const geoClusters = clusterSpots(
    rawTrip.spots,
    baseOf(rawTrip),
    settingsFromTrip(rawTrip),
    rawTrip.clusterMeta,
  );
  const effective = resolveEffectiveSpotDays(rawTrip.spots, geoClusters, rawTrip.clusterMeta);
  const assignments = rawTrip.spots.map((spot) => ({
    spotId: spot.id,
    dayNumber: effective.get(spot.id) ?? null,
  }));

  const earliestByDay = new Map<number, string>();
  for (const meta of legacyMeta) {
    if (!isValidDayNumber(meta.dayNumber) || !isValidStartTime(meta.startTime)) {
      continue;
    }
    const existing = earliestByDay.get(meta.dayNumber);
    if (existing === undefined || meta.startTime < existing) {
      earliestByDay.set(meta.dayNumber, meta.startTime);
    }
  }
  const dayStartTimes = Array.from(earliestByDay.entries())
    .sort(([a], [b]) => a - b)
    .map(([dayNumber, startTime]) => ({ dayNumber, startTime }));

  return {
    assignments,
    clearLegacyClusterDays: true,
    ...(dayStartTimes.length > 0 ? { dayStartTimes } : {}),
  };
}

export interface UseTripPlannerOptions {
  onGuestLimitReached?: () => void;
}

export function useTripPlanner(options: UseTripPlannerOptions = {}): TripPlanner {
  const { client: remoteClient, status, isGuest, lastMigration, clearLastMigration } = useAuth();
  const { i18n: activeI18n } = useTranslation();
  const locale: AppLocale = activeI18n.language === 'en' ? 'en' : 'vi';

  const onGuestLimitReachedRef = useRef(options.onGuestLimitReached);
  onGuestLimitReachedRef.current = options.onGuestLimitReached;

  const lastMigrationRef = useRef(lastMigration);
  lastMigrationRef.current = lastMigration;

  const client = useMemo(
    () => (isGuest ? createGuestClient(remoteClient) : remoteClient),
    [isGuest, remoteClient],
  );

  const [trips, setTrips] = useState<Trip[]>([]);
  const [activeTripId, setActiveTripId] = useState<string | null>(null);
  const [settings, setSettingsState] = useState<PlannerSettings>(() => settingsFromTrip(null));
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [visitedFilter, setVisitedFilter] = useState<SpotVisitedFilter>('all');
  const [openNowOnly, setOpenNowOnly] = useState(false);
  const [openNowTick, setOpenNowTick] = useState(() => Date.now());
  const [dayFilter, setDayFilter] = useState<DayFilter>('all');
  const [viewMode, setViewMode] = useState<PlannerViewMode>('clusters');
  const [extraDays, setExtraDays] = useState<number[]>([]);
  const [routes, setRoutes] = useState<Record<string, RoutePlan>>({});
  const [routesKey, setRoutesKey] = useState('');
  const [routesLoading, setRoutesLoading] = useState(false);
  const [routeRetryNonce, setRouteRetryNonce] = useState(0);
  const routeCacheRef = useRef<Map<string, RoutePlan>>(new Map());
  const autoRetryCountRef = useRef(0);
  const autoRetryTimerRef = useRef<number | null>(null);
  const lastRouteInputKeyRef = useRef('');
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);

  const toastIdRef = useRef(0);
  const skipSettingsSyncRef = useRef(true);
  const mutatedSeqRef = useRef(0);
  const [lastMutatedSpot, setLastMutatedSpot] = useState<MutatedSpotNotice | null>(null);

  const orderSeqRef = useRef<Map<string, number>>(new Map());
  const scheduleSeqRef = useRef<Map<string, number>>(new Map());
  const dayMutationSeqRef = useRef(0);
  const activeTripIdRef = useRef<string | null>(activeTripId);
  const orderTimersRef = useRef<Map<string, number>>(new Map());
  const orderBaselineRef = useRef<Map<string, ClusterMetaEntry | null>>(new Map());

  useEffect(() => {
    if (!lastMutatedSpot) {
      return;
    }
    const timer = window.setTimeout(() => setLastMutatedSpot(null), 4_000);
    return () => window.clearTimeout(timer);
  }, [lastMutatedSpot]);

  useEffect(() => {
    setLastMutatedSpot(null);
  }, [activeTripId]);

  useEffect(() => {
    activeTripIdRef.current = activeTripId;
    return () => {
      for (const timer of orderTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      orderTimersRef.current.clear();
      orderSeqRef.current.clear();
      scheduleSeqRef.current.clear();
      orderBaselineRef.current.clear();
    };
  }, [activeTripId]);

  useEffect(() => {
    setCategoryFilter('all');
    setVisitedFilter('all');
    setOpenNowOnly(false);
    setDayFilter('all');
    setViewMode('clusters');
    setExtraDays([]);
  }, [activeTripId]);

  useEffect(() => {
    if (!openNowOnly) {
      return;
    }
    setOpenNowTick(Date.now());
    const timer = window.setInterval(() => setOpenNowTick(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [openNowOnly]);

  const notify = useCallback((message: string, kind: ToastKind = 'info') => {
    toastIdRef.current += 1;
    setToast({ id: toastIdRef.current, kind, message });
  }, []);

  const dismissToast = useCallback(() => setToast(null), []);

  const resetSpotFilters = useCallback(() => {
    setCategoryFilter('all');
    setVisitedFilter('all');
    setOpenNowOnly(false);
  }, []);

  const localizedTrips = useMemo(
    () => trips.map((trip) => localizeTrip(trip, locale)),
    [trips, locale],
  );

  const rawActiveTrip = useMemo(
    () => trips.find((trip) => trip.id === activeTripId) ?? null,
    [trips, activeTripId],
  );

  const activeTrip = useMemo(
    () => localizedTrips.find((trip) => trip.id === activeTripId) ?? null,
    [localizedTrips, activeTripId],
  );

  const spots = activeTrip?.spots ?? [];
  const base = baseOf(activeTrip);
  const clusterMeta = activeTrip?.clusterMeta ?? [];

  const customOrderByKey = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const entry of clusterMeta) {
      if (entry.customOrder && entry.customOrder.length > 0) {
        map.set(entry.clusterKey, entry.customOrder);
      }
    }
    return map;
  }, [clusterMeta]);

  const customOrderOf = useCallback(
    (clusterKey: string): string[] | undefined => customOrderByKey.get(clusterKey),
    [customOrderByKey],
  );

  const spotFilters = useMemo(
    () => ({ category: categoryFilter, visited: visitedFilter, openNowOnly }),
    [categoryFilter, visitedFilter, openNowOnly],
  );
  const hasActiveSpotFilter = hasActiveSpotFilters(spotFilters);
  const filterNow = useMemo(() => new Date(openNowTick), [openNowTick]);
  const visibleSpots = useMemo(
    () => filterTripSpots(spots, spotFilters, filterNow),
    [spots, spotFilters, filterNow],
  );
  const spotFilterCounts = useMemo(() => countSpotFilterOptions(spots, filterNow), [spots, filterNow]);

  const fullGeoClusters = useMemo(
    () =>
      clusterSpots(spots, base, settings, clusterMeta).map((cluster) =>
        localizeCluster(cluster, locale),
      ),
    [spots, base, settings, clusterMeta, locale],
  );

  const allGeoClusters = useMemo(
    () =>
      clusterSpots(visibleSpots, base, settings, clusterMeta).map((cluster) =>
        localizeCluster(cluster, locale),
      ),
    [visibleSpots, base, settings, clusterMeta, locale],
  );

  const effectiveSpotDays = useMemo(
    () => resolveEffectiveSpotDays(spots, fullGeoClusters, clusterMeta),
    [spots, fullGeoClusters, clusterMeta],
  );

  const tripDays = useMemo(
    () =>
      listTripDaysFromSpots(spots, fullGeoClusters, clusterMeta, {
        startDate: activeTrip?.startDate,
        extraDays,
      }),
    [spots, fullGeoClusters, clusterMeta, activeTrip?.startDate, extraDays],
  );

  const allDayClusters = useMemo(() => {
    const dayClusters = buildDayClusters(visibleSpots, fullGeoClusters, clusterMeta, {
      startDate: activeTrip?.startDate,
      extraDays,
      includeUnscheduled: true,
    });
    return dayClusters.map((cluster) => {
      const parsedDay = parseDayClusterKey(cluster.key);
      let name = cluster.name;
      if (typeof parsedDay === 'number') {
        name = i18n.t('itinerary.dayLabel', { day: parsedDay });
      } else if (parsedDay === 'unscheduled') {
        name = i18n.t('itinerary.unscheduled');
      }
      return { ...cluster, name, spotIds: [...cluster.spotIds] };
    });
    // `locale` keeps localized day labels in sync when the language changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleSpots, fullGeoClusters, clusterMeta, activeTrip?.startDate, extraDays, locale]);

  const isDayRouteMode = viewMode === 'days' || dayFilter !== 'all';

  const allClusters = useMemo(
    () => (isDayRouteMode ? allDayClusters : allGeoClusters),
    [isDayRouteMode, allDayClusters, allGeoClusters],
  );

  const clusters = useMemo(
    () => (isDayRouteMode ? filterDayClustersByDay(allDayClusters, dayFilter) : allGeoClusters),
    [isDayRouteMode, allDayClusters, allGeoClusters, dayFilter],
  );

  const spotById = useMemo(() => new Map(spots.map((spot) => [spot.id, spot])), [spots]);

  const geoClusterOfSpot = useCallback(
    (spotId: string): ClusterPreview | null => {
      const geoCluster = fullGeoClusters.find((cluster) => cluster.spotIds.includes(spotId));
      if (!geoCluster) {
        return null;
      }
      const style = styleForClusterKey(geoCluster.key, fullGeoClusters);
      return {
        key: geoCluster.key,
        name: geoCluster.name,
        color: style.color,
        badge: style.badge,
      };
    },
    [fullGeoClusters],
  );

  const addDay = useCallback((): number => {
    const maxDay = Math.max(0, ...tripDays.days, ...extraDays);
    const nextDay = Math.min(MAX_TRIP_DAYS, maxDay + 1);
    const alreadyExists = tripDays.days.includes(nextDay) || extraDays.includes(nextDay);
    setExtraDays((current) => (current.includes(nextDay) ? current : [...current, nextDay]));
    if (!alreadyExists) {
      notify(i18n.t('itinerary.dayAddedToast', { day: nextDay }), 'info');
    }
    return nextDay;
  }, [tripDays.days, extraDays, notify]);

  const previewClusterForSpot = useCallback(
    (draft: {
      id?: string;
      lat: number;
      lng: number;
      category?: SpotCategory;
      manualClusterId?: string | null;
    }): ClusterPreview | null => {
      const previewId = draft.id ?? '__preview__';
      const synthetic: Spot = {
        id: previewId,
        tripId: activeTripId ?? '',
        name: '',
        lat: draft.lat,
        lng: draft.lng,
        category: draft.category ?? SpotCategory.LANDMARK,
        sortOrder: 0,
        manualClusterId: draft.manualClusterId ?? null,
      };
      const exists = draft.id !== undefined && spots.some((spot) => spot.id === draft.id);
      const candidateSpots: Spot[] = exists
        ? spots.map((spot) => (spot.id === draft.id ? synthetic : spot))
        : [...spots, synthetic];
      const nextClusters = clusterSpots(candidateSpots, base, settings, clusterMeta);
      const found = nextClusters.find((cluster) => cluster.spotIds.includes(previewId));
      if (!found) {
        return null;
      }
      const style = styleForClusterKey(found.key, nextClusters);
      return {
        key: found.key,
        name: localizeClusterName(found.name, locale),
        color: style.color,
        badge: style.badge,
      };
    },
    [spots, base, settings, clusterMeta, activeTripId, locale],
  );

  /* ---------------------------------------------------------------- loading */

  const loadSeqRef = useRef(0);

  const loadTrips = useCallback(
    async (preferredId?: string | null) => {
      const seq = loadSeqRef.current + 1;
      loadSeqRef.current = seq;
      setLoading(true);
      setError(null);
      try {
        const list = await client.listTrips();
        if (loadSeqRef.current !== seq) {
          return;
        }
        setTrips(list);
        setActiveTripId((current) => {
          const wanted = preferredId ?? current;
          if (wanted && list.some((trip) => trip.id === wanted)) {
            return wanted;
          }
          return list[0]?.id ?? null;
        });
      } catch (caught) {
        if (loadSeqRef.current !== seq) {
          return;
        }
        const message = describeApiError(caught);
        setError(message);
        notify(message, 'error');
      } finally {
        if (loadSeqRef.current === seq) {
          setLoading(false);
          setLoaded(true);
        }
      }
    },
    [client, notify],
  );

  useEffect(() => {
    setLoaded(false);
    if (status !== 'authenticated' && status !== 'guest') {
      loadSeqRef.current += 1;
      setLoading(false);
      setTrips([]);
      setActiveTripId(null);
      return;
    }
    const preferredId =
      status === 'authenticated'
        ? (lastMigrationRef.current?.firstMigratedTripId ?? null)
        : null;
    void loadTrips(preferredId);
  }, [status, loadTrips]);

  useEffect(() => {
    if (status !== 'authenticated' || !lastMigration) {
      return;
    }
    if (lastMigration.migratedCount > 0 && lastMigration.failedCount === 0) {
      notify(i18n.t('guest.toastMigrated', { count: lastMigration.migratedCount }), 'success');
    } else if (lastMigration.migratedCount > 0 && lastMigration.failedCount > 0) {
      notify(
        i18n.t('guest.toastMigrationPartial', {
          migrated: lastMigration.migratedCount,
          failed: lastMigration.failedCount,
        }),
        'info',
      );
    } else if (lastMigration.failedCount > 0) {
      notify(i18n.t('guest.toastMigrationFailed'), 'error');
    }
    clearLastMigration();
  }, [status, lastMigration, notify, clearLastMigration]);

  useEffect(() => {
    skipSettingsSyncRef.current = true;
    setSettingsState(settingsFromTrip(activeTrip));
    setRoutes({});
    // Re-sync only when the selected trip changes, not on every edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTripId]);

  /* -------------------------------------------------------------- settings */

  const setSettings = useCallback((patch: Partial<PlannerSettings>) => {
    setSettingsState((current) => {
      const next: PlannerSettings = { ...current, ...patch };
      if (patch.epsKm !== undefined) {
        next.epsKm = clampEps(patch.epsKm);
      }
      if (patch.coreRadiusKm !== undefined) {
        next.coreRadiusKm = clampCoreRadius(patch.coreRadiusKm);
      }
      if (patch.sectorDeg !== undefined) {
        next.sectorDeg = clampSector(patch.sectorDeg);
      }
      return next;
    });
  }, []);

  const persistSettings = useCallback(
    async (tripId: string, payload: PlannerSettings) => {
      setSaving(true);
      try {
        const updated = await client.updateSettings(tripId, payload);
        setTrips((current) => upsertTrip(current, updated));
      } catch (caught) {
        notify(describeApiError(caught), 'error');
      } finally {
        setSaving(false);
      }
    },
    [client, notify],
  );

  useEffect(() => {
    if (!activeTripId || !activeTrip) {
      return;
    }
    if (skipSettingsSyncRef.current) {
      skipSettingsSyncRef.current = false;
      return;
    }
    const saved = settingsFromTrip(activeTrip);
    if (
      settings.algorithm === saved.algorithm &&
      settings.epsKm === saved.epsKm &&
      settings.sectorDeg === saved.sectorDeg &&
      settings.coreRadiusKm === saved.coreRadiusKm
    ) {
      return;
    }
    const tripId = activeTripId;
    const payload = settings;
    const timer = window.setTimeout(() => {
      void persistSettings(tripId, payload);
    }, SETTINGS_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
    // Deliberately keyed on `settings` & `activeTripId` (not `activeTrip` edits).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings, activeTripId, persistSettings]);

  /* ---------------------------------------------------------------- routes */

  const clustersRef = useRef(allClusters);
  clustersRef.current = allClusters;
  const spotByIdRef = useRef(spotById);
  spotByIdRef.current = spotById;
  const baseRef = useRef(base);
  baseRef.current = base;
  const clusterMetaRef = useRef(customOrderByKey);
  clusterMetaRef.current = customOrderByKey;
  const routesStateRef = useRef(routes);
  routesStateRef.current = routes;

  const clusterSignature = allClusters
    .map((cluster) => {
      const clusterSpots = cluster.spotIds
        .map((id) => spotById.get(id))
        .filter((spot): spot is Spot => spot !== undefined);
      const ordered = orderClusterSpots(clusterSpots, base, customOrderByKey.get(cluster.key)).spots;
      return `${cluster.key}:${ordered.map((spot) => spot.id).join(',')}`;
    })
    .join('|');
  const baseKey = base ? `${base.lat.toFixed(5)},${base.lng.toFixed(5)}` : 'none';
  const routeInputKey = `${baseKey}|${clusterSignature}`;

  const retryRoutes = useCallback(() => {
    if (autoRetryTimerRef.current !== null) {
      window.clearTimeout(autoRetryTimerRef.current);
      autoRetryTimerRef.current = null;
    }
    autoRetryCountRef.current = 0;
    setRouteRetryNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    const current = clustersRef.current;
    const lookup = spotByIdRef.current;
    const anchor = baseRef.current;
    const orderMap = clusterMetaRef.current;

    if (lastRouteInputKeyRef.current !== routeInputKey) {
      lastRouteInputKeyRef.current = routeInputKey;
      autoRetryCountRef.current = 0;
    }

    if (current.length === 0) {
      setRoutes({});
      setRoutesKey(routeInputKey);
      setRoutesLoading(false);
      return;
    }

    const collect = (cluster: Cluster): Spot[] =>
      cluster.spotIds
        .map((id) => lookup.get(id))
        .filter((spot): spot is Spot => spot !== undefined);

    const orderFor = (cluster: Cluster): string[] | undefined => orderMap.get(cluster.key);

    const controller = new AbortController();
    let cancelled = false;
    setRoutesLoading(true);

    const timer = window.setTimeout(() => {
      const stopsForCluster = current.map((cluster) => {
        const ordered = orderClusterSpots(collect(cluster), anchor, orderFor(cluster)).spots;
        return anchor
          ? [{ lat: anchor.lat, lng: anchor.lng, name: 'Base' }, ...ordered.map((spot) => ({ lat: spot.lat, lng: spot.lng, name: spot.name }))]
          : ordered.map((spot) => ({ lat: spot.lat, lng: spot.lng, name: spot.name }));
      });

      const requests = current.map(async (cluster, index) => {
        const stops = stopsForCluster[index] ?? [];
        if (cluster.key === UNSCHEDULED_DAY_KEY || stops.length < 2) {
          return [cluster.key, buildHaversineRoute(collect(cluster), anchor, orderFor(cluster))] as const;
        }
        const sig = stopCoordSignature(stops);
        const cached = routeCacheRef.current.get(sig);
        if (cached) {
          return [cluster.key, cached] as const;
        }
        const plan = await client.route(stops, controller.signal);
        if (plan.source === 'osrm') {
          if (routeCacheRef.current.size >= ROUTE_CACHE_MAX) {
            const oldestKey = routeCacheRef.current.keys().next().value;
            if (oldestKey !== undefined) {
              routeCacheRef.current.delete(oldestKey);
            }
          }
          routeCacheRef.current.set(sig, plan);
        }
        return [cluster.key, plan] as const;
      });

      Promise.allSettled(requests)
        .then((results) => {
          if (cancelled) {
            return;
          }
          const next: Record<string, RoutePlan> = {};
          let hadUnexpectedFallback = false;
          results.forEach((result, index) => {
            const cluster = current[index];
            if (!cluster) {
              return;
            }
            const expectsOsrm =
              cluster.key !== UNSCHEDULED_DAY_KEY &&
              hasDistinctStops(stopsForCluster[index] ?? []);
            if (result.status === 'fulfilled') {
              next[result.value[0]] = result.value[1];
              if (expectsOsrm && result.value[1].source === 'haversine') {
                hadUnexpectedFallback = true;
              }
              return;
            }
            if (result.reason instanceof DOMException && result.reason.name === 'AbortError') {
              return;
            }
            next[cluster.key] = buildHaversineRoute(collect(cluster), anchor, orderFor(cluster));
            if (expectsOsrm) {
              hadUnexpectedFallback = true;
            }
          });
          setRoutes(next);
          setRoutesKey(routeInputKey);
          if (
            hadUnexpectedFallback &&
            autoRetryCountRef.current < ROUTE_RETRY_DELAYS_MS.length
          ) {
            const retryDelay = ROUTE_RETRY_DELAYS_MS[autoRetryCountRef.current];
            if (retryDelay !== undefined) {
              autoRetryTimerRef.current = window.setTimeout(() => {
                autoRetryTimerRef.current = null;
                setRouteRetryNonce((n) => n + 1);
              }, retryDelay);
              autoRetryCountRef.current += 1;
            }
          }
        })
        .finally(() => {
          if (!cancelled) {
            setRoutesLoading(false);
          }
        });
    }, ROUTE_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      if (autoRetryTimerRef.current !== null) {
        window.clearTimeout(autoRetryTimerRef.current);
        autoRetryTimerRef.current = null;
      }
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [clusterSignature, routeInputKey, baseKey, client, routeRetryNonce]);

  useEffect(() => {
    const onOnline = (): void => {
      const currentRoutes = routesStateRef.current;
      const hasFallback = Object.entries(currentRoutes).some(
        ([key, plan]) =>
          key !== UNSCHEDULED_DAY_KEY &&
          plan.source === 'haversine' &&
          plan.totalDistanceKm > 0,
      );
      if (hasFallback) {
        retryRoutes();
      }
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [retryRoutes]);

  /* ----------------------------------------------------------------- trips */

  const selectTrip = useCallback((tripId: string) => {
    setActiveTripId(tripId);
  }, []);

  const createTrip = useCallback(
    async (payload: CreateTripPayload): Promise<Trip> => {
      setSaving(true);
      try {
        const created = await client.createTrip({
          ...payload,
          title: payload.title.trim(),
        });
        setTrips((current) => upsertTrip(current, created));
        setActiveTripId(created.id);
        notify(i18n.t('toasts.tripCreated'), 'success');
        return created;
      } catch (caught) {
        if (caught instanceof GuestTripLimitError) {
          onGuestLimitReachedRef.current?.();
          throw caught;
        }
        notify(describeApiError(caught), 'error');
        throw caught;
      } finally {
        setSaving(false);
      }
    },
    [client, notify],
  );

  const deleteTrip = useCallback(
    async (tripId: string) => {
      setSaving(true);
      try {
        await client.deleteTrip(tripId);
        const fallbackId = trips.filter((trip) => trip.id !== tripId)[0]?.id ?? null;
        setTrips((current) => current.filter((trip) => trip.id !== tripId));
        setActiveTripId((active) => (active === tripId ? fallbackId : active));
        notify(i18n.t('toasts.tripDeleted'), 'success');
      } catch (caught) {
        notify(describeApiError(caught), 'error');
      } finally {
        setSaving(false);
      }
    },
    [client, notify, trips],
  );

  const seedTemplate = useCallback(
    async (templateId: SampleTripTemplateId) => {
      setSaving(true);
      try {
        const created = await client.seedTemplate(templateId);
        setTrips((current) => upsertTrip(current, created));
        setActiveTripId(created.id);
        notify(
          i18n.t('templates.toastCreated', { title: localizeTripTitle(created.title, locale) }),
          'success',
        );
      } catch (caught) {
        if (caught instanceof GuestTripLimitError) {
          onGuestLimitReachedRef.current?.();
          return;
        }
        notify(describeApiError(caught), 'error');
      } finally {
        setSaving(false);
      }
    },
    [client, locale, notify],
  );

  const seedDalat = useCallback(async () => {
    await seedTemplate('dalat');
  }, [seedTemplate]);

  /* ----------------------------------------------------------------- spots */

  const createSpot = useCallback(
    async (draft: SpotDraft): Promise<Spot | null> => {
      if (!activeTripId) {
        return null;
      }
      const payload: SpotPayload = {
        name: draft.name.trim(),
        lat: draft.lat,
        lng: draft.lng,
        category: draft.category,
        notes: draft.notes.trim().length > 0 ? draft.notes.trim() : null,
        ...(draft.address !== undefined
          ? { address: draft.address?.trim() || null }
          : {}),
        ...(draft.openingHours !== undefined
          ? { openingHours: draft.openingHours?.trim() || null }
          : {}),
        ...(draft.isCustomName !== undefined ? { isCustomName: draft.isCustomName } : {}),
      };
      if (draft.manualClusterId !== undefined) {
        payload.manualClusterId = draft.manualClusterId;
      }
      if (draft.dayNumber !== undefined) {
        payload.dayNumber = draft.dayNumber;
      }
      try {
        const created = await client.createSpot(activeTripId, payload);
        setTrips((current) =>
          current.map((trip) => (trip.id === activeTripId ? replaceSpot(trip, created) : trip)),
        );
        const nextSpots = activeTrip ? replaceSpot(activeTrip, created).spots : [created];
        const targetCluster =
          clusterSpots(nextSpots, base, settings, clusterMeta).find((cluster) =>
            cluster.spotIds.includes(created.id),
          ) ?? null;
        mutatedSeqRef.current += 1;
        setLastMutatedSpot({
          spotId: created.id,
          clusterKey: targetCluster?.key ?? null,
          kind: 'added',
          seq: mutatedSeqRef.current,
        });
        const spotName = localizeSpotName(created.name, locale);
        notify(
          targetCluster
            ? i18n.t('toasts.spotAddedToCluster', {
                name: spotName,
                cluster: localizeClusterName(targetCluster.name, locale),
              })
            : i18n.t('toasts.spotAdded', { name: spotName }),
          'success',
        );
        return created;
      } catch (caught) {
        notify(describeApiError(caught), 'error');
        return null;
      }
    },
    [activeTripId, activeTrip, base, settings, clusterMeta, client, locale, notify],
  );

  const updateSpotById = useCallback(
    async (spotId: string, draft: SpotDraft): Promise<Spot | null> => {
      if (!activeTripId) {
        return null;
      }
      const payload: SpotPayload = {
        name: draft.name.trim(),
        lat: draft.lat,
        lng: draft.lng,
        category: draft.category,
        notes: draft.notes.trim().length > 0 ? draft.notes.trim() : null,
        ...(draft.address !== undefined
          ? { address: draft.address?.trim() || null }
          : {}),
        ...(draft.openingHours !== undefined
          ? { openingHours: draft.openingHours?.trim() || null }
          : {}),
        ...(draft.isCustomName !== undefined ? { isCustomName: draft.isCustomName } : {}),
      };
      if (draft.dayNumber !== undefined) {
        payload.dayNumber = draft.dayNumber;
      }
      const prevSpots = activeTrip?.spots ?? [];
      const prevCluster =
        clusterSpots(prevSpots, base, settings, clusterMeta).find((cluster) =>
          cluster.spotIds.includes(spotId),
        ) ?? null;
      try {
        const updated = await client.updateSpot(activeTripId, spotId, payload);
        setTrips((current) =>
          current.map((trip) => (trip.id === activeTripId ? replaceSpot(trip, updated) : trip)),
        );
        const nextSpots = activeTrip ? replaceSpot(activeTrip, updated).spots : [updated];
        const nextCluster =
          clusterSpots(nextSpots, base, settings, clusterMeta).find((cluster) =>
            cluster.spotIds.includes(updated.id),
          ) ?? null;
        mutatedSeqRef.current += 1;
        setLastMutatedSpot({
          spotId: updated.id,
          clusterKey: nextCluster?.key ?? null,
          kind: 'updated',
          seq: mutatedSeqRef.current,
        });
        const spotName = localizeSpotName(updated.name, locale);
        if (nextCluster && prevCluster && nextCluster.key !== prevCluster.key) {
          notify(
            i18n.t('toasts.spotUpdatedMovedCluster', {
              name: spotName,
              cluster: localizeClusterName(nextCluster.name, locale),
            }),
            'success',
          );
        } else if (nextCluster) {
          notify(
            i18n.t('toasts.spotUpdatedInCluster', {
              name: spotName,
              cluster: localizeClusterName(nextCluster.name, locale),
            }),
            'success',
          );
        } else {
          notify(i18n.t('toasts.spotUpdated'), 'success');
        }
        return updated;
      } catch (caught) {
        notify(describeApiError(caught), 'error');
        return null;
      }
    },
    [activeTripId, activeTrip, base, settings, clusterMeta, client, locale, notify],
  );

  const deleteSpotById = useCallback(
    async (spotId: string) => {
      if (!activeTripId) {
        return;
      }
      const previous = trips;
      setTrips((current) =>
        current.map((trip) =>
          trip.id === activeTripId
            ? { ...trip, spots: trip.spots.filter((spot) => spot.id !== spotId) }
            : trip,
        ),
      );
      try {
        await client.deleteSpot(activeTripId, spotId);
        notify(i18n.t('toasts.spotDeleted'), 'success');
      } catch (caught) {
        setTrips(previous);
        notify(describeApiError(caught), 'error');
      }
    },
    [activeTripId, client, notify, trips],
  );

  const toggleVisited = useCallback(
    async (spot: Spot) => {
      if (!activeTripId) {
        return;
      }
      const rawSpot = rawActiveTrip?.spots.find((candidate) => candidate.id === spot.id) ?? spot;
      const nextVisited = rawSpot.visited !== true;
      setTrips((current) =>
        current.map((trip) => {
          if (trip.id !== activeTripId) {
            return trip;
          }
          const existing = trip.spots.find((candidate) => candidate.id === spot.id) ?? rawSpot;
          return replaceSpot(trip, { ...existing, visited: nextVisited });
        }),
      );
      try {
        const updated = await client.updateSpot(activeTripId, spot.id, { visited: nextVisited });
        setTrips((current) =>
          current.map((trip) => (trip.id === activeTripId ? replaceSpot(trip, updated) : trip)),
        );
      } catch (caught) {
        setTrips((current) =>
          current.map((trip) =>
            trip.id === activeTripId ? replaceSpot(trip, rawSpot) : trip,
          ),
        );
        notify(describeApiError(caught), 'error');
      }
    },
    [activeTripId, client, notify, rawActiveTrip],
  );

  const moveSpotToCluster = useCallback(
    async (spot: Spot, clusterKey: string | null) => {
      if (!activeTripId) {
        return;
      }
      const rawSpot = rawActiveTrip?.spots.find((candidate) => candidate.id === spot.id) ?? spot;
      const previous = rawSpot.manualClusterId ?? null;
      const target = clusterKey && clusterKey.length > 0 ? clusterKey : null;
      setTrips((current) =>
        current.map((trip) => {
          if (trip.id !== activeTripId) {
            return trip;
          }
          const existing = trip.spots.find((candidate) => candidate.id === spot.id) ?? rawSpot;
          return replaceSpot(trip, { ...existing, manualClusterId: target });
        }),
      );
      try {
        const updated = await client.updateSpot(activeTripId, spot.id, { manualClusterId: target });
        setTrips((current) =>
          current.map((trip) => (trip.id === activeTripId ? replaceSpot(trip, updated) : trip)),
        );
        notify(
          target ? i18n.t('toasts.spotMoved') : i18n.t('toasts.spotUnpinned'),
          'success',
        );
      } catch (caught) {
        setTrips((current) =>
          current.map((trip) => {
            if (trip.id !== activeTripId) {
              return trip;
            }
            const existing = trip.spots.find((candidate) => candidate.id === spot.id) ?? rawSpot;
            return replaceSpot(trip, { ...existing, manualClusterId: previous });
          }),
        );
        notify(describeApiError(caught), 'error');
      }
    },
    [activeTripId, client, notify, rawActiveTrip],
  );

  /* --------------------------------------------------------------- clusters */

  const renameCluster = useCallback(
    async (clusterKey: string, name: string) => {
      if (!activeTripId) {
        return;
      }
      const trimmed = name.trim();
      if (trimmed.length === 0) {
        return;
      }
      const existing = activeTrip?.clusterMeta.find((meta) => meta.clusterKey === clusterKey);
      const entry: ClusterMetaEntry = {
        clusterKey,
        customName: trimmed,
        customOrder: existing?.customOrder,
        dayNumber: existing?.dayNumber ?? null,
        startTime: existing?.startTime ?? null,
      };
      setTrips((current) =>
        current.map((trip) =>
          trip.id === activeTripId
            ? { ...trip, clusterMeta: mergeMeta(trip.clusterMeta, entry) }
            : trip,
        ),
      );
      try {
        const saved = await client.renameCluster(activeTripId, clusterKey, trimmed);
        setTrips((current) =>
          current.map((trip) =>
            trip.id === activeTripId
              ? { ...trip, clusterMeta: mergeMeta(trip.clusterMeta, saved) }
              : trip,
          ),
        );
      } catch (caught) {
        notify(describeApiError(caught), 'error');
        void loadTrips(activeTripId);
      }
    },
    [activeTrip, activeTripId, client, loadTrips, notify],
  );

  const reorderCluster = useCallback(
    (clusterKey: string, spotIds: string[]) => {
      if (!activeTripId) {
        return;
      }
      const tripId = activeTripId;
      const uniqueIds = dedupeIds(spotIds);
      const cluster = clustersRef.current.find((candidate) => candidate.key === clusterKey);
      const clusterSpots = cluster
        ? cluster.spotIds
            .map((id) => spotByIdRef.current.get(id))
            .filter((spot): spot is Spot => spot !== undefined)
        : [];
      const autoIds = orderRouteNearestNeighbor(clusterSpots, baseRef.current).spots.map(
        (spot) => spot.id,
      );
      const matchesAutoOrder =
        clusterSpots.length >= 2 &&
        uniqueIds.length === autoIds.length &&
        uniqueIds.every((id, index) => id === autoIds[index]);
      const effectiveIds = matchesAutoOrder ? [] : uniqueIds;
      const currentMeta =
        rawActiveTrip?.clusterMeta.find((meta) => meta.clusterKey === clusterKey) ?? null;
      if (!orderBaselineRef.current.has(clusterKey)) {
        orderBaselineRef.current.set(clusterKey, currentMeta);
      }

      const optimistic: ClusterMetaEntry = {
        clusterKey,
        customName: currentMeta?.customName ?? '',
        customOrder: effectiveIds,
        dayNumber: currentMeta?.dayNumber ?? null,
        startTime: currentMeta?.startTime ?? null,
      };
      setTrips((current) =>
        current.map((trip) => {
          if (trip.id !== tripId) {
            return trip;
          }
          if (effectiveIds.length === 0 && isClusterMetaEmpty(optimistic)) {
            return {
              ...trip,
              clusterMeta: trip.clusterMeta.filter((meta) => meta.clusterKey !== clusterKey),
            };
          }
          return { ...trip, clusterMeta: mergeMeta(trip.clusterMeta, optimistic) };
        }),
      );

      const pending = orderTimersRef.current.get(clusterKey);
      if (pending !== undefined) {
        window.clearTimeout(pending);
      }

      const seq = (orderSeqRef.current.get(clusterKey) ?? 0) + 1;
      orderSeqRef.current.set(clusterKey, seq);

      const timer = window.setTimeout(() => {
        orderTimersRef.current.delete(clusterKey);
        void (async () => {
          try {
            const saved = await client.reorderCluster(tripId, clusterKey, effectiveIds);
            if (seq !== orderSeqRef.current.get(clusterKey) || activeTripIdRef.current !== tripId) {
              return;
            }
            orderBaselineRef.current.delete(clusterKey);
            setTrips((current) =>
              current.map((trip) =>
                trip.id === tripId
                  ? { ...trip, clusterMeta: reconcileMeta(trip.clusterMeta, saved) }
                  : trip,
              ),
            );
          } catch (caught) {
            if (seq !== orderSeqRef.current.get(clusterKey) || activeTripIdRef.current !== tripId) {
              return;
            }
            const baseline = orderBaselineRef.current.get(clusterKey);
            orderBaselineRef.current.delete(clusterKey);
            setTrips((current) =>
              current.map((trip) => {
                if (trip.id !== tripId) {
                  return trip;
                }
                if (baseline) {
                  return { ...trip, clusterMeta: mergeMeta(trip.clusterMeta, baseline) };
                }
                return {
                  ...trip,
                  clusterMeta: trip.clusterMeta.filter((meta) => meta.clusterKey !== clusterKey),
                };
              }),
            );
            notify(describeApiError(caught), 'error');
          }
        })();
      }, 300);

      orderTimersRef.current.set(clusterKey, timer);
    },
    [activeTripId, client, notify, rawActiveTrip],
  );

  const resetClusterOrder = useCallback(
    async (clusterKey: string): Promise<void> => {
      if (!activeTripId) {
        return;
      }
      const tripId = activeTripId;
      const currentMeta =
        rawActiveTrip?.clusterMeta.find((meta) => meta.clusterKey === clusterKey) ?? null;

      const pending = orderTimersRef.current.get(clusterKey);
      if (pending !== undefined) {
        window.clearTimeout(pending);
        orderTimersRef.current.delete(clusterKey);
      }
      const seq = (orderSeqRef.current.get(clusterKey) ?? 0) + 1;
      orderSeqRef.current.set(clusterKey, seq);

      setTrips((current) =>
        current.map((trip) => {
          if (trip.id !== tripId) {
            return trip;
          }
          const clearedOrder: Pick<
            ClusterMetaEntry,
            'customName' | 'customOrder' | 'dayNumber' | 'startTime'
          > = {
            customName: currentMeta?.customName ?? '',
            customOrder: [],
            dayNumber: currentMeta?.dayNumber ?? null,
            startTime: currentMeta?.startTime ?? null,
          };
          if (!currentMeta || isClusterMetaEmpty(clearedOrder)) {
            return {
              ...trip,
              clusterMeta: trip.clusterMeta.filter((meta) => meta.clusterKey !== clusterKey),
            };
          }
          return {
            ...trip,
            clusterMeta: mergeMeta(trip.clusterMeta, {
              clusterKey,
              ...clearedOrder,
            }),
          };
        }),
      );

      try {
        const saved = await client.reorderCluster(tripId, clusterKey, []);
        if (seq === orderSeqRef.current.get(clusterKey) && activeTripIdRef.current === tripId) {
          orderBaselineRef.current.delete(clusterKey);
          setTrips((current) =>
            current.map((trip) =>
              trip.id === tripId
                ? { ...trip, clusterMeta: reconcileMeta(trip.clusterMeta, saved) }
                : trip,
            ),
          );
        }
        notify(i18n.t('toasts.orderReset'), 'success');
      } catch (caught) {
        if (seq === orderSeqRef.current.get(clusterKey) && activeTripIdRef.current === tripId) {
          const rollbackMeta = orderBaselineRef.current.has(clusterKey)
            ? (orderBaselineRef.current.get(clusterKey) ?? null)
            : currentMeta;
          orderBaselineRef.current.delete(clusterKey);
          setTrips((current) =>
            current.map((trip) => {
              if (trip.id !== tripId) {
                return trip;
              }
              if (rollbackMeta) {
                return { ...trip, clusterMeta: mergeMeta(trip.clusterMeta, rollbackMeta) };
              }
              return {
                ...trip,
                clusterMeta: trip.clusterMeta.filter((meta) => meta.clusterKey !== clusterKey),
              };
            }),
          );
        }
        notify(describeApiError(caught), 'error');
      }
    },
    [activeTripId, client, notify, rawActiveTrip],
  );

  const clusterScheduleOf = useCallback(
    (clusterKey: string): { dayNumber: number | null; startTime: string | null } => {
      const parsedDay = parseDayClusterKey(clusterKey);
      if (typeof parsedDay === 'number') {
        return {
          dayNumber: parsedDay,
          startTime: resolveDayStartTime(parsedDay, clusterMeta, fullGeoClusters),
        };
      }
      const meta = activeTrip?.clusterMeta.find((entry) => entry.clusterKey === clusterKey);
      return {
        dayNumber: meta?.dayNumber ?? null,
        startTime: meta?.startTime ?? null,
      };
    },
    [activeTrip, clusterMeta, fullGeoClusters],
  );

  const updateClusterSchedule = useCallback(
    async (clusterKey: string, patch: ClusterSchedulePayload): Promise<void> => {
      if (!activeTripId) {
        return;
      }
      const tripId = activeTripId;
      const previous =
        rawActiveTrip?.clusterMeta.find((meta) => meta.clusterKey === clusterKey) ?? null;
      const optimistic: ClusterMetaEntry = {
        clusterKey,
        customName: previous?.customName ?? '',
        customOrder: previous?.customOrder ? [...previous.customOrder] : [],
        dayNumber:
          patch.dayNumber !== undefined ? patch.dayNumber : (previous?.dayNumber ?? null),
        startTime:
          patch.startTime !== undefined ? patch.startTime : (previous?.startTime ?? null),
      };

      setTrips((current) =>
        current.map((trip) =>
          trip.id === tripId
            ? { ...trip, clusterMeta: reconcileMeta(trip.clusterMeta, optimistic) }
            : trip,
        ),
      );

      const seq = (scheduleSeqRef.current.get(clusterKey) ?? 0) + 1;
      scheduleSeqRef.current.set(clusterKey, seq);

      try {
        const saved = await client.updateClusterSchedule(tripId, clusterKey, patch);
        if (seq !== scheduleSeqRef.current.get(clusterKey) || activeTripIdRef.current !== tripId) {
          return;
        }
        setTrips((current) =>
          current.map((trip) =>
            trip.id === tripId
              ? { ...trip, clusterMeta: reconcileMeta(trip.clusterMeta, saved) }
              : trip,
          ),
        );
      } catch (caught) {
        if (seq !== scheduleSeqRef.current.get(clusterKey) || activeTripIdRef.current !== tripId) {
          return;
        }
        setTrips((current) =>
          current.map((trip) => {
            if (trip.id !== tripId) {
              return trip;
            }
            if (previous === null) {
              return {
                ...trip,
                clusterMeta: trip.clusterMeta.filter((meta) => meta.clusterKey !== clusterKey),
              };
            }
            return {
              ...trip,
              clusterMeta: mergeMeta(trip.clusterMeta, previous),
            };
          }),
        );
        notify(describeApiError(caught), 'error');
      }
    },
    [activeTripId, client, notify, rawActiveTrip],
  );

  const buildDayAssignmentPayload = useCallback(
    (overrides: ReadonlyMap<string, number | null>): BatchAssignSpotDaysPayload => {
      const legacyPayload = rawActiveTrip ? buildLegacyMaterializePayload(rawActiveTrip) : null;
      if (!legacyPayload) {
        return {
          assignments: Array.from(overrides.entries()).map(([spotId, dayNumber]) => ({
            spotId,
            dayNumber,
          })),
        };
      }
      const merged = new Map<string, number | null>();
      for (const assignment of legacyPayload.assignments) {
        merged.set(assignment.spotId, assignment.dayNumber);
      }
      for (const [spotId, dayNumber] of overrides) {
        merged.set(spotId, dayNumber);
      }
      return {
        assignments: Array.from(merged.entries()).map(([spotId, dayNumber]) => ({
          spotId,
          dayNumber,
        })),
        clearLegacyClusterDays: true,
        ...(legacyPayload.dayStartTimes ? { dayStartTimes: legacyPayload.dayStartTimes } : {}),
      };
    },
    [rawActiveTrip],
  );

  const commitDayAssignment = useCallback(
    async (tripId: string, payload: BatchAssignSpotDaysPayload): Promise<Trip | null> => {
      const previousTrip = rawActiveTrip;
      const seq = dayMutationSeqRef.current + 1;
      dayMutationSeqRef.current = seq;
      setTrips((current) =>
        current.map((trip) =>
          trip.id === tripId ? applyDayAssignmentToTrip(trip, payload) : trip,
        ),
      );
      try {
        const saved = await client.batchAssignSpotDays(tripId, payload);
        if (seq === dayMutationSeqRef.current && activeTripIdRef.current === tripId) {
          setTrips((current) =>
            current.map((trip) => (trip.id === tripId ? saved : trip)),
          );
        }
        return saved;
      } catch (caught) {
        if (seq === dayMutationSeqRef.current) {
          if (activeTripIdRef.current === tripId && previousTrip) {
            setTrips((current) =>
              current.map((trip) => (trip.id === tripId ? previousTrip : trip)),
            );
          }
          notify(describeApiError(caught), 'error');
        }
        return null;
      }
    },
    [client, notify, rawActiveTrip],
  );

  const assignSpotsToDay = useCallback(
    async (dayNumber: number, selectedSpotIds: readonly string[]): Promise<boolean> => {
      if (!activeTripId || !isValidDayNumber(dayNumber)) {
        return false;
      }
      const tripId = activeTripId;
      const existingIds = new Set(spots.map((spot) => spot.id));
      const selected = dedupeIds(selectedSpotIds).filter((spotId) => existingIds.has(spotId));
      const selectedSet = new Set(selected);
      const overrides = new Map<string, number | null>();
      for (const spotId of selected) {
        overrides.set(spotId, dayNumber);
      }
      for (const spot of spots) {
        if (effectiveSpotDays.get(spot.id) === dayNumber && !selectedSet.has(spot.id)) {
          overrides.set(spot.id, null);
        }
      }
      if (overrides.size === 0) {
        return true;
      }
      const payload = buildDayAssignmentPayload(overrides);
      const saved = await commitDayAssignment(tripId, payload);
      if (saved !== null) {
        notify(
          i18n.t('itinerary.daySpotsSavedToast', { count: selected.length, day: dayNumber }),
          'success',
        );
      }
      return saved !== null;
    },
    [
      activeTripId,
      buildDayAssignmentPayload,
      commitDayAssignment,
      effectiveSpotDays,
      notify,
      spots,
    ],
  );

  const setSpotDay = useCallback(
    async (spotId: string, dayNumber: number | null): Promise<void> => {
      if (!activeTripId) {
        return;
      }
      if (dayNumber !== null && !isValidDayNumber(dayNumber)) {
        return;
      }
      if (!spots.some((spot) => spot.id === spotId)) {
        return;
      }
      const tripId = activeTripId;
      const overrides = new Map<string, number | null>([[spotId, dayNumber]]);
      const payload = buildDayAssignmentPayload(overrides);
      const saved = await commitDayAssignment(tripId, payload);
      if (saved !== null) {
        if (dayNumber !== null) {
          notify(i18n.t('itinerary.daySpotMovedToast', { day: dayNumber }), 'success');
        } else {
          notify(i18n.t('itinerary.daySpotClearedToast'), 'info');
        }
      }
    },
    [activeTripId, buildDayAssignmentPayload, commitDayAssignment, notify, spots],
  );

  const assignManySpotsToDay = useCallback(
    async (spotIds: readonly string[], dayNumber: number | null): Promise<boolean> => {
      if (!activeTripId) {
        return false;
      }
      if (dayNumber !== null && !isValidDayNumber(dayNumber)) {
        return false;
      }
      const existingIds = new Set(spots.map((spot) => spot.id));
      const validIds = dedupeIds(spotIds).filter((spotId) => existingIds.has(spotId));
      if (validIds.length === 0) {
        return true;
      }
      const tripId = activeTripId;
      const overrides = new Map<string, number | null>();
      for (const spotId of validIds) {
        overrides.set(spotId, dayNumber);
      }
      const payload = buildDayAssignmentPayload(overrides);
      const saved = await commitDayAssignment(tripId, payload);
      if (saved !== null) {
        if (dayNumber !== null) {
          notify(
            i18n.t('itinerary.bulkAssignedDayToast', {
              count: validIds.length,
              day: dayNumber,
            }),
            'success',
          );
        } else {
          notify(
            i18n.t('itinerary.bulkClearedDayToast', { count: validIds.length }),
            'info',
          );
        }
      }
      return saved !== null;
    },
    [activeTripId, buildDayAssignmentPayload, commitDayAssignment, notify, spots],
  );

  const assignClusterToDay = useCallback(
    async (
      clusterKey: string,
      dayNumber: number | null,
      mode: 'all' | 'unscheduledOnly' = 'all',
    ): Promise<void> => {
      if (!activeTripId) {
        return;
      }
      if (dayNumber !== null && !isValidDayNumber(dayNumber)) {
        return;
      }
      const geoCluster = fullGeoClusters.find((cluster) => cluster.key === clusterKey);
      if (!geoCluster) {
        return;
      }
      const existingIds = new Set(spots.map((spot) => spot.id));
      const candidates = geoCluster.spotIds.filter((spotId) => {
        if (!existingIds.has(spotId)) {
          return false;
        }
        if (mode === 'unscheduledOnly') {
          return (effectiveSpotDays.get(spotId) ?? null) === null;
        }
        return true;
      });
      if (candidates.length === 0) {
        return;
      }
      const tripId = activeTripId;
      const overrides = new Map<string, number | null>();
      for (const spotId of candidates) {
        overrides.set(spotId, dayNumber);
      }
      const payload = buildDayAssignmentPayload(overrides);
      const saved = await commitDayAssignment(tripId, payload);
      if (saved !== null) {
        if (dayNumber !== null) {
          notify(
            i18n.t('itinerary.groupAssignedDayToast', {
              count: candidates.length,
              day: dayNumber,
            }),
            'success',
          );
        } else {
          notify(i18n.t('itinerary.groupClearedDayToast'), 'info');
        }
      }
    },
    [
      activeTripId,
      buildDayAssignmentPayload,
      commitDayAssignment,
      effectiveSpotDays,
      fullGeoClusters,
      notify,
      spots,
    ],
  );

  const deleteDay = useCallback(
    async (dayNumber: number): Promise<void> => {
      if (!isValidDayNumber(dayNumber) || !activeTripId) {
        return;
      }
      const tripId = activeTripId;
      const previousTrip = rawActiveTrip;
      const previousExtraDays = extraDays;
      const previousDayFilter = dayFilter;
      const seq = dayMutationSeqRef.current + 1;
      dayMutationSeqRef.current = seq;

      setTrips((current) =>
        current.map((trip) =>
          trip.id === tripId ? applyDeleteDayToTrip(trip, dayNumber) : trip,
        ),
      );
      setExtraDays((current) =>
        Array.from(
          new Set(
            current
              .filter((day) => day !== dayNumber)
              .map((day) => (day > dayNumber ? day - 1 : day)),
          ),
        ).sort((a, b) => a - b),
      );
      setDayFilter((current) => {
        if (current === dayNumber) {
          return 'all';
        }
        if (typeof current === 'number' && current > dayNumber) {
          return current - 1;
        }
        return current;
      });

      try {
        const saved = await client.deleteTripDay(tripId, dayNumber);
        if (seq !== dayMutationSeqRef.current || activeTripIdRef.current !== tripId) {
          return;
        }
        setTrips((current) =>
          current.map((trip) => (trip.id === tripId ? saved : trip)),
        );
      } catch (caught) {
        if (seq !== dayMutationSeqRef.current || activeTripIdRef.current !== tripId) {
          return;
        }
        if (previousTrip) {
          setTrips((current) =>
            current.map((trip) => (trip.id === tripId ? previousTrip : trip)),
          );
        }
        setExtraDays(previousExtraDays);
        setDayFilter(previousDayFilter);
        notify(describeApiError(caught), 'error');
      }
    },
    [activeTripId, client, dayFilter, extraDays, notify, rawActiveTrip],
  );

  const updateTripStartDate = useCallback(
    async (startDate: string | null): Promise<void> => {
      if (!activeTripId) {
        return;
      }
      const tripId = activeTripId;
      const previousStartDate = activeTrip?.startDate ?? null;
      setTrips((current) =>
        current.map((trip) => (trip.id === tripId ? { ...trip, startDate } : trip)),
      );
      try {
        const updated = await client.updateTrip(tripId, { startDate });
        setTrips((current) => upsertTrip(current, updated));
      } catch (caught) {
        setTrips((current) =>
          current.map((trip) =>
            trip.id === tripId ? { ...trip, startDate: previousStartDate } : trip,
          ),
        );
        notify(describeApiError(caught), 'error');
      }
    },
    [activeTrip?.startDate, activeTripId, client, notify],
  );

  /* ------------------------------------------------------------------ base */

  const updateBase = useCallback(
    async (draft: BaseDraft) => {
      if (!activeTripId) {
        return;
      }
      setSaving(true);
      try {
        const updated = await client.updateTrip(activeTripId, {
          baseName: draft.name.trim().length > 0 ? draft.name.trim() : null,
          base: { lat: draft.lat, lng: draft.lng },
        });
        setTrips((current) => upsertTrip(current, updated));
        notify(i18n.t('toasts.baseUpdated'), 'success');
      } catch (caught) {
        notify(describeApiError(caught), 'error');
      } finally {
        setSaving(false);
      }
    },
    [activeTripId, client, notify],
  );

  /** Saves trip metadata; rethrows so the modal can render inline API errors. */
  const updateTrip = useCallback(
    async (tripId: string, payload: UpdateTripPayload, spotDiff?: TripSpotsDiff) => {
      setSaving(true);
      try {
        // Persist the trip first so a `409 TRIP_DUPLICATE_TITLE` surfaces before
        // any spot mutation is applied.
        const updated = await client.updateTrip(tripId, payload);
        const hasSpotChanges =
          spotDiff !== undefined &&
          (spotDiff.removedIds.length > 0 ||
            spotDiff.updatedCategories.length > 0 ||
            (spotDiff.updatedNames?.length ?? 0) > 0 ||
            spotDiff.added.length > 0);

        if (!spotDiff || !hasSpotChanges) {
          setTrips((current) => upsertTrip(current, updated));
          notify(i18n.t('toasts.tripUpdated'), 'success');
          return updated;
        }

        const spotUpdates = new Map<string, SpotPayload>();
        for (const { id, category } of spotDiff.updatedCategories) {
          spotUpdates.set(id, { ...spotUpdates.get(id), category });
        }
        for (const { id, name } of spotDiff.updatedNames ?? []) {
          spotUpdates.set(id, { ...spotUpdates.get(id), name });
        }

        await Promise.all([
          ...spotDiff.removedIds.map((id) => client.deleteSpot(tripId, id)),
          ...Array.from(spotUpdates.entries()).map(([id, patch]) => client.updateSpot(tripId, id, patch)),
        ]);
        for (const spot of spotDiff.added) {
          await client.createSpot(tripId, spot);
        }

        const refreshed = await client.getTrip(tripId);
        setTrips((current) => upsertTrip(current, refreshed));
        notify(i18n.t('toasts.tripUpdated'), 'success');
        return refreshed;
      } catch (caught) {
        throw new Error(describeApiError(caught));
      } finally {
        setSaving(false);
      }
    },
    [client, notify],
  );

  /** Toggles or regenerates the public share link; rethrows so the modal renders inline errors. */
  const updateTripShare = useCallback(
    async (enabled: boolean, regenerate?: boolean): Promise<TripShareStatus | null> => {
      if (!activeTrip) {
        return null;
      }
      const tripId = activeTrip.id;
      const status = await client.updateTripShare(tripId, { enabled, regenerate });
      setTrips((current) =>
        current.map((trip) =>
          trip.id === tripId
            ? { ...trip, shareToken: status.shareToken, sharedAt: status.sharedAt }
            : trip,
        ),
      );
      if (!enabled) {
        notify(i18n.t('share.disabledToast'), 'info');
      } else if (regenerate) {
        notify(i18n.t('share.regeneratedToast'), 'success');
      } else {
        notify(i18n.t('share.enabledToast'), 'success');
      }
      return status;
    },
    [activeTrip, client, notify],
  );

  const hasManualClusters = useMemo(
    () => spots.some((spot) => (spot.manualClusterId ?? '').trim().length > 0),
    [spots],
  );

  /** Clears every manual cluster pin so auto-clustering takes over again. */
  const clearManualClusters = useCallback(async () => {
    if (!activeTripId) {
      return;
    }
    const rawSpots = rawActiveTrip?.spots ?? [];
    const pinned = rawSpots.filter((spot) => (spot.manualClusterId ?? '').trim().length > 0);
    if (pinned.length === 0) {
      return;
    }
    const previous = rawSpots;
    setSaving(true);
    setTrips((current) =>
      current.map((trip) =>
        trip.id === activeTripId
          ? {
              ...trip,
              spots: trip.spots.map((spot) =>
                (spot.manualClusterId ?? '').trim().length > 0
                  ? { ...spot, manualClusterId: null }
                  : spot,
              ),
            }
          : trip,
      ),
    );
    try {
      await Promise.all(
        pinned.map((spot) => client.updateSpot(activeTripId, spot.id, { manualClusterId: null })),
      );
      notify(i18n.t('toasts.manualClustersCleared'), 'success');
    } catch (caught) {
      setTrips((current) =>
        current.map((trip) =>
          trip.id === activeTripId ? { ...trip, spots: previous } : trip,
        ),
      );
      notify(describeApiError(caught), 'error');
    } finally {
      setSaving(false);
    }
  }, [activeTripId, client, notify, rawActiveTrip]);

  /* -------------------------------------------------------- export / import */

  const exportTrip = useCallback(
    async (format: ExportFormat) => {
      if (!activeTripId) {
        return;
      }
      try {
        const file = await client.exportTrip(activeTripId, format);
        const title = activeTrip?.title ?? (locale === 'en' ? 'trip' : 'chuyen-di');
        const extension = format === ExportFormat.CSV ? 'csv' : 'json';
        const fallback = `${slugifyFilename(title)}.${extension}`;
        downloadTextFile(
          file.filename.length > 0 ? file.filename : fallback,
          file.content,
          format === ExportFormat.CSV ? 'text/csv' : 'application/json',
        );
        notify(i18n.t('toasts.exported', { format: extension.toUpperCase() }), 'success');
      } catch (caught) {
        notify(describeApiError(caught), 'error');
      }
    },
    [activeTrip?.title, activeTripId, client, locale, notify],
  );

  const importTrip = useCallback(async () => {
    const picked = await pickTextFile('application/json,.json');
    if (!picked) {
      return;
    }
    let payload: unknown;
    try {
      payload = JSON.parse(picked.text);
    } catch {
      notify(i18n.t('toasts.invalidJson'), 'error');
      return;
    }
    try {
      const created = await client.importTrip(payload);
      setTrips((current) => upsertTrip(current, created));
      setActiveTripId(created.id);
      notify(i18n.t('toasts.imported'), 'success');
    } catch (caught) {
      if (caught instanceof GuestTripLimitError) {
        onGuestLimitReachedRef.current?.();
        return;
      }
      notify(describeApiError(caught), 'error');
    }
  }, [client, notify]);

  /* --------------------------------------------------------------- selectors */

  const spotsOfCluster = useCallback(
    (cluster: Cluster): Spot[] =>
      cluster.spotIds
        .map((id) => spotById.get(id))
        .filter((spot): spot is Spot => spot !== undefined),
    [spotById],
  );

  const orderedSpots = useCallback(
    (cluster: Cluster): Spot[] =>
      orderClusterSpots(spotsOfCluster(cluster), base, customOrderOf(cluster.key)).spots,
    [base, customOrderOf, spotsOfCluster],
  );

  const hasCustomOrder = useCallback(
    (cluster: Cluster): boolean =>
      hasActiveCustomOrder(cluster.spotIds, customOrderOf(cluster.key)),
    [customOrderOf],
  );

  const googleMapsFor = useCallback(
    (cluster: Cluster) => buildGoogleMapsUrl(orderedSpots(cluster), base),
    [base, orderedSpots],
  );

  const routeOfCluster = useCallback(
    (clusterKey: string): RoutePlan | null => routes[clusterKey] ?? null,
    [routes],
  );

  const routesStale = allClusters.length > 0 && routesKey !== routeInputKey;

  return {
    trips: localizedTrips,
    activeTrip,
    activeTripId,
    spots,
    visibleSpots,
    clusters,
    allClusters,
    viewMode,
    isDayRouteMode,
    fullGeoClusters,
    allGeoClusters,
    allDayClusters,
    effectiveSpotDays,
    extraDays,
    dayFilter,
    tripDays,
    spotById,
    settings,
    routes,
    routesLoading: routesLoading || routesStale,
    categoryFilter,
    visitedFilter,
    openNowOnly,
    hasActiveSpotFilter,
    spotFilterCounts,
    loading,
    loaded,
    saving,
    error,
    toast,
    hasBase: base !== null,
    base,
    hasManualClusters,
    lastMutatedSpot,
    client,
    reload: (preferredTripId?: string | null) => loadTrips(preferredTripId ?? activeTripId),
    selectTrip,
    createTrip,
    updateTrip,
    updateTripShare,
    deleteTrip,
    seedDalat,
    seedTemplate,
    setSettings,
    setCategoryFilter,
    setVisitedFilter,
    setOpenNowOnly,
    setDayFilter,
    setViewMode,
    resetSpotFilters,
    dismissToast,
    notify,
    createSpot,
    updateSpotById,
    deleteSpotById,
    toggleVisited,
    moveSpotToCluster,
    renameCluster,
    hasCustomOrder,
    reorderCluster,
    resetClusterOrder,
    updateBase,
    clearManualClusters,
    exportTrip,
    importTrip,
    orderedSpots,
    spotsOfCluster,
    googleMapsFor,
    routeOfCluster,
    retryRoutes,
    clusterScheduleOf,
    updateClusterSchedule,
    deleteDay,
    geoClusterOfSpot,
    addDay,
    assignSpotsToDay,
    assignManySpotsToDay,
    setSpotDay,
    assignClusterToDay,
    updateTripStartDate,
    previewClusterForSpot,
  };
}

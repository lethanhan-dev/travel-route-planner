import {
  ClusteringAlgorithm,
  DEFAULT_CORE_RADIUS_KM,
  DEFAULT_EPS_KM,
  DEFAULT_SECTOR_DEG,
  ExportFormat,
  MAX_EPS_KM,
  MIN_EPS_KM,
  SpotCategory,
  buildGoogleMapsUrl,
  buildHaversineRoute,
  clusterSpots,
  filterClustersByDay,
  hasActiveCustomOrder,
  isClusterMetaEmpty,
  listTripDays,
  orderClusterSpots,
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

export interface SpotDraft {
  name: string;
  lat: number;
  lng: number;
  category: SpotCategory;
  notes: string;
  openingHours?: string | null;
  isCustomName?: boolean;
  manualClusterId?: string | null;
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
  clusterScheduleOf: (clusterKey: string) => { dayNumber: number | null; startTime: string | null };
  updateClusterSchedule: (clusterKey: string, patch: ClusterSchedulePayload) => Promise<void>;
  /** Removes an itinerary day, moving its groups (and all later days) back one day. */
  deleteDay: (dayNumber: number) => Promise<void>;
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
  const [routes, setRoutes] = useState<Record<string, RoutePlan>>({});
  const [routesKey, setRoutesKey] = useState('');
  const [routesLoading, setRoutesLoading] = useState(false);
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

  const allClusters = useMemo(
    () =>
      clusterSpots(visibleSpots, base, settings, clusterMeta).map((cluster) =>
        localizeCluster(cluster, locale),
      ),
    [visibleSpots, base, settings, clusterMeta, locale],
  );

  const tripDays = useMemo(
    () => listTripDays(allClusters, clusterMeta, { startDate: activeTrip?.startDate }),
    [allClusters, clusterMeta, activeTrip?.startDate],
  );

  const clusters = useMemo(
    () => filterClustersByDay(allClusters, clusterMeta, dayFilter),
    [allClusters, clusterMeta, dayFilter],
  );

  const spotById = useMemo(() => new Map(spots.map((spot) => [spot.id, spot])), [spots]);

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

  useEffect(() => {
    const current = clustersRef.current;
    const lookup = spotByIdRef.current;
    const anchor = baseRef.current;
    const orderMap = clusterMetaRef.current;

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
      const requests = current.map(async (cluster) => {
        const ordered = orderClusterSpots(collect(cluster), anchor, orderFor(cluster)).spots;
        const stops = anchor
          ? [{ lat: anchor.lat, lng: anchor.lng, name: 'Base' }, ...ordered.map((spot) => ({ lat: spot.lat, lng: spot.lng, name: spot.name }))]
          : ordered.map((spot) => ({ lat: spot.lat, lng: spot.lng, name: spot.name }));
        if (stops.length < 2) {
          return [cluster.key, buildHaversineRoute(collect(cluster), anchor, orderFor(cluster))] as const;
        }
        const plan = await client.route(stops, controller.signal);
        return [cluster.key, plan] as const;
      });

      Promise.allSettled(requests)
        .then((results) => {
          if (cancelled) {
            return;
          }
          const next: Record<string, RoutePlan> = {};
          results.forEach((result, index) => {
            const cluster = current[index];
            if (!cluster) {
              return;
            }
            if (result.status === 'fulfilled') {
              next[result.value[0]] = result.value[1];
              return;
            }
            if (result.reason instanceof DOMException && result.reason.name === 'AbortError') {
              return;
            }
            next[cluster.key] = buildHaversineRoute(collect(cluster), anchor, orderFor(cluster));
          });
          setRoutes(next);
          setRoutesKey(routeInputKey);
        })
        .finally(() => {
          if (!cancelled) {
            setRoutesLoading(false);
          }
        });
    }, ROUTE_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [clusterSignature, routeInputKey, baseKey, client]);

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
        ...(draft.openingHours !== undefined
          ? { openingHours: draft.openingHours?.trim() || null }
          : {}),
        ...(draft.isCustomName !== undefined ? { isCustomName: draft.isCustomName } : {}),
      };
      if (draft.manualClusterId !== undefined) {
        payload.manualClusterId = draft.manualClusterId;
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
        ...(draft.openingHours !== undefined
          ? { openingHours: draft.openingHours?.trim() || null }
          : {}),
        ...(draft.isCustomName !== undefined ? { isCustomName: draft.isCustomName } : {}),
      };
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
      const currentMeta =
        rawActiveTrip?.clusterMeta.find((meta) => meta.clusterKey === clusterKey) ?? null;
      if (!orderBaselineRef.current.has(clusterKey)) {
        orderBaselineRef.current.set(clusterKey, currentMeta);
      }

      const optimistic: ClusterMetaEntry = {
        clusterKey,
        customName: currentMeta?.customName ?? '',
        customOrder: uniqueIds,
        dayNumber: currentMeta?.dayNumber ?? null,
        startTime: currentMeta?.startTime ?? null,
      };
      setTrips((current) =>
        current.map((trip) =>
          trip.id === tripId
            ? { ...trip, clusterMeta: mergeMeta(trip.clusterMeta, optimistic) }
            : trip,
        ),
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
            const saved = await client.reorderCluster(tripId, clusterKey, uniqueIds);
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
      const meta = activeTrip?.clusterMeta.find((entry) => entry.clusterKey === clusterKey);
      return {
        dayNumber: meta?.dayNumber ?? null,
        startTime: meta?.startTime ?? null,
      };
    },
    [activeTrip],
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

  const deleteDay = useCallback(
    async (dayNumber: number): Promise<void> => {
      if (!Number.isInteger(dayNumber) || dayNumber < 1 || !activeTripId) {
        return;
      }
      const tripId = activeTripId;
      const previousMeta = rawActiveTrip?.clusterMeta ?? [];
      const previousDayFilter = dayFilter;

      const affected: Array<{
        clusterKey: string;
        patch: ClusterSchedulePayload;
        entry: ClusterMetaEntry;
        seq: number;
      }> = [];

      for (const original of previousMeta) {
        let nextDay: number | null;
        if (original.dayNumber === dayNumber) {
          nextDay = null;
        } else if (typeof original.dayNumber === 'number' && original.dayNumber > dayNumber) {
          nextDay = original.dayNumber - 1;
        } else {
          continue;
        }
        const startTime = original.startTime ?? null;
        affected.push({
          clusterKey: original.clusterKey,
          patch: { dayNumber: nextDay, startTime },
          entry: { ...original, dayNumber: nextDay, startTime },
          seq: 0,
        });
      }

      setDayFilter((current) => {
        if (current === dayNumber) {
          return 'all';
        }
        if (typeof current === 'number' && current > dayNumber) {
          return current - 1;
        }
        return current;
      });

      if (affected.length === 0) {
        return;
      }

      setTrips((current) =>
        current.map((trip) => {
          if (trip.id !== tripId) {
            return trip;
          }
          let nextMeta = trip.clusterMeta;
          for (const item of affected) {
            nextMeta = reconcileMeta(nextMeta, item.entry);
          }
          return { ...trip, clusterMeta: nextMeta };
        }),
      );

      for (const item of affected) {
        const seq = (scheduleSeqRef.current.get(item.clusterKey) ?? 0) + 1;
        scheduleSeqRef.current.set(item.clusterKey, seq);
        item.seq = seq;
      }

      try {
        const saved = await Promise.all(
          affected.map((item) =>
            client.updateClusterSchedule(tripId, item.clusterKey, item.patch),
          ),
        );
        if (activeTripIdRef.current !== tripId) {
          return;
        }
        const savedByKey = new Map(saved.map((entry) => [entry.clusterKey, entry]));
        setTrips((current) =>
          current.map((trip) => {
            if (trip.id !== tripId) {
              return trip;
            }
            let nextMeta = trip.clusterMeta;
            for (const item of affected) {
              if (item.seq !== scheduleSeqRef.current.get(item.clusterKey)) {
                continue;
              }
              const savedEntry = savedByKey.get(item.clusterKey);
              if (!savedEntry) {
                continue;
              }
              nextMeta = reconcileMeta(nextMeta, savedEntry);
            }
            return { ...trip, clusterMeta: nextMeta };
          }),
        );
      } catch (caught) {
        if (activeTripIdRef.current === tripId) {
          const previousByKey = new Map(
            previousMeta.map((entry) => [entry.clusterKey, entry]),
          );
          setTrips((current) =>
            current.map((trip) => {
              if (trip.id !== tripId) {
                return trip;
              }
              let nextMeta = trip.clusterMeta;
              for (const item of affected) {
                if (item.seq !== scheduleSeqRef.current.get(item.clusterKey)) {
                  continue;
                }
                const rollback = previousByKey.get(item.clusterKey);
                if (rollback) {
                  nextMeta = mergeMeta(nextMeta, rollback);
                } else {
                  nextMeta = nextMeta.filter((meta) => meta.clusterKey !== item.clusterKey);
                }
              }
              return { ...trip, clusterMeta: nextMeta };
            }),
          );
          setDayFilter(previousDayFilter);
        }
        notify(describeApiError(caught), 'error');
      }
    },
    [activeTripId, client, dayFilter, notify, rawActiveTrip],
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
    clusterScheduleOf,
    updateClusterSchedule,
    deleteDay,
    updateTripStartDate,
    previewClusterForSpot,
  };
}

import 'maplibre-gl/dist/maplibre-gl.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  BookmarkPlus,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Link2Off,
  List as ListIcon,
  Loader2,
  Map as MapIcon,
  MapPin,
  X,
} from 'lucide-react';
import {
  UNSCHEDULED_DAY_KEY,
  buildDayClusters,
  buildGoogleMapsUrl,
  buildHaversineRoute,
  clusterSpots,
  filterClustersByDay,
  filterDayClustersByDay,
  isValidDayNumber,
  listTripDaysFromSpots,
  orderClusterSpots,
  parseDayClusterKey,
  resolveDayStartTime,
  resolveEffectiveSpotDays,
  type Cluster,
  type ClusterMetaEntry,
  type ClusterScheduleContext,
  type DayFilter,
  type GeoPoint,
  type RoutePlan,
  type SharedTrip,
  type Spot,
  type TripDaysSummary,
} from '@travel-planner/shared';
import { useAuth } from '../contexts/AuthContext';
import type { AppLocale } from '../i18n';
import { ApiError, describeApiError } from '../lib/api';
import { dayToneForNumber, styleForClusterKey, withAlpha } from '../lib/clusterColors';
import { formatClockTime, formatDuration, formatKm } from '../lib/format';
import { localizeCluster, localizeSharedTrip } from '../lib/localizeContent';
import {
  GUEST_MAX_TRIPS,
  GuestTripLimitError,
  countGuestTrips,
  saveSharedTripAsGuest,
} from '../lib/guestStore';
import { navigateTo, parseShareToken, setPendingCloneToken } from '../lib/routes';
import { AuthForm } from './AuthView';
import { DayCalendarBadge } from './DayBadge';
import { DayFilterBar, formatDayChipLabel, formatDepartureDateLabel } from './DayFilterBar';
import { OpeningHoursBadge } from './OpeningHoursBadge';
import { SharedTripMap } from './SharedTripMap';
import { EmptyState, LanguageSwitcher, Modal, Segmented, Spinner } from './common';

const DESKTOP_QUERY = '(min-width: 768px)';

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState<boolean>(() =>
    typeof window === 'undefined' ? true : window.matchMedia(query).matches,
  );

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const media = window.matchMedia(query);
    const onChange = (event: MediaQueryListEvent): void => setMatches(event.matches);
    setMatches(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [query]);

  return matches;
}

type ClusterTone = ReturnType<typeof styleForClusterKey>;

/**
 * Converts the public shared payload into the local `Spot[]` shape in memory
 * only. `visited` is always `false` and never read from the payload.
 */
export function sharedTripToSpots(sharedTrip: SharedTrip): Spot[] {
  return sharedTrip.spots.map((spot, index) => ({
    id: spot.id,
    tripId: 'shared',
    name: spot.name,
    lat: spot.lat,
    lng: spot.lng,
    category: spot.category,
    notes: spot.notes ?? null,
    openingHours: spot.openingHours ?? null,
    visited: false,
    manualClusterId: spot.manualClusterId ?? null,
    dayNumber: isValidDayNumber(spot.dayNumber) ? spot.dayNumber : null,
    sortOrder: typeof spot.sortOrder === 'number' ? spot.sortOrder : index,
  }));
}

export interface SharedSpotAreaBadge {
  name: string;
  color: string;
  badge: string;
}

interface ReadOnlySpotListProps {
  ordered: readonly Spot[];
  tone: ClusterTone;
  schedule: ClusterScheduleContext;
  selectedSpotId?: string | null;
  onSelectSpot?: (spotId: string) => void;
  spotArea?: (spotId: string) => SharedSpotAreaBadge | null;
  spotDayOf?: (spotId: string) => number | null;
}

function ReadOnlySpotList({
  ordered,
  tone,
  schedule,
  selectedSpotId = null,
  onSelectSpot,
  spotArea,
  spotDayOf,
}: ReadOnlySpotListProps): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <ol className="divide-y divide-slate-50">
      {ordered.map((spot, index) => {
        const area = spotArea ? spotArea(spot.id) : null;
        const spotDay = spotDayOf ? spotDayOf(spot.id) : null;
        const dayTone = spotDay !== null ? dayToneForNumber(spotDay) : null;
        const content = (
          <>
            <span
              className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold tabular-nums"
              style={{ background: tone.soft, color: tone.text }}
            >
              {index + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p className="break-words text-[12.5px] font-semibold leading-snug text-slate-900">
                {spot.name}
              </p>
              {area || spotDay !== null ? (
                <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-1">
                  {area ? (
                    <span
                      className="inline-flex max-w-full items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                      style={{ background: withAlpha(area.color, 0.12), color: area.color }}
                    >
                      <span className="shrink-0">{area.badge}</span>
                      <span className="truncate">{area.name}</span>
                    </span>
                  ) : null}
                  {spotDay !== null && dayTone ? (
                    <span
                      className="inline-flex shrink-0 items-center rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                      style={{ backgroundColor: dayTone.soft, color: dayTone.text }}
                    >
                      {t('itinerary.dayShortBadge', { day: spotDay })}
                    </span>
                  ) : null}
                </span>
              ) : null}
              {spot.openingHours ? (
                <OpeningHoursBadge
                  openingHours={spot.openingHours}
                  size="xs"
                  className="mt-0.5"
                  schedule={schedule}
                />
              ) : null}
              {spot.notes ? (
                <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-slate-500">
                  {spot.notes}
                </p>
              ) : null}
            </div>
          </>
        );

        if (onSelectSpot) {
          const isSelected = selectedSpotId === spot.id;
          return (
            <li key={spot.id}>
              <button
                type="button"
                onClick={() => onSelectSpot(spot.id)}
                aria-pressed={isSelected}
                className={`flex w-full items-start gap-2 px-3 py-2 text-left transition ${
                  isSelected ? 'bg-brand-50/70' : 'hover:bg-slate-50'
                }`}
              >
                {content}
              </button>
            </li>
          );
        }

        return (
          <li key={spot.id} className="flex items-start gap-2 px-3 py-2">
            {content}
          </li>
        );
      })}
    </ol>
  );
}

export interface SharedClusterCardProps {
  cluster: Cluster;
  allClusters: readonly Cluster[];
  ordered: readonly Spot[];
  route: RoutePlan | null;
  base: GeoPoint | null;
  startDate?: string | null;
  schedule: ClusterScheduleContext;
  meta?: ClusterMetaEntry | null;
  variant?: 'desktop' | 'mobile';
  highlighted?: boolean;
  onFocus?: () => void;
  selectedSpotId?: string | null;
  onSelectSpot?: (spotId: string) => void;
  /** Original geographic clusters, used to show area badges on day cards. */
  geoClusters?: readonly Cluster[];
  spotDayOf?: (spotId: string) => number | null;
}

/** Read-only cluster card used by both the desktop sidebar and mobile list. */
export function SharedClusterCard({
  cluster,
  allClusters,
  ordered,
  route,
  base,
  startDate = null,
  schedule,
  meta = null,
  variant = 'desktop',
  highlighted = false,
  onFocus,
  selectedSpotId = null,
  onSelectSpot,
  geoClusters,
  spotDayOf,
}: SharedClusterCardProps): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const style = styleForClusterKey(cluster.key, allClusters);
  const mapsUrl = buildGoogleMapsUrl(ordered, base).url;
  const parsedDay = parseDayClusterKey(cluster.key);
  const isDayCluster = typeof parsedDay === 'number';
  const dayNumber = isDayCluster ? parsedDay : (meta?.dayNumber ?? null);
  const startTime = schedule.startTime ?? meta?.startTime ?? null;
  const dayLabel = isValidDayNumber(dayNumber)
    ? formatDayChipLabel(dayNumber, startDate, variant === 'mobile' ? 'mobile' : 'desktop', t)
    : null;
  const timeLabel = startTime
    ? t('itinerary.departureTimeLabel', {
        time: formatClockTime(startTime, i18n.language),
      })
    : null;
  const summary = `${t('share.clusterSummary', {
    spots: ordered.length,
    distance: formatKm(route?.totalDistanceKm ?? null),
  })} · ${formatDuration(route?.totalDurationMin ?? null)}`;
  const headingTitle = isDayCluster && dayLabel ? dayLabel : cluster.name;
  const headingBadge =
    typeof parsedDay === 'number'
      ? t('itinerary.dayShortBadge', { day: parsedDay })
      : style.badge;
  const stripDayLabel = isDayCluster ? null : dayLabel;
  const spotArea = geoClusters
    ? (spotId: string): SharedSpotAreaBadge | null => {
        const geoCluster = geoClusters.find((candidate) => candidate.spotIds.includes(spotId));
        if (!geoCluster) {
          return null;
        }
        const geoStyle = styleForClusterKey(geoCluster.key, geoClusters);
        return { name: geoCluster.name, color: geoStyle.color, badge: geoStyle.badge };
      }
    : undefined;

  const heading = (
    <>
      {isDayCluster ? (
        <DayCalendarBadge dayNumber={parsedDay} color={style.color} />
      ) : (
        <span
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white"
          style={{ background: style.color }}
        >
          {headingBadge}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-semibold text-slate-900">
          {headingTitle}
        </span>
        <span className="block truncate text-[11px] text-slate-500">{summary}</span>
      </span>
    </>
  );

  return (
    <section
      className={`overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition ${
        highlighted ? 'ring-2 ring-brand-500/30' : ''
      }`}
      style={{ borderLeftColor: style.color, borderLeftWidth: 3 }}
    >
      <header className="flex items-center gap-2 px-2.5 py-2">
        {onFocus ? (
          <button
            type="button"
            onClick={onFocus}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
          >
            {heading}
          </button>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-2">{heading}</div>
        )}
      </header>

      {stripDayLabel || timeLabel ? (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 px-2.5 py-1.5">
          {stripDayLabel ? (
            <span className="inline-flex min-h-[24px] shrink-0 items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700">
              <CalendarDays className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{stripDayLabel}</span>
            </span>
          ) : null}
          {timeLabel ? (
            <span className="inline-flex min-h-[24px] shrink-0 items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700">
              <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">{timeLabel}</span>
            </span>
          ) : null}
        </div>
      ) : null}

      <div className="border-t border-slate-100">
        {ordered.length > 0 ? (
          <ReadOnlySpotList
            ordered={ordered}
            tone={style}
            schedule={schedule}
            selectedSpotId={selectedSpotId}
            onSelectSpot={onSelectSpot}
            spotArea={spotArea}
            spotDayOf={isDayCluster ? undefined : spotDayOf}
          />
        ) : null}
        <div className="border-t border-slate-100 p-3">
          <a
            href={mapsUrl}
            target="_blank"
            rel="noreferrer noopener"
            className="flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-white transition hover:brightness-110"
            style={{ background: style.color }}
          >
            <ExternalLink className="h-3.5 w-3.5" />
            {t('share.openGoogleMaps')}
          </a>
        </div>
      </div>
    </section>
  );
}

export function SharedTripPage(): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'vi';
  const { status, client } = useAuth();
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const shareToken = parseShareToken(
    typeof window === 'undefined' ? '' : window.location.pathname,
  );

  const [rawSharedTrip, setRawSharedTrip] = useState<SharedTrip | null>(null);
  const sharedTrip = useMemo(
    () => (rawSharedTrip ? localizeSharedTrip(rawSharedTrip, locale) : null),
    [rawSharedTrip, locale],
  );
  const [loading, setLoading] = useState<boolean>(() => shareToken !== null);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState<boolean>(false);
  const [retryCount, setRetryCount] = useState(0);

  const [routes, setRoutes] = useState<Record<string, RoutePlan>>({});
  const [routesLoading, setRoutesLoading] = useState(false);
  const [dayFilter, setDayFilter] = useState<DayFilter>('all');
  const [viewMode, setViewMode] = useState<'clusters' | 'days'>('clusters');
  const [highlightedClusterKey, setHighlightedClusterKey] = useState<string | null>(null);
  const [focusCluster, setFocusCluster] = useState<{ clusterKey: string; seq: number } | null>(
    null,
  );
  const [selectedSpotId, setSelectedSpotId] = useState<string | null>(null);
  const [focusSpot, setFocusSpot] = useState<{ spotId: string; seq: number } | null>(null);

  const [mobileTab, setMobileTab] = useState<'map' | 'list'>('map');
  const [selectedClusterKey, setSelectedClusterKey] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(true);

  const [cloneModalOpen, setCloneModalOpen] = useState(false);
  const [guestLimitReached, setGuestLimitReached] = useState(false);
  const [copyBusy, setCopyBusy] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const focusSeqRef = useRef(0);
  const cloningRef = useRef(false);

  useEffect(() => {
    setDayFilter('all');
    setViewMode('clusters');
    setHighlightedClusterKey(null);
    setFocusCluster(null);
    setSelectedClusterKey(null);
    setSelectedSpotId(null);
    setFocusSpot(null);
  }, [shareToken]);

  useEffect(() => {
    if (!shareToken) {
      setLoading(false);
      setNotFound(true);
      setRawSharedTrip(null);
      setError(null);
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    setLoading(true);
    setError(null);
    setNotFound(false);
    setRawSharedTrip(null);
    client
      .getSharedTrip(shareToken, controller.signal)
      .then((trip) => {
        if (!cancelled) {
          setRawSharedTrip(trip);
        }
      })
      .catch((caught: unknown) => {
        if (cancelled) {
          return;
        }
        if (caught instanceof DOMException && caught.name === 'AbortError') {
          return;
        }
        if (caught instanceof ApiError && caught.status === 404) {
          setNotFound(true);
          setRawSharedTrip(null);
          setError(null);
          return;
        }
        setError(describeApiError(caught));
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [shareToken, client, retryCount]);

  const clusterMeta = useMemo<ClusterMetaEntry[]>(
    () => sharedTrip?.clusterMeta ?? [],
    [sharedTrip?.clusterMeta],
  );

  const spots = useMemo<Spot[]>(
    () => (sharedTrip ? sharedTripToSpots(sharedTrip) : []),
    [sharedTrip],
  );

  const base = useMemo<GeoPoint | null>(() => {
    if (!sharedTrip) {
      return null;
    }
    if (
      typeof sharedTrip.baseLat === 'number' &&
      typeof sharedTrip.baseLng === 'number' &&
      Number.isFinite(sharedTrip.baseLat) &&
      Number.isFinite(sharedTrip.baseLng)
    ) {
      return { lat: sharedTrip.baseLat, lng: sharedTrip.baseLng };
    }
    return null;
  }, [sharedTrip]);

  const clusteringOptions = useMemo(
    () =>
      sharedTrip
        ? {
            algorithm: sharedTrip.algorithm,
            epsKm: sharedTrip.epsKm,
            sectorDeg: sharedTrip.sectorDeg,
            coreRadiusKm: sharedTrip.coreRadiusKm,
          }
        : null,
    [sharedTrip],
  );

  const fullGeoClusters = useMemo<Cluster[]>(
    () =>
      sharedTrip && clusteringOptions
        ? clusterSpots(spots, base, clusteringOptions, clusterMeta).map((cluster) =>
            localizeCluster(cluster, locale),
          )
        : [],
    [sharedTrip, clusteringOptions, spots, base, clusterMeta, locale],
  );

  const effectiveSpotDays = useMemo(
    () => resolveEffectiveSpotDays(spots, fullGeoClusters, clusterMeta),
    [spots, fullGeoClusters, clusterMeta],
  );

  const tripDays = useMemo<TripDaysSummary>(
    () =>
      listTripDaysFromSpots(spots, fullGeoClusters, clusterMeta, {
        startDate: sharedTrip?.startDate ?? null,
      }),
    [spots, fullGeoClusters, clusterMeta, sharedTrip?.startDate],
  );

  const allDayClusters = useMemo<Cluster[]>(() => {
    const dayClusters = buildDayClusters(spots, fullGeoClusters, clusterMeta, {
      startDate: sharedTrip?.startDate ?? null,
      includeUnscheduled: true,
    });
    return dayClusters.map((cluster) => {
      const parsed = parseDayClusterKey(cluster.key);
      let name = cluster.name;
      if (typeof parsed === 'number') {
        name = i18n.t('itinerary.dayLabel', { day: parsed });
      } else if (parsed === 'unscheduled') {
        name = i18n.t('itinerary.unscheduled');
      }
      return { ...cluster, name, spotIds: [...cluster.spotIds] };
    });
    // `locale` keeps localized day labels in sync when the language changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spots, fullGeoClusters, clusterMeta, sharedTrip?.startDate, locale]);

  const isDayMode = viewMode === 'days' || dayFilter !== 'all';
  const displayAllClusters = isDayMode ? allDayClusters : fullGeoClusters;
  const routeClusters = displayAllClusters;

  const clusters = useMemo<Cluster[]>(
    () =>
      isDayMode
        ? filterDayClustersByDay(allDayClusters, dayFilter)
        : filterClustersByDay(fullGeoClusters, clusterMeta, dayFilter),
    [isDayMode, allDayClusters, dayFilter, fullGeoClusters, clusterMeta],
  );

  const spotById = useMemo(() => new Map(spots.map((spot) => [spot.id, spot])), [spots]);

  const customOrderByKey = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const entry of clusterMeta) {
      if (entry.customOrder && entry.customOrder.length > 0) {
        map.set(entry.clusterKey, entry.customOrder);
      }
    }
    return map;
  }, [clusterMeta]);

  const spotsOfCluster = useCallback(
    (cluster: Cluster): Spot[] =>
      cluster.spotIds
        .map((id) => spotById.get(id))
        .filter((spot): spot is Spot => spot !== undefined),
    [spotById],
  );

  const orderedSpots = useCallback(
    (cluster: Cluster): Spot[] =>
      orderClusterSpots(spotsOfCluster(cluster), base, customOrderByKey.get(cluster.key)).spots,
    [spotsOfCluster, base, customOrderByKey],
  );

  const orderedByCluster = useMemo(() => {
    const map = new Map<string, Spot[]>();
    for (const cluster of [...fullGeoClusters, ...allDayClusters]) {
      if (!map.has(cluster.key)) {
        map.set(cluster.key, orderedSpots(cluster));
      }
    }
    return map;
  }, [fullGeoClusters, allDayClusters, orderedSpots]);

  const scheduleOfCluster = useCallback(
    (clusterKey: string): ClusterScheduleContext => {
      const startDate = sharedTrip?.startDate ?? null;
      const parsedDay = parseDayClusterKey(clusterKey);
      if (typeof parsedDay === 'number') {
        return {
          startDate,
          dayNumber: parsedDay,
          startTime: resolveDayStartTime(parsedDay, clusterMeta, fullGeoClusters),
        };
      }
      const meta = clusterMeta.find((entry) => entry.clusterKey === clusterKey);
      return {
        startDate,
        dayNumber: meta?.dayNumber ?? null,
        startTime: meta?.startTime ?? null,
      };
    },
    [clusterMeta, fullGeoClusters, sharedTrip?.startDate],
  );

  const metaOfCluster = useCallback(
    (clusterKey: string): ClusterMetaEntry | null =>
      clusterMeta.find((entry) => entry.clusterKey === clusterKey) ?? null,
    [clusterMeta],
  );

  const spotDayOf = useCallback(
    (spotId: string): number | null => effectiveSpotDays.get(spotId) ?? null,
    [effectiveSpotDays],
  );

  const spotAreaOf = useCallback(
    (spotId: string): SharedSpotAreaBadge | null => {
      const geoCluster = fullGeoClusters.find((candidate) => candidate.spotIds.includes(spotId));
      if (!geoCluster) {
        return null;
      }
      const geoStyle = styleForClusterKey(geoCluster.key, fullGeoClusters);
      return { name: geoCluster.name, color: geoStyle.color, badge: geoStyle.badge };
    },
    [fullGeoClusters],
  );

  useEffect(() => {
    if (!sharedTrip) {
      setRoutes({});
      setRoutesLoading(false);
      return;
    }
    const current = routeClusters;
    if (current.length === 0) {
      setRoutes({});
      setRoutesLoading(false);
      return;
    }
    const orderFor = (cluster: Cluster): string[] | undefined => customOrderByKey.get(cluster.key);

    const controller = new AbortController();
    let cancelled = false;
    setRoutesLoading(true);

    const requests = current.map(async (cluster) => {
      const ordered = orderedSpots(cluster);
      const stops = base
        ? [
            { lat: base.lat, lng: base.lng, name: sharedTrip.baseName ?? undefined },
            ...ordered.map((spot) => ({ lat: spot.lat, lng: spot.lng, name: spot.name })),
          ]
        : ordered.map((spot) => ({ lat: spot.lat, lng: spot.lng, name: spot.name }));
      if (stops.length < 2 || cluster.key === UNSCHEDULED_DAY_KEY) {
        return [
          cluster.key,
          buildHaversineRoute(spotsOfCluster(cluster), base, orderFor(cluster)),
        ] as const;
      }
      try {
        const plan = await client.route(stops, controller.signal);
        return [cluster.key, plan] as const;
      } catch (caught) {
        if (caught instanceof DOMException && caught.name === 'AbortError') {
          throw caught;
        }
        return [
          cluster.key,
          buildHaversineRoute(spotsOfCluster(cluster), base, orderFor(cluster)),
        ] as const;
      }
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
            next[cluster.key] = result.value[1];
            return;
          }
          if (result.reason instanceof DOMException && result.reason.name === 'AbortError') {
            return;
          }
          next[cluster.key] = buildHaversineRoute(
            spotsOfCluster(cluster),
            base,
            orderFor(cluster),
          );
        });
        setRoutes(next);
      })
      .finally(() => {
        if (!cancelled) {
          setRoutesLoading(false);
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    sharedTrip,
    routeClusters,
    spotsOfCluster,
    orderedSpots,
    base,
    customOrderByKey,
    client,
  ]);

  const closeCloneModal = useCallback(() => {
    setCloneModalOpen(false);
    setPendingCloneToken(null);
    setCopyError(null);
  }, []);

  const copyToAccount = useCallback(
    async (token: string): Promise<void> => {
      if (cloningRef.current) {
        return;
      }
      cloningRef.current = true;
      setCopyBusy(true);
      setCopyError(null);
      try {
        const cloned = await client.cloneSharedTrip(token);
        setPendingCloneToken(null);
        setCloneModalOpen(false);
        navigateTo(`/app?trip=${encodeURIComponent(cloned.id)}&cloned=1`);
      } catch (caught) {
        setCopyError(describeApiError(caught));
      } finally {
        cloningRef.current = false;
        setCopyBusy(false);
      }
    },
    [client],
  );

  const handleSaveCopy = (): void => {
    if (!shareToken) {
      return;
    }
    if (status === 'authenticated') {
      void copyToAccount(shareToken);
      return;
    }
    setCopyError(null);
    setGuestLimitReached(countGuestTrips() >= GUEST_MAX_TRIPS);
    setCloneModalOpen(true);
    setPendingCloneToken(shareToken);
  };

  const handleAuthSuccess = (): void => {
    if (shareToken) {
      void copyToAccount(shareToken);
    }
  };

  const handleSaveAsGuest = (): void => {
    if (!rawSharedTrip) {
      return;
    }
    try {
      setPendingCloneToken(null);
      const saved = saveSharedTripAsGuest(rawSharedTrip);
      setCloneModalOpen(false);
      navigateTo(`/app?trip=${encodeURIComponent(saved.id)}&cloned=1`);
    } catch (caught) {
      if (caught instanceof GuestTripLimitError) {
        setCopyError(t('guest.limitNotice', { limit: GUEST_MAX_TRIPS }));
        return;
      }
      setCopyError(describeApiError(caught));
    }
  };

  const handleSelectClusterFromMap = useCallback((clusterKey: string | null) => {
    setHighlightedClusterKey(clusterKey);
    setSelectedClusterKey(clusterKey);
    if (clusterKey === null) {
      setSelectedSpotId(null);
      setFocusSpot(null);
    }
  }, []);

  const focusOnCluster = useCallback((clusterKey: string) => {
    focusSeqRef.current += 1;
    setSelectedSpotId(null);
    setFocusSpot(null);
    setSelectedClusterKey(clusterKey);
    setHighlightedClusterKey(clusterKey);
    setFocusCluster({ clusterKey, seq: focusSeqRef.current });
  }, []);

  const handleSelectSpotFromMap = useCallback((spotId: string, clusterKey: string) => {
    setSelectedSpotId(spotId);
    setSelectedClusterKey(clusterKey);
    setHighlightedClusterKey(clusterKey);
    setFocusCluster(null);
  }, []);

  const handleClearSpotIfSelected = useCallback((spotId: string) => {
    setSelectedSpotId((current) => (current === spotId ? null : current));
  }, []);

  const handleFocusSpotFromList = useCallback((spotId: string, clusterKey: string) => {
    focusSeqRef.current += 1;
    setSelectedSpotId(spotId);
    setSelectedClusterKey(clusterKey);
    setHighlightedClusterKey(clusterKey);
    setFocusCluster(null);
    setFocusSpot({ spotId, seq: focusSeqRef.current });
    setSheetOpen(false);
    setMobileTab('map');
  }, []);

  const clearMapSelection = useCallback(() => {
    setHighlightedClusterKey(null);
    setFocusCluster(null);
    setSelectedClusterKey(null);
    setSelectedSpotId(null);
    setFocusSpot(null);
  }, []);

  const handleDayFilterChange = useCallback(
    (next: DayFilter) => {
      setDayFilter(next);
      if (next === 'all') {
        setViewMode('clusters');
      }
      clearMapSelection();
    },
    [clearMapSelection],
  );

  const handleViewModeChange = useCallback(
    (next: 'clusters' | 'days') => {
      setViewMode(next);
      if (next === 'clusters') {
        setDayFilter('all');
      }
      clearMapSelection();
    },
    [clearMapSelection],
  );

  if (loading || (!sharedTrip && !error && !notFound && shareToken !== null)) {
    return (
      <div className="flex h-full items-center justify-center bg-slate-50 px-4 text-slate-600">
        <span className="inline-flex items-center gap-2 text-sm font-medium">
          <Spinner className="h-5 w-5 text-brand-600" />
          {t('share.loadingLabel')}
        </span>
      </div>
    );
  }

  if (shareToken === null || notFound) {
    return (
      <div className="flex h-full items-center justify-center bg-slate-50 px-4 py-10">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <span className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
            <Link2Off className="h-5 w-5" />
          </span>
          <h1 className="mt-3 text-base font-bold text-slate-900">{t('share.notFoundTitle')}</h1>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
            {t('share.notFoundBody')}
          </p>
          <button
            type="button"
            onClick={() => navigateTo('/app')}
            className="mt-4 inline-flex min-h-[40px] items-center justify-center rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-brand-700"
          >
            {t('share.openAppButton')}
          </button>
        </div>
      </div>
    );
  }

  if (error || !sharedTrip) {
    return (
      <div className="flex h-full items-center justify-center bg-slate-50 px-4 py-10">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <span className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-600">
            <AlertTriangle className="h-5 w-5" />
          </span>
          <h1 className="mt-3 text-base font-bold text-slate-900">{t('share.errorTitle')}</h1>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-500">{error ?? ''}</p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setRetryCount((count) => count + 1)}
              className="inline-flex min-h-[40px] items-center justify-center rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-brand-700"
            >
              {t('share.retryButton')}
            </button>
            <button
              type="button"
              onClick={() => navigateTo('/app')}
              className="inline-flex min-h-[40px] items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              {t('share.openAppButton')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const startDate = sharedTrip.startDate ?? null;
  const ownerDisplayName = sharedTrip.ownerDisplayName?.trim() || null;
  const description = sharedTrip.description?.trim() || null;
  const startingLabel = sharedTrip.baseName?.trim() || (base ? t('common.base') : null);
  const departureLabel = formatDepartureDateLabel(startDate, t);
  const saveButtonLabel = copyBusy ? t('share.savingCopyButton') : t('share.saveCopyButton');
  const saveButtonIcon = copyBusy ? (
    <Loader2 className="h-3.5 w-3.5 animate-spin" />
  ) : (
    <BookmarkPlus className="h-3.5 w-3.5" />
  );

  const activeCluster =
    clusters.find((cluster) => cluster.key === selectedClusterKey) ?? clusters[0] ?? null;
  const activeOrdered = activeCluster
    ? orderedByCluster.get(activeCluster.key) ?? orderedSpots(activeCluster)
    : [];
  const activeRoute = activeCluster ? routes[activeCluster.key] ?? null : null;
  const activeStyle = activeCluster
    ? styleForClusterKey(activeCluster.key, displayAllClusters)
    : null;
  const activeDayParsed = activeCluster ? parseDayClusterKey(activeCluster.key) : null;
  const activeDayNumber = typeof activeDayParsed === 'number' ? activeDayParsed : null;

  const dayFilterLabel =
    dayFilter === 'all'
      ? null
      : dayFilter === 'unscheduled'
        ? t('itinerary.unscheduled')
        : formatDayChipLabel(dayFilter, startDate, 'desktop', t);

  const copyErrorBanner = copyError ? (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-[1200] flex justify-center px-4">
      <div
        role="alert"
        className="pointer-events-auto flex max-w-md items-start gap-2 rounded-xl bg-rose-600/95 px-3.5 py-2 text-xs font-semibold text-white shadow-lg"
      >
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span className="min-w-0 flex-1 leading-snug">{copyError}</span>
        <button
          type="button"
          onClick={() => setCopyError(null)}
          aria-label={t('common.closeNotice')}
          className="shrink-0 rounded p-0.5 text-white/80 transition hover:text-white"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
    </div>
  ) : null;

  const cloneModal = (
    <Modal
      open={cloneModalOpen}
      title={t('share.cloneModalTitle')}
      description={t('share.cloneModalDescription')}
      onClose={closeCloneModal}
      widthClass="max-w-md"
      bodyMaxHeightClass="max-h-[calc(100dvh-6.5rem)]"
    >
      <div className="space-y-2.5">
        <AuthForm oauthOrigin="auth-modal" onSuccess={handleAuthSuccess} />
        <div className="flex items-center gap-3 py-1">
          <span className="h-px flex-1 bg-slate-200" />
          <span className="text-[11px] font-medium text-slate-400">{t('share.orDivider')}</span>
          <span className="h-px flex-1 bg-slate-200" />
        </div>
        {guestLimitReached ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
            {t('guest.limitNotice', { limit: GUEST_MAX_TRIPS })}
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={handleSaveAsGuest}
              className="flex min-h-[40px] w-full items-center justify-center rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50"
            >
              {t('share.saveAsGuestButton')}
            </button>
            <p className="text-center text-[11px] leading-relaxed text-slate-400">
              {t('share.saveAsGuestHint', { limit: GUEST_MAX_TRIPS })}
            </p>
          </>
        )}
      </div>
    </Modal>
  );

  if (isDesktop) {
    return (
      <div className="flex h-full flex-col bg-slate-100">
        {copyErrorBanner}
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-brand-100 bg-brand-50/90 px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-white shadow-sm">
              <MapIcon className="h-4 w-4" />
            </span>
            <p className="min-w-0 truncate text-xs font-semibold text-brand-700">
              {t('share.viewOnlyBanner')}
              {ownerDisplayName
                ? ` · ${t('share.sharedBy', { name: ownerDisplayName })}`
                : ''}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <LanguageSwitcher />
            <button
              type="button"
              onClick={handleSaveCopy}
              disabled={copyBusy}
              className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saveButtonIcon}
              {saveButtonLabel}
            </button>
          </div>
        </header>

        <div className="flex min-h-0 flex-1">
          <aside className="flex w-[380px] shrink-0 flex-col border-r border-slate-200 bg-white">
            <div className="shrink-0 border-b border-slate-100 px-4 py-3">
              <h1 className="text-xl font-bold leading-snug text-slate-900">
                {sharedTrip.title}
              </h1>
              <p className="mt-0.5 text-xs font-medium text-slate-500">
                {t('format.spotsAndClusters', {
                  spots: spots.length,
                  clusters: fullGeoClusters.length,
                })}
              </p>
              {departureLabel ? (
                <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700">
                  <CalendarDays className="h-3 w-3" aria-hidden="true" />
                  {departureLabel}
                </span>
              ) : null}
              {startingLabel ? (
                <p className="mt-1.5 flex items-center gap-1.5 text-xs text-slate-600">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-violet-600" aria-hidden="true" />
                  <span className="truncate">{startingLabel}</span>
                </p>
              ) : null}
              {description ? (
                <p className="mt-1.5 text-xs leading-relaxed text-slate-500">{description}</p>
              ) : null}
            </div>

            {tripDays.days.length > 0 ? (
              <div className="shrink-0 space-y-2 border-b border-slate-100 px-4 py-2.5">
                <Segmented<'clusters' | 'days'>
                  ariaLabel={t('spotsList.viewModeAria')}
                  size="sm"
                  value={isDayMode ? 'days' : 'clusters'}
                  onChange={handleViewModeChange}
                  options={[
                    { value: 'clusters', label: t('spotsList.byAreaTab') },
                    { value: 'days', label: t('spotsList.byDayTab') },
                  ]}
                />
                <DayFilterBar
                  tripDays={tripDays}
                  startDate={startDate}
                  value={dayFilter}
                  onChange={handleDayFilterChange}
                  variant="desktop"
                />
              </div>
            ) : null}

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 thin-scrollbar">
              {spots.length === 0 ? (
                <EmptyState
                  icon={<MapPin className="h-8 w-8" />}
                  title={t('share.emptyTripTitle')}
                  hint={t('share.emptyTripHint')}
                />
              ) : clusters.length === 0 ? (
                <EmptyState
                  icon={<CalendarDays className="h-8 w-8" />}
                  title={t('itinerary.emptyDayTitle', { label: dayFilterLabel ?? '' })}
                  hint={t('itinerary.emptyDayHint')}
                />
              ) : (
                clusters.map((cluster) => (
                  <SharedClusterCard
                    key={cluster.key}
                    cluster={cluster}
                    allClusters={displayAllClusters}
                    geoClusters={fullGeoClusters}
                    spotDayOf={spotDayOf}
                    ordered={orderedByCluster.get(cluster.key) ?? orderedSpots(cluster)}
                    route={routes[cluster.key] ?? null}
                    base={base}
                    startDate={startDate}
                    schedule={scheduleOfCluster(cluster.key)}
                    meta={metaOfCluster(cluster.key)}
                    variant="desktop"
                    highlighted={highlightedClusterKey === cluster.key}
                    onFocus={() => focusOnCluster(cluster.key)}
                    selectedSpotId={selectedSpotId}
                    onSelectSpot={(spotId) => handleFocusSpotFromList(spotId, cluster.key)}
                  />
                ))
              )}
            </div>
          </aside>

          <main className="relative min-w-0 flex-1">
            <SharedTripMap
              tripTitle={sharedTrip.title}
              baseName={sharedTrip.baseName ?? null}
              base={base}
              clusters={clusters}
              allClusters={displayAllClusters}
              spotById={spotById}
              orderedSpots={orderedSpots}
              routes={routes}
              routesLoading={routesLoading}
              highlightedClusterKey={highlightedClusterKey}
              onSelectCluster={handleSelectClusterFromMap}
              focusCluster={focusCluster}
              scheduleOfCluster={scheduleOfCluster}
              selectedSpotId={selectedSpotId}
              focusSpot={focusSpot}
              onSelectSpot={handleSelectSpotFromMap}
              onClearSpotIfSelected={handleClearSpotIfSelected}
            />
          </main>
        </div>
        {cloneModal}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-slate-100">
      {copyErrorBanner}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-white shadow-sm">
            <MapIcon className="h-4 w-4" />
          </span>
          <h1 className="min-w-0 truncate text-sm font-bold text-slate-900">
            {sharedTrip.title}
          </h1>
          <span className="shrink-0 rounded-full bg-brand-50 px-2 py-0.5 text-[10px] font-semibold text-brand-700 ring-1 ring-brand-200">
            {t('share.viewOnlyBadge')}
          </span>
        </div>
        <LanguageSwitcher />
      </header>

      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-brand-100 bg-brand-50/90 px-3 py-2">
        <p className="min-w-0 flex-1 truncate text-[11px] font-semibold text-brand-700">
          {ownerDisplayName
            ? t('share.sharedBy', { name: ownerDisplayName })
            : t('share.viewOnlyBanner')}
        </p>
        <button
          type="button"
          onClick={handleSaveCopy}
          disabled={copyBusy}
          className="inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {saveButtonIcon}
          {saveButtonLabel}
        </button>
      </div>

      <div className="shrink-0 border-b border-slate-100 bg-white px-3 py-2">
        <Segmented
          ariaLabel={t('mobile.viewModeAria')}
          size="sm"
          value={mobileTab}
          onChange={setMobileTab}
          options={[
            {
              value: 'map',
              label: t('share.mapTab'),
              icon: <MapIcon className="h-3.5 w-3.5" />,
            },
            {
              value: 'list',
              label: t('share.listTab'),
              icon: <ListIcon className="h-3.5 w-3.5" />,
            },
          ]}
        />
      </div>

      <div className={mobileTab === 'map' ? 'relative min-h-0 flex-1' : 'hidden'}>
        <SharedTripMap
            tripTitle={sharedTrip.title}
            baseName={sharedTrip.baseName ?? null}
            base={base}
            clusters={clusters}
            allClusters={displayAllClusters}
            spotById={spotById}
            orderedSpots={orderedSpots}
            routes={routes}
            routesLoading={routesLoading}
            highlightedClusterKey={highlightedClusterKey}
            onSelectCluster={handleSelectClusterFromMap}
            focusCluster={focusCluster}
            scheduleOfCluster={scheduleOfCluster}
            mobileLayout
            mobileSheetOpen={sheetOpen}
            selectedSpotId={selectedSpotId}
            focusSpot={focusSpot}
            onSelectSpot={handleSelectSpotFromMap}
            onClearSpotIfSelected={handleClearSpotIfSelected}
          />

          <div className="absolute inset-x-0 bottom-0 z-[1000]">
            <div className="mx-2 mb-2 overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-slate-900/10">
              <div className="flex items-center gap-2 border-b border-slate-100 bg-slate-50/60 px-2.5 py-1.5">
                <div className="min-w-0 flex-1">
                  <DayFilterBar
                    tripDays={tripDays}
                    startDate={startDate}
                    value={dayFilter}
                    onChange={handleDayFilterChange}
                    variant="mobile"
                  />
                </div>
                {dayFilter !== 'all' && spots.length > 0 ? (
                  <span className="shrink-0 whitespace-nowrap rounded-full bg-white px-2 py-0.5 text-[10.5px] font-semibold text-slate-600 ring-1 ring-slate-200/80">
                    {t('share.spotsCount', {
                      count: clusters.reduce((sum, cluster) => sum + cluster.spotIds.length, 0),
                    })}
                  </span>
                ) : null}
                <button
                  type="button"
                  onClick={() => setSheetOpen((open) => !open)}
                  aria-expanded={sheetOpen}
                  aria-label={sheetOpen ? t('mobile.collapseSheetAria') : t('mobile.expandSheetAria')}
                  title={sheetOpen ? t('mobile.collapseSheetAria') : t('mobile.expandSheetAria')}
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 active:scale-95"
                >
                  {sheetOpen ? (
                    <ChevronDown className="h-4 w-4" />
                  ) : (
                    <ChevronUp className="h-4 w-4" />
                  )}
                </button>
              </div>

              {clusters.length > 0 ? (
                <div className="flex items-center gap-1.5 overflow-x-auto px-2 pt-2 no-scrollbar">
                  {clusters.map((candidate) => {
                    const candidateStyle = styleForClusterKey(candidate.key, displayAllClusters);
                    const active = activeCluster?.key === candidate.key;
                    const candidateDay = parseDayClusterKey(candidate.key);
                    const candidateLabel =
                      typeof candidateDay === 'number'
                        ? formatDayChipLabel(candidateDay, startDate, 'mobile', t)
                        : candidateDay === 'unscheduled'
                          ? t('itinerary.unscheduled')
                          : candidate.name;
                    const candidateBadge =
                      typeof candidateDay === 'number'
                        ? t('itinerary.dayShortBadge', { day: candidateDay })
                        : candidateDay === 'unscheduled'
                          ? '…'
                          : candidateStyle.badge;
                    return (
                      <button
                        key={candidate.key}
                        type="button"
                        onClick={() => focusOnCluster(candidate.key)}
                        aria-pressed={active}
                        className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold transition ${
                          active ? 'text-white shadow-sm' : 'bg-slate-100 text-slate-500'
                        }`}
                        style={active ? { background: candidateStyle.color } : undefined}
                      >
                        <span
                          className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-bold text-white"
                          style={{
                            background: active
                              ? 'rgba(255,255,255,0.28)'
                              : candidateStyle.color,
                          }}
                        >
                          {candidateBadge}
                        </span>
                        <span className="max-w-[92px] truncate">{candidateLabel}</span>
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {spots.length === 0 ? (
                <div className="p-3">
                  <EmptyState
                    icon={<MapPin className="h-7 w-7" />}
                    title={t('share.emptyTripTitle')}
                    hint={t('share.emptyTripHint')}
                  />
                </div>
              ) : clusters.length === 0 || activeCluster === null || activeStyle === null ? (
                <div className="p-3">
                  <EmptyState
                    icon={<CalendarDays className="h-7 w-7" />}
                    title={t('itinerary.emptyDayTitle', { label: dayFilterLabel ?? '' })}
                    hint={t('itinerary.emptyDayHint')}
                  />
                  <div className="mt-2 text-center">
                    <button
                      type="button"
                      onClick={() => handleDayFilterChange('all')}
                      className="rounded-lg bg-ink-900 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-slate-800"
                    >
                      {t('itinerary.showAllDays')}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex items-start gap-2 px-3 pb-2 pt-2">
                    <span
                      className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white"
                      style={{ background: activeStyle.color }}
                    >
                      {activeDayNumber !== null
                        ? t('itinerary.dayShortBadge', { day: activeDayNumber })
                        : activeDayParsed === 'unscheduled'
                          ? '…'
                          : activeStyle.badge}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-bold leading-snug text-slate-900">
                        {activeDayNumber !== null
                          ? formatDayChipLabel(activeDayNumber, startDate, 'mobile', t)
                          : activeCluster.name}
                      </p>
                      <p className="truncate text-[11px] leading-snug text-slate-500">
                        {t('share.clusterSummary', {
                          spots: activeOrdered.length,
                          distance: formatKm(activeRoute?.totalDistanceKm ?? null),
                        })}{' '}
                        · {formatDuration(activeRoute?.totalDurationMin ?? null)}
                      </p>
                    </div>
                  </div>

                  {sheetOpen ? (
                    <>
                      {activeOrdered.length > 0 ? (
                        <div className="max-h-[26vh] overflow-y-auto border-t border-slate-100 thin-scrollbar">
                          <ReadOnlySpotList
                            ordered={activeOrdered}
                            tone={activeStyle}
                            schedule={scheduleOfCluster(activeCluster.key)}
                            selectedSpotId={selectedSpotId}
                            onSelectSpot={(spotId) => handleFocusSpotFromList(spotId, activeCluster.key)}
                            spotArea={spotAreaOf}
                            spotDayOf={isDayMode ? undefined : spotDayOf}
                          />
                        </div>
                      ) : null}
                      <div className="border-t border-slate-100 p-2.5">
                        <a
                          href={buildGoogleMapsUrl(activeOrdered, base).url}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl bg-brand-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-brand-700"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          {t('share.openGoogleMaps')}
                        </a>
                      </div>
                    </>
                  ) : null}
                </>
              )}
            </div>
          </div>
        </div>
      <div className={mobileTab === 'list' ? 'min-h-0 flex-1 overflow-y-auto px-3 py-2.5 thin-scrollbar' : 'hidden'}>
          <div className="mb-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
            <h2 className="text-base font-bold text-slate-900">{sharedTrip.title}</h2>
            <p className="mt-0.5 text-[11.5px] font-medium text-slate-500">
              {t('format.spotsAndClusters', {
                spots: spots.length,
                clusters: fullGeoClusters.length,
              })}
            </p>
            {departureLabel ? (
              <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700">
                <CalendarDays className="h-3 w-3" aria-hidden="true" />
                {departureLabel}
              </span>
            ) : null}
            {startingLabel ? (
              <p className="mt-1.5 flex items-center gap-1.5 text-xs text-slate-600">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-violet-600" aria-hidden="true" />
                <span className="truncate">{startingLabel}</span>
              </p>
            ) : null}
            {description ? (
              <p className="mt-1.5 text-xs leading-relaxed text-slate-500">{description}</p>
            ) : null}
          </div>

          {tripDays.days.length > 0 ? (
            <div className="mb-3 space-y-2 rounded-xl border border-slate-200 bg-white p-2.5">
              <Segmented<'clusters' | 'days'>
                ariaLabel={t('spotsList.viewModeAria')}
                size="sm"
                value={isDayMode ? 'days' : 'clusters'}
                onChange={handleViewModeChange}
                options={[
                  { value: 'clusters', label: t('spotsList.byAreaTab') },
                  { value: 'days', label: t('spotsList.byDayTab') },
                ]}
              />
              <DayFilterBar
                tripDays={tripDays}
                startDate={startDate}
                value={dayFilter}
                onChange={handleDayFilterChange}
                variant="mobile"
              />
            </div>
          ) : null}

          <div className="space-y-3">
            {spots.length === 0 ? (
              <EmptyState
                icon={<MapPin className="h-7 w-7" />}
                title={t('share.emptyTripTitle')}
                hint={t('share.emptyTripHint')}
              />
            ) : clusters.length === 0 ? (
              <EmptyState
                icon={<CalendarDays className="h-7 w-7" />}
                title={t('itinerary.emptyDayTitle', { label: dayFilterLabel ?? '' })}
                hint={t('itinerary.emptyDayHint')}
              />
            ) : (
              clusters.map((cluster) => (
                <SharedClusterCard
                  key={cluster.key}
                  cluster={cluster}
                  allClusters={displayAllClusters}
                  geoClusters={fullGeoClusters}
                  spotDayOf={spotDayOf}
                  ordered={orderedByCluster.get(cluster.key) ?? orderedSpots(cluster)}
                  route={routes[cluster.key] ?? null}
                  base={base}
                  startDate={startDate}
                  schedule={scheduleOfCluster(cluster.key)}
                  meta={metaOfCluster(cluster.key)}
                  variant="mobile"
                  selectedSpotId={selectedSpotId}
                  onSelectSpot={(spotId) => handleFocusSpotFromList(spotId, cluster.key)}
                />
              ))
            )}
          </div>
        </div>
      {cloneModal}
    </div>
  );
}

export default SharedTripPage;

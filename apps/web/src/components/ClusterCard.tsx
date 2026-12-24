import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRightLeft,
  ArrowUpDown,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  GripVertical,
  ListChecks,
  MoreVertical,
  Navigation,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import {
  normalizeOpeningHours,
  parseDayClusterKey,
  type Cluster,
  type MessageRef,
  type RouteStep,
  type Spot,
} from '@travel-planner/shared';
import type { TripPlanner } from '../hooks/useTripPlanner';
import {
  computeRailY,
  reorderArray,
  useFlipReorder,
  usePointerReorder,
  useTouchLongPress,
  type ReorderItemMetric,
} from '../hooks/usePointerReorder';
import { translateMessage } from '../i18n';
import {
  dayColorForNumber,
  dayToneForNumber,
  styleForClusterKey,
  withAlpha,
} from '../lib/clusterColors';
import { categoryLabel } from '../lib/categories';
import {
  formatClockTime,
  formatDistanceFromBase,
  formatDuration,
  formatKm,
  formatOpeningHoursDisplay,
  visitedCounter,
} from '../lib/format';
import { ClusterScheduleDrawer } from './ClusterScheduleDrawer';
import { DayCalendarBadge, SpotDayTrigger } from './DayBadge';
import { DaySpotPickerModal } from './DaySpotPickerModal';
import { formatDayChipLabel } from './DayFilterBar';
import { OpeningHoursBadge } from './OpeningHoursBadge';
import { SpotDayQuickPicker } from './SpotDayQuickPicker';

export type ClusterVariant = 'desktop' | 'mobile';

export interface ClusterCardProps {
  planner: TripPlanner;
  cluster: Cluster;
  variant?: ClusterVariant;
  defaultOpen?: boolean;
  /** When set, every other cluster card is dimmed. */
  highlightedClusterKey?: string | null;
  /** Spot id recently added/updated — auto-expands and highlights its row. */
  recentSpotId?: string | null;
  recentSpotKind?: 'added' | 'updated' | null;
  onEditSpot: (spot: Spot) => void;
  onOpenMaps: (url: string, warnings: readonly MessageRef[]) => void;
  onFocusCluster?: (clusterKey: string) => void;
  /** Pans the map to the spot and opens its popup. */
  onFocusSpot?: (spotId: string) => void;
  onStartNavigation?: (spot: Spot, clusterKey: string) => void;
}

export interface SpotMenuAnchor {
  left: number;
  top: number;
}

/** Computes a fixed viewport anchor for the spot `⋮` menu, keeping it inside the screen. */
export function anchorSpotMenu(rect: DOMRect): SpotMenuAnchor {
  const maxTop = typeof window !== 'undefined' ? window.innerHeight - 250 : rect.bottom + 4;
  return {
    left: Math.max(8, rect.right - 188),
    top: Math.max(8, Math.min(rect.bottom + 4, maxTop)),
  };
}

export interface ClusterDayDistribution {
  days: Array<{ day: number; count: number }>;
  unscheduled: number;
  total: number;
}

/** Summarizes how a geo cluster's spots are spread across itinerary days. */
export function clusterDayDistribution(
  spotIds: readonly string[],
  effectiveSpotDays: ReadonlyMap<string, number | null>,
): ClusterDayDistribution {
  const counts = new Map<number, number>();
  let unscheduled = 0;
  for (const spotId of spotIds) {
    const day = effectiveSpotDays.get(spotId);
    if (typeof day === 'number') {
      counts.set(day, (counts.get(day) ?? 0) + 1);
    } else {
      unscheduled += 1;
    }
  }
  const days = Array.from(counts.entries())
    .sort(([a], [b]) => a - b)
    .map(([day, count]) => ({ day, count }));
  return { days, unscheduled, total: spotIds.length };
}

function closeOnBackdrop(handler: () => void, label: string): React.JSX.Element {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={handler}
      className="fixed inset-0 z-[1040] cursor-default bg-transparent"
    />
  );
}

export function ClusterCard({
  planner,
  cluster,
  variant = 'desktop',
  defaultOpen = false,
  highlightedClusterKey = null,
  recentSpotId = null,
  recentSpotKind = null,
  onEditSpot,
  onOpenMaps,
  onFocusCluster,
  onFocusSpot,
  onStartNavigation,
}: ClusterCardProps): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(defaultOpen);
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState(cluster.name);
  const [menu, setMenu] = useState<SpotMenuAnchor | null>(null);
  const [moveTarget, setMoveTarget] = useState<Spot | null>(null);
  const [reorderMode, setReorderMode] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [dayPickerOpen, setDayPickerOpen] = useState(false);
  const [quickPicker, setQuickPicker] = useState<{
    spot: Spot;
    anchor: SpotMenuAnchor;
  } | null>(null);
  const [geoAssign, setGeoAssign] = useState<{
    mode: 'all' | 'unscheduledOnly';
    anchor: SpotMenuAnchor;
  } | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedSpotIds, setSelectedSpotIds] = useState<Set<string>>(() => new Set());
  const [bulkAssignAnchor, setBulkAssignAnchor] = useState<SpotMenuAnchor | null>(null);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [flashRailY, setFlashRailY] = useState<number | null>(null);
  const [settledSpotId, setSettledSpotId] = useState<string | null>(null);
  const lastRailYRef = useRef<number>(0);
  const flashTimerRef = useRef<number | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const recentRowRef = useRef<HTMLLIElement | null>(null);
  const isRecent = recentSpotId !== null && cluster.spotIds.includes(recentSpotId);

  useEffect(() => {
    if (isRecent) {
      setOpen(true);
    }
  }, [isRecent]);

  useEffect(() => {
    if (isRecent && open) {
      recentRowRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [isRecent, open]);

  const dayKeyParsed = parseDayClusterKey(cluster.key);
  const isDayCard = typeof dayKeyParsed === 'number';
  const isUnscheduledCard = dayKeyParsed === 'unscheduled';
  const isGeoCard = !isDayCard && !isUnscheduledCard;
  const baseStyle = useMemo(
    () => styleForClusterKey(cluster.key, planner.allClusters),
    [cluster.key, planner.allClusters],
  );
  const style = isUnscheduledCard
    ? {
        ...baseStyle,
        color: '#64748B',
        soft: 'rgba(100,116,139,0.12)',
        text: '#475569',
        badge: '…',
      }
    : baseStyle;
  const spots = useMemo(() => planner.orderedSpots(cluster), [planner, cluster]);
  const route = planner.routeOfCluster(cluster.key);
  const isRouteFallback =
    !isUnscheduledCard && route?.source === 'haversine' && route.totalDistanceKm > 0;
  const schedule = planner.clusterScheduleOf(cluster.key);
  const startDate = planner.activeTrip?.startDate ?? null;
  const counter = visitedCounter(spots);
  const maps = useMemo(() => planner.googleMapsFor(cluster), [planner, cluster]);
  const distance = formatKm(route?.totalDistanceKm ?? null);
  const duration = formatDuration(route?.totalDurationMin ?? null);
  const compact = variant === 'mobile';
  const dimmed = highlightedClusterKey !== null && highlightedClusterKey !== cluster.key;
  const canReorder =
    spots.length >= 2 && !planner.hasActiveSpotFilter && !isUnscheduledCard;
  const isCustomOrder = !isUnscheduledCard && planner.hasCustomOrder(cluster);
  const distribution = useMemo(
    () => clusterDayDistribution(cluster.spotIds, planner.effectiveSpotDays),
    [cluster.spotIds, planner.effectiveSpotDays],
  );
  const singleDay =
    isGeoCard &&
    distribution.days.length === 1 &&
    distribution.unscheduled === 0 &&
    distribution.days[0]
      ? distribution.days[0].day
      : null;
  const allUnscheduledGeo =
    isGeoCard && distribution.days.length === 0 && distribution.unscheduled > 0;
  const dayCardTitle = isDayCard
    ? formatDayChipLabel(dayKeyParsed, startDate, compact ? 'mobile' : 'desktop', t)
    : null;
  const unscheduledTitle = isUnscheduledCard
    ? t('itinerary.unscheduled')
    : null;
  const headerTitle =
    dayCardTitle ??
    unscheduledTitle ??
    cluster.name;
  const cardScheduleName = dayCardTitle ?? cluster.name;
  const headerBadge = isDayCard
    ? t('itinerary.dayShortBadge', { day: dayKeyParsed })
    : style.badge;
  const geoAssignDays = planner.tripDays.days.length > 0 ? planner.tripDays.days : [1];
  const unscheduledInCluster = distribution.unscheduled;
  const assignedInCluster = distribution.total - distribution.unscheduled;
  const selectedCount = spots.reduce(
    (count, spot) => count + (selectedSpotIds.has(spot.id) ? 1 : 0),
    0,
  );
  const allSelected = spots.length > 0 && selectedCount === spots.length;

  useEffect(() => {
    if (!open || spots.length === 0 || reorderMode) {
      setSelectMode(false);
      setSelectedSpotIds(new Set());
      setBulkAssignAnchor(null);
    }
  }, [open, spots.length, reorderMode]);

  useEffect(() => {
    if (!selectMode) {
      return;
    }
    setSelectedSpotIds((current) => {
      const validIds = new Set(spots.map((spot) => spot.id));
      let changed = false;
      const next = new Set<string>();
      for (const id of current) {
        if (validIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [spots, selectMode]);

  useEffect(() => {
    if (!bulkAssignAnchor) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setBulkAssignAnchor(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [bulkAssignAnchor]);

  const toggleSelectMode = (): void => {
    if (selectMode) {
      setSelectMode(false);
      setSelectedSpotIds(new Set());
      setBulkAssignAnchor(null);
      return;
    }
    ensureFocused();
    setOpen(true);
    setReorderMode(false);
    setSelectMode(true);
  };

  const toggleSelectSpot = (spotId: string): void => {
    setSelectedSpotIds((current) => {
      const next = new Set(current);
      if (next.has(spotId)) {
        next.delete(spotId);
      } else {
        next.add(spotId);
      }
      return next;
    });
  };

  const toggleSelectAll = (): void => {
    setSelectedSpotIds((current) => {
      const everySelected = spots.length > 0 && spots.every((spot) => current.has(spot.id));
      if (everySelected) {
        return new Set();
      }
      return new Set(spots.map((spot) => spot.id));
    });
  };

  const handleBulkAssign = async (dayNumber: number | null): Promise<void> => {
    setBulkSaving(true);
    try {
      const ok = await planner.assignManySpotsToDay(Array.from(selectedSpotIds), dayNumber);
      if (ok) {
        setBulkAssignAnchor(null);
        setSelectedSpotIds(new Set());
        setSelectMode(false);
      }
    } finally {
      setBulkSaving(false);
    }
  };

  useEffect(() => {
    if (!geoAssign) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setGeoAssign(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [geoAssign]);

  const openSpotDayPicker = (
    event: React.MouseEvent<HTMLButtonElement>,
    spot: Spot,
  ): void => {
    event.stopPropagation();
    ensureFocused();
    setQuickPicker({ spot, anchor: anchorSpotMenu(event.currentTarget.getBoundingClientRect()) });
  };

  const openGeoAssign = (event: React.MouseEvent<HTMLButtonElement>): void => {
    event.stopPropagation();
    ensureFocused();
    const rect = event.currentTarget.getBoundingClientRect();
    const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1024;
    const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 768;
    setGeoAssign({
      mode: unscheduledInCluster > 0 ? 'unscheduledOnly' : 'all',
      anchor: {
        left: Math.max(8, Math.min(rect.left, viewportWidth - 280)),
        top: Math.max(8, Math.min(rect.bottom + 4, viewportHeight - 330)),
      },
    });
  };

  const assignClusterDay = (dayNumber: number | null): void => {
    if (!geoAssign) {
      return;
    }
    void planner.assignClusterToDay(cluster.key, dayNumber, geoAssign.mode);
    setGeoAssign(null);
  };

  const addDayAndAssignCluster = (): void => {
    if (!geoAssign) {
      return;
    }
    const nextDay = planner.addDay();
    void planner.assignClusterToDay(cluster.key, nextDay, geoAssign.mode);
    setGeoAssign(null);
  };

  const ensureFocused = (): void => {
    if (dimmed) {
      onFocusCluster?.(cluster.key);
    }
  };

  const toggleOpen = (): void => {
    setOpen((current) => !current);
    if (!open) {
      onFocusCluster?.(cluster.key);
    }
  };

  useEffect(() => {
    if (!open || !canReorder) {
      setReorderMode(false);
    }
  }, [open, canReorder]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
      }
    };
  }, []);

  const moveSpot = (fromIndex: number, toIndex: number): void => {
    ensureFocused();
    planner.reorderCluster(
      cluster.key,
      reorderArray(spots, fromIndex, toIndex).map((spot) => spot.id),
    );
  };

  const reorder = usePointerReorder({
    itemCount: spots.length,
    enabled: open && canReorder && !selectMode && (compact ? reorderMode : true),
    onMove: moveSpot,
  });

  const showDimmed = dimmed && reorder.draggingIndex === null && menu === null && !renaming;

  const longPress = useTouchLongPress({
    enabled: compact && open && canReorder && !reorderMode,
    onTrigger: () => setReorderMode(true),
  });

  const spotKeys = useMemo(() => spots.map((spot) => spot.id), [spots]);

  useFlipReorder(reorder.listRef, spotKeys, reorder.skipNextFlipRef);

  useEffect(() => {
    if (reorder.draggingIndex !== null && dimmed) {
      onFocusCluster?.(cluster.key);
    }
  }, [reorder.draggingIndex, dimmed, onFocusCluster, cluster.key]);

  const moveSpotFromButton = (fromIndex: number, toIndex: number): void => {
    const list = reorder.listRef.current;
    let y: number | null = null;
    if (list) {
      const listTop = list.getBoundingClientRect().top;
      const items = Array.from(list.querySelectorAll<HTMLElement>('[data-reorder-item]'));
      const metrics: ReorderItemMetric[] = items.map((item) => {
        const rect = item.getBoundingClientRect();
        return { top: rect.top - listTop, height: rect.height };
      });
      y = computeRailY(metrics, fromIndex, toIndex);
    }
    if (y !== null) {
      setFlashRailY(y);
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
      flashTimerRef.current = window.setTimeout(() => {
        flashTimerRef.current = null;
        setFlashRailY(null);
      }, 320);
    }
    setSettledSpotId(spots[fromIndex]?.id ?? null);
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
    }
    settleTimerRef.current = window.setTimeout(() => {
      settleTimerRef.current = null;
      setSettledSpotId(null);
    }, 450);
    moveSpot(fromIndex, toIndex);
  };

  const activeRailY = reorder.railY ?? flashRailY;
  if (activeRailY !== null) {
    lastRailYRef.current = activeRailY;
  }
  const railRenderY = activeRailY ?? lastRailYRef.current;

  const commitRename = (): void => {
    const trimmed = draftName.trim();
    setRenaming(false);
    if (trimmed.length === 0 || trimmed === cluster.name) {
      setDraftName(cluster.name);
      return;
    }
    void planner.renameCluster(cluster.key, trimmed);
  };

  /**
   * `route.steps` is one entry per ordered spot (base excluded) in both the
   * Haversine fallback and OSRM responses, so index alignment is exact when the
   * lengths match; otherwise fall back to matching real `spotId`s.
   */
  const stepForIndex = (index: number): RouteStep | undefined => {
    if (!route) {
      return undefined;
    }
    if (route.steps.length === spots.length) {
      return route.steps[index];
    }
    const spot = spots[index];
    return spot ? route.steps.find((candidate) => candidate.spotId === spot.id) : undefined;
  };

  const openSchedule = (event: React.MouseEvent<HTMLButtonElement>): void => {
    event.stopPropagation();
    ensureFocused();
    setScheduleOpen(true);
  };

  const openMenu = (event: React.MouseEvent<HTMLButtonElement>, spot: Spot): void => {
    ensureFocused();
    setMenu(anchorSpotMenu(event.currentTarget.getBoundingClientRect()));
    setMoveTarget(spot);
  };

  return (
    <section
      className={`overflow-hidden rounded-2xl border bg-white shadow-sm transition-opacity ${
        isUnscheduledCard ? 'border-dashed border-slate-300' : 'border-slate-200'
      } ${showDimmed ? 'opacity-45 hover:opacity-90' : ''}`}
      style={{ borderLeftColor: style.color, borderLeftWidth: 3 }}
    >
      <header className="flex items-center gap-2 px-2.5 py-2">
        <button
          type="button"
          onClick={toggleOpen}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          {isDayCard ? (
            <DayCalendarBadge dayNumber={dayKeyParsed} color={style.color} />
          ) : (
            <span
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white"
              style={{ background: style.color }}
            >
              {headerBadge}
            </span>
          )}
          <span className="min-w-0 flex-1">
            {renaming ? null : (
              <span className="block truncate text-[13px] font-semibold text-slate-900">
                {headerTitle}
              </span>
            )}
            <span className="block truncate text-[11px] text-slate-500">
              {isUnscheduledCard ? (
                t('format.spotCount', { count: spots.length })
              ) : (
                <>
                  {t('format.spotCount', { count: spots.length })} · {distance} · {duration}
                  {isRouteFallback ? t('cluster.straightSuffix') : ''}
                </>
              )}
            </span>
          </span>
        </button>

        {compact && open && spots.length >= 2 && !isUnscheduledCard && !selectMode ? (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              ensureFocused();
              setReorderMode((current) => !current);
            }}
            disabled={!canReorder}
            title={!canReorder ? t('cluster.reorderDisabledFiltered') : undefined}
            className={
              reorderMode
                ? 'inline-flex shrink-0 items-center gap-1 rounded-full border border-brand-300 bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700 transition hover:bg-brand-100'
                : 'inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-100 disabled:opacity-40'
            }
          >
            {reorderMode ? (
              t('cluster.reorderDone')
            ) : (
              <>
                <ArrowUpDown className="h-3 w-3" />
                {t('cluster.reorder')}
              </>
            )}
          </button>
        ) : null}

        {isUnscheduledCard && spots.length > 0 ? (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              toggleSelectMode();
            }}
            aria-pressed={selectMode}
            className={
              selectMode
                ? 'inline-flex shrink-0 items-center gap-1 rounded-full border border-brand-300 bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700 transition hover:bg-brand-100'
                : 'inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-50'
            }
          >
            <ListChecks className="h-3 w-3" aria-hidden="true" />
            {t('itinerary.selectMultiple')}
          </button>
        ) : null}

        {!isUnscheduledCard && open && spots.length > 0 && !reorderMode ? (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              toggleSelectMode();
            }}
            aria-pressed={selectMode}
            className={
              selectMode
                ? 'inline-flex shrink-0 items-center gap-1 rounded-full border border-brand-300 bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700 transition hover:bg-brand-100'
                : 'inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-50'
            }
          >
            <ListChecks className="h-3 w-3" aria-hidden="true" />
            {t('itinerary.selectMultiple')}
          </button>
        ) : null}

        {isDayCard || isUnscheduledCard ? null : renaming ? (
          <input
            autoFocus
            value={draftName}
            maxLength={60}
            onChange={(event) => setDraftName(event.currentTarget.value)}
            onBlur={commitRename}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                commitRename();
              }
              if (event.key === 'Escape') {
                setDraftName(cluster.name);
                setRenaming(false);
              }
            }}
            aria-label={t('cluster.renameAria')}
            className="min-w-0 flex-1 rounded-md border border-brand-400 px-1.5 py-0.5 text-[13px] font-semibold text-slate-800 focus:outline-none"
          />
        ) : (
          <button
            type="button"
            onClick={() => {
              ensureFocused();
              setDraftName(cluster.name);
              setRenaming(true);
            }}
            title={t('cluster.renameTitle')}
            aria-label={t('cluster.renameClusterAria', { name: cluster.name })}
            className="shrink-0 rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <Pencil className="h-3 w-3" />
          </button>
        )}

        {renaming ? null : (
          <button
            type="button"
            onClick={toggleOpen}
            aria-expanded={open}
            aria-label={
              open
                ? t('cluster.collapseAria', { name: cluster.name })
                : t('cluster.expandAria', { name: cluster.name })
            }
            title={
              open
                ? t('cluster.collapseAria', { name: cluster.name })
                : t('cluster.expandAria', { name: cluster.name })
            }
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 active:scale-95"
          >
            <ChevronDown
              className={`h-4 w-4 transition ${open ? 'rotate-180' : ''}`}
            />
          </button>
        )}
      </header>

      {isUnscheduledCard ? null : (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 px-2.5 py-1.5">
          {isDayCard ? (
            <>
              <button
                type="button"
                onClick={openSchedule}
                className={`inline-flex min-h-[24px] shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold transition ${
                  schedule.startTime
                    ? 'bg-brand-50 text-brand-700 hover:bg-brand-100'
                    : 'border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {schedule.startTime
                    ? formatClockTime(schedule.startTime, i18n.language)
                    : t('itinerary.startTime')}
                </span>
                <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  ensureFocused();
                  setDayPickerOpen(true);
                }}
                className="inline-flex min-h-[24px] shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition hover:brightness-95"
                style={{
                  backgroundColor: style.soft,
                  color: style.text,
                  borderColor: withAlpha(style.color, 0.3),
                }}
              >
                <Plus className="h-3 w-3 shrink-0" aria-hidden="true" />
                {t('itinerary.pickSpots')}
              </button>
            </>
          ) : (
            <>
              {allUnscheduledGeo ? (
                <button
                  type="button"
                  onClick={openGeoAssign}
                  className="inline-flex min-h-[24px] shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-100"
                >
                  <CalendarDays className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">{t('itinerary.assignDay')}</span>
                  <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
                </button>
              ) : singleDay !== null ? (
                (() => {
                  const singleTone = dayToneForNumber(singleDay);
                  return (
                    <button
                      type="button"
                      onClick={openGeoAssign}
                      style={{
                        backgroundColor: singleTone.soft,
                        color: singleTone.text,
                        borderColor: withAlpha(singleTone.color, 0.3),
                      }}
                      className="inline-flex min-h-[24px] shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition hover:brightness-95"
                    >
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: singleTone.color }}
                      />
                      <span className="truncate">
                        {formatDayChipLabel(singleDay, startDate, 'mobile', t)}
                      </span>
                      <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
                    </button>
                  );
                })()
              ) : (
                (() => {
                  const breakdownTitle = [
                    ...distribution.days.map((entry) =>
                      t('itinerary.dayBreakdownItem', { day: entry.day, count: entry.count }),
                    ),
                    ...(distribution.unscheduled > 0
                      ? [
                          t('itinerary.unscheduledBreakdownItem', {
                            count: distribution.unscheduled,
                          }),
                        ]
                      : []),
                  ].join(' · ');
                  const label =
                    distribution.unscheduled === 0
                      ? t('itinerary.daysCountLabel', { count: distribution.days.length })
                      : t('itinerary.daysCountWithUnscheduled', {
                          count: distribution.days.length,
                          unscheduled: distribution.unscheduled,
                        });
                  return (
                    <button
                      type="button"
                      onClick={openGeoAssign}
                      title={breakdownTitle}
                      className="inline-flex min-h-[24px] shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-50"
                    >
                      <span
                        className="inline-flex shrink-0 items-center -space-x-1"
                        aria-hidden="true"
                      >
                        {distribution.days.slice(0, 3).map((entry) => (
                          <span
                            key={entry.day}
                            className="h-2.5 w-2.5 rounded-full ring-[1.5px] ring-white"
                            style={{ backgroundColor: dayColorForNumber(entry.day) }}
                          />
                        ))}
                      </span>
                      <span className="truncate">{label}</span>
                      <ChevronDown
                        className="h-3 w-3 shrink-0 text-slate-400"
                        aria-hidden="true"
                      />
                    </button>
                  );
                })()
              )}
              {schedule.startTime ? (
                <button
                  type="button"
                  onClick={openSchedule}
                  className="inline-flex min-h-[24px] shrink-0 items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700 transition hover:bg-brand-100"
                >
                  <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="whitespace-nowrap">
                    {t('itinerary.departureTimeLabel', {
                      time: formatClockTime(schedule.startTime, i18n.language),
                    })}
                  </span>
                </button>
              ) : null}
            </>
          )}
          {isRouteFallback || (spots.length > 0 && route) ? (
            <span className="ml-auto inline-flex shrink-0 items-center gap-1.5">
              {isRouteFallback ? (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    ensureFocused();
                    planner.retryRoutes();
                  }}
                  title={t('cluster.retryRouteTitle')}
                  aria-label={t('cluster.retryRouteTitle')}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800 transition hover:bg-amber-100"
                >
                  <RefreshCw className="h-2.5 w-2.5" aria-hidden="true" />
                  {t('cluster.retryRoute')}
                </button>
              ) : null}
              {spots.length > 0 && route ? (
                <span className="shrink-0 whitespace-nowrap text-[11px] tabular-nums text-slate-500">
                  {duration} · {distance}
                </span>
              ) : null}
            </span>
          ) : null}
        </div>
      )}

      {open ? (
        <div className="border-t border-slate-100">
          {isCustomOrder ? (
            <div className="flex items-center justify-between gap-2 border-b border-amber-200/70 bg-amber-50/80 px-2.5 py-1.5">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100/80 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
                {t('cluster.customOrderBadge')}
              </span>
              <button
                type="button"
                onClick={() => {
                  ensureFocused();
                  void planner.resetClusterOrder(cluster.key);
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-amber-200/90 bg-white px-2.5 py-1 text-[11px] font-semibold text-brand-700 shadow-2xs transition hover:border-brand-300 hover:bg-brand-50"
              >
                <RotateCcw className="h-3 w-3" />
                {compact ? t('cluster.resetOrderShort') : t('cluster.resetOrder')}
              </button>
            </div>
          ) : null}

          {isDayCard && spots.length === 0 ? (
            <div className="space-y-2.5 px-3 py-3">
              <p className="text-[11.5px] leading-relaxed text-slate-500">
                {t('itinerary.pickSpotsEmptyHint')}
              </p>
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  ensureFocused();
                  setDayPickerOpen(true);
                }}
                className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl bg-brand-600 px-3 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-brand-700"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {t('itinerary.pickSpotsForDay', { day: dayKeyParsed })}
              </button>
              {planner.fullGeoClusters.length > 0 ? (
                <div>
                  <p className="mb-1 text-[10.5px] font-semibold text-slate-500">
                    {t('itinerary.assignWholeGroup')}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {planner.fullGeoClusters.map((geoCluster) => {
                      const pillStyle = styleForClusterKey(
                        geoCluster.key,
                        planner.fullGeoClusters,
                      );
                      return (
                        <button
                          key={geoCluster.key}
                          type="button"
                          onClick={() => void planner.assignClusterToDay(geoCluster.key, dayKeyParsed, 'all')}
                          className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 shadow-2xs transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700"
                        >
                          <span
                            className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[9px] font-bold leading-none"
                            style={{ background: pillStyle.soft, color: pillStyle.text }}
                            aria-hidden="true"
                          >
                            {pillStyle.badge}
                          </span>
                          <span className="max-w-[120px] truncate">{geoCluster.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
          <>
          {selectMode && spots.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 border-b border-brand-200/80 bg-brand-50/80 px-2.5 py-1.5">
              <button
                type="button"
                onClick={toggleSelectAll}
                className="rounded-lg border border-brand-200 bg-white px-2 py-1 text-[11px] font-semibold text-brand-700 transition hover:bg-brand-50"
              >
                {allSelected ? t('itinerary.clearGroup') : t('itinerary.selectAll')}
              </button>
              <span className="text-[11px] font-semibold tabular-nums text-brand-800">
                {t('itinerary.selectedCount', { count: selectedCount })}
              </span>
              <div className="ml-auto flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={selectedCount === 0 || bulkSaving}
                  onClick={(event) => {
                    event.stopPropagation();
                    setBulkAssignAnchor(anchorSpotMenu(event.currentTarget.getBoundingClientRect()));
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-brand-600 px-2.5 py-1 text-[11px] font-semibold text-white shadow-2xs transition hover:bg-brand-700 disabled:opacity-40"
                >
                  <CalendarDays className="h-3 w-3" aria-hidden="true" />
                  {t('itinerary.assignSelectedToDay')}
                  <ChevronDown className="h-3 w-3" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => toggleSelectMode()}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-50"
                >
                  {t('cluster.reorderDone')}
                </button>
              </div>
            </div>
          ) : null}
          <div className="relative">
            <ul
              ref={reorder.listRef}
              className={
                compact && reorderMode
                  ? 'space-y-1.5 bg-slate-50/90 p-2'
                  : 'divide-y divide-slate-50'
              }
            >
            {spots.map((spot, index) => {
              const isRecentSpot = spot.id === recentSpotId;
              const isSelected = selectMode && selectedSpotIds.has(spot.id);
              const isDragging = reorder.draggingIndex === index;
              const isSettled = spot.id === settledSpotId;
              const nodeTone =
                isDragging || isSettled
                  ? { backgroundColor: style.color, color: '#ffffff' }
                  : { backgroundColor: `${style.color}22`, color: style.color };
              const longPressProps =
                compact && canReorder && !reorderMode ? longPress.handleProps() : undefined;

              if (compact && reorderMode) {
                return (
                  <li
                    key={spot.id}
                    data-reorder-item
                    data-flip-key={spot.id}
                    style={reorder.itemStyle(index)}
                    className={`relative flex items-center gap-2 rounded-xl border border-slate-200/90 bg-white px-2 py-2 shadow-2xs transition-colors ${
                      isDragging
                        ? 'border-brand-400/70 bg-white shadow-lg ring-2 ring-brand-500/30 select-none'
                        : ''
                    } ${isSettled ? 'reorder-row-settle' : ''}`}
                  >
                    <button
                      type="button"
                      {...reorder.handleProps(index)}
                      aria-label={t('cluster.dragHandleAria', { name: spot.name })}
                      className="inline-flex shrink-0 touch-none cursor-grab items-center gap-1.5 rounded-lg py-1 pl-1 pr-1.5 transition active:cursor-grabbing active:bg-brand-50/80"
                    >
                      <GripVertical
                        className={`h-4 w-4 ${isDragging ? 'text-brand-600' : 'text-slate-400'}`}
                      />
                      <span
                        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10.5px] font-bold tabular-nums transition-colors"
                        style={nodeTone}
                      >
                        {index + 1}
                      </span>
                    </button>
                    <span
                      className={`min-w-0 flex-1 truncate text-[12.5px] font-medium ${
                        spot.visited === true ? 'text-slate-400 line-through' : 'text-slate-900'
                      }`}
                    >
                      {spot.name}
                    </span>
                    <span className="inline-flex shrink-0 items-center overflow-hidden rounded-lg border border-slate-200 bg-white divide-x divide-slate-200 shadow-2xs">
                      <button
                        type="button"
                        onClick={() => moveSpotFromButton(index, index - 1)}
                        disabled={index === 0}
                        aria-label={t('cluster.moveUpAria', { name: spot.name })}
                        className="inline-flex h-7 w-7 items-center justify-center text-slate-600 transition hover:bg-slate-50 active:bg-slate-100 disabled:opacity-30"
                      >
                        <ChevronUp className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveSpotFromButton(index, index + 1)}
                        disabled={index === spots.length - 1}
                        aria-label={t('cluster.moveDownAria', { name: spot.name })}
                        className="inline-flex h-7 w-7 items-center justify-center text-slate-600 transition hover:bg-slate-50 active:bg-slate-100 disabled:opacity-30"
                      >
                        <ChevronDown className="h-4 w-4" />
                      </button>
                    </span>
                  </li>
                );
              }

              const step = stepForIndex(index);
              const prevStep = index > 0 ? stepForIndex(index - 1) : undefined;
              const legKm = step ? step.distanceKm : 0;
              const legMin = step
                ? index === 0
                  ? step.etaMin
                  : Math.max(0, step.etaMin - (prevStep?.etaMin ?? 0))
                : 0;
              const showLeg = legKm > 0 && (index > 0 || planner.hasBase);
              const geoInfo = planner.geoClusterOfSpot(spot.id);
              const spotDay = planner.effectiveSpotDays.get(spot.id) ?? null;
              const normalizedHours = normalizeOpeningHours(spot.openingHours);
              const hoursDisplay =
                schedule.startTime && normalizedHours !== '24/7' && normalizedHours !== null
                  ? formatOpeningHoursDisplay(normalizedHours, i18n.language)
                  : null;
              const badgeSchedule = {
                startDate,
                dayNumber: schedule.dayNumber,
                startTime: schedule.startTime,
              };

              const handleSpotClick = (): void => {
                if (reorder.consumeSuppressedClick()) {
                  return;
                }
                if (longPressProps && longPress.consumeSuppressedClick()) {
                  return;
                }
                if (selectMode) {
                  toggleSelectSpot(spot.id);
                  return;
                }
                if (onFocusSpot) {
                  onFocusSpot(spot.id);
                  return;
                }
                onEditSpot(spot);
              };

              return (
                <li
                  key={spot.id}
                  data-reorder-item
                  data-flip-key={spot.id}
                  ref={isRecentSpot ? recentRowRef : undefined}
                  {...(!compact && canReorder && !selectMode ? reorder.rowDragProps(index) : {})}
                  style={reorder.itemStyle(index)}
                  className={`group relative px-2.5 py-1.5 transition-colors ${
                    isSelected ? 'bg-brand-50/70' : ''
                  } ${
                    isRecentSpot
                      ? 'rounded-lg bg-brand-50/90 ring-1 ring-inset ring-brand-200'
                      : ''
                  } ${
                    isDragging
                      ? 'rounded-xl bg-white shadow-lg ring-1 ring-brand-500/40 select-none'
                      : ''
                  } ${isSettled ? 'reorder-row-settle' : ''} ${
                    !compact && canReorder && !selectMode
                      ? 'cursor-grab active:cursor-grabbing'
                      : ''
                  }`}
                >
                  {showLeg ? (
                    <div className="mb-1 flex items-center gap-1 pl-[26px] text-[10px] font-medium text-slate-400">
                      <span aria-hidden="true">↓</span>
                      <span className="tabular-nums">{formatDuration(legMin)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{formatKm(legKm)}</span>
                      {index === 0 ? (
                        <span className="truncate">{t('itinerary.legFromBase')}</span>
                      ) : null}
                    </div>
                  ) : null}
                  <div className="flex items-start gap-1.5">
                  {!compact && canReorder && !selectMode ? (
                    <button
                      type="button"
                      {...reorder.handleProps(index)}
                      aria-label={t('cluster.dragHandleAria', { name: spot.name })}
                      className={`mt-0.5 shrink-0 cursor-grab rounded p-0.5 transition active:cursor-grabbing ${
                        isDragging ? 'text-brand-600' : 'text-slate-400/80 group-hover:text-slate-600'
                      }`}
                    >
                      <GripVertical className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                  <span className="relative mt-0.5 flex shrink-0 flex-col items-center self-stretch">
                    <span
                      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10.5px] font-bold tabular-nums transition-colors"
                      style={nodeTone}
                    >
                      {index + 1}
                    </span>
                    {index < spots.length - 1 && reorder.draggingIndex === null ? (
                      <span
                        aria-hidden="true"
                        className="w-px flex-1 border-l border-dashed"
                        style={{ borderColor: `${style.color}44` }}
                      />
                    ) : null}
                  </span>
                  <label data-no-drag className="mt-0.5 flex shrink-0 cursor-pointer items-center">
                    {selectMode ? (
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelectSpot(spot.id)}
                        aria-label={t('itinerary.toggleSelectSpotAria', { name: spot.name })}
                        className="h-3.5 w-3.5 cursor-pointer rounded border-slate-300 accent-brand-600"
                      />
                    ) : (
                      <input
                        type="checkbox"
                        checked={spot.visited === true}
                        onChange={() => {
                          ensureFocused();
                          void planner.toggleVisited(spot);
                        }}
                        aria-label={t('cluster.toggleVisitedAria', { name: spot.name })}
                        className="h-3.5 w-3.5 cursor-pointer rounded border-slate-300 accent-brand-600"
                      />
                    )}
                  </label>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        {...(longPressProps ?? {})}
                        onClick={handleSpotClick}
                        title={onFocusSpot ? t('cluster.focusSpotTitle') : undefined}
                        className="min-w-0 flex-1 text-left"
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span
                            className={`min-w-0 truncate text-[12.5px] font-medium ${
                              spot.visited === true
                                ? 'text-slate-400 line-through'
                                : 'text-slate-900'
                            }`}
                          >
                            {spot.name}
                          </span>
                          {isRecentSpot && recentSpotKind ? (
                            <span className="inline-flex shrink-0 items-center rounded-full bg-brand-100 px-1.5 py-0.5 text-[10px] font-semibold text-brand-700">
                              {recentSpotKind === 'updated'
                                ? t('cluster.spotUpdatedBadge')
                                : t('cluster.spotAddedBadge')}
                            </span>
                          ) : null}
                        </span>
                      </button>
                      {compact && reorderMode ? null : (
                        <SpotDayTrigger
                          dayNumber={spotDay}
                          variant={compact ? 'mobile' : 'desktop'}
                          onClick={(event) => openSpotDayPicker(event, spot)}
                        />
                      )}
                      <button
                        type="button"
                        data-no-drag
                        onClick={(event) => openMenu(event, spot)}
                        aria-label={t('cluster.spotOptionsAria', { name: spot.name })}
                        className="shrink-0 rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                      >
                        <MoreVertical className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="mt-0.5 flex items-end gap-1.5">
                      <button
                        type="button"
                        {...(longPressProps ?? {})}
                        onClick={handleSpotClick}
                        title={onFocusSpot ? t('cluster.focusSpotTitle') : undefined}
                        className="min-w-0 flex-1 text-left"
                      >
                        <span className="flex min-w-0 items-center gap-1 overflow-hidden whitespace-nowrap text-[10.5px] text-slate-500">
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{ background: geoInfo?.color ?? style.color }}
                            aria-hidden="true"
                          />
                          <span className="shrink-0">{categoryLabel(spot.category)}</span>
                          {isDayCard && geoInfo ? (
                            <span
                              title={geoInfo.name}
                              className="inline-flex min-w-0 max-w-[120px] shrink items-center gap-1 truncate rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                              style={{
                                background: withAlpha(geoInfo.color, 0.12),
                                color: geoInfo.color,
                              }}
                            >
                              <span className="shrink-0">{geoInfo.badge}</span>
                              {geoInfo.name.trim() !== geoInfo.badge ? (
                                <span className="truncate">{geoInfo.name}</span>
                              ) : null}
                            </span>
                          ) : null}
                          <span className="shrink-0 text-slate-300">·</span>
                          <span className="shrink-0">
                            {formatDistanceFromBase(spot, planner.base)}
                          </span>
                        </span>
                        {spot.openingHours ? (
                          hoursDisplay ? (
                            <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                              <span className="whitespace-nowrap text-[10.5px] text-slate-500">
                                {hoursDisplay}
                              </span>
                              <OpeningHoursBadge
                                openingHours={spot.openingHours}
                                size="xs"
                                className="shrink-0"
                                schedule={badgeSchedule}
                              />
                            </span>
                          ) : (
                            <span className="mt-0.5 flex max-w-full">
                              <OpeningHoursBadge
                                openingHours={spot.openingHours}
                                size="xs"
                                schedule={badgeSchedule}
                              />
                            </span>
                          )
                        ) : null}
                      </button>
                      {!compact && canReorder && !selectMode ? (
                        <span
                          data-no-drag
                          className="inline-flex shrink-0 items-center overflow-hidden rounded-lg border border-slate-200 bg-white divide-x divide-slate-200 shadow-2xs transition-opacity opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto"
                        >
                          <button
                            type="button"
                            onClick={() => moveSpotFromButton(index, index - 1)}
                            disabled={index === 0}
                            aria-label={t('cluster.moveUpAria', { name: spot.name })}
                            className="inline-flex h-6 w-6 items-center justify-center text-slate-600 transition hover:bg-slate-50 hover:text-brand-700 disabled:opacity-30"
                          >
                            <ChevronUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveSpotFromButton(index, index + 1)}
                            disabled={index === spots.length - 1}
                            aria-label={t('cluster.moveDownAria', { name: spot.name })}
                            className="inline-flex h-6 w-6 items-center justify-center text-slate-600 transition hover:bg-slate-50 hover:text-brand-700 disabled:opacity-30"
                          >
                            <ChevronDown className="h-3.5 w-3.5" />
                          </button>
                        </span>
                      ) : null}
                    </div>
                  </div>
                  </div>
                </li>
              );
            })}
            </ul>
            {canReorder ? (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-2 top-0 z-30"
                style={{
                  transform: `translate3d(0, ${railRenderY}px, 0)`,
                  opacity: activeRailY !== null ? 1 : 0,
                  transition: 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1), opacity 150ms ease',
                }}
              >
                <div className="-translate-y-1/2 flex items-center">
                  <span className="reorder-rail-dot h-2.5 w-2.5 shrink-0 rounded-full border-2 border-white bg-brand-600" />
                  <span className="reorder-rail-line h-0.5 flex-1 rounded-full" />
                  <span className="absolute left-1/2 -translate-x-1/2 inline-flex h-4 items-center rounded-full border border-brand-200 bg-brand-50 px-1.5 text-brand-700 shadow-2xs">
                    <ArrowUpDown className="h-2.5 w-2.5" />
                  </span>
                </div>
              </div>
            ) : null}
          </div>

          {!isUnscheduledCard ? (
            <>
              <div className="border-t border-slate-100 bg-slate-50/60">
                <div className="h-[3px] w-full bg-slate-200/70" aria-hidden="true">
                  <div
                    className="h-full transition-all duration-300"
                    style={{
                      width: `${
                        counter.total > 0
                          ? Math.round((counter.done / counter.total) * 100)
                          : 0
                      }%`,
                      backgroundColor: style.color,
                    }}
                  />
                </div>
                <div
                  className={`flex items-center gap-2 ${compact ? 'px-2.5 py-2' : 'px-2.5 py-2'}`}
                >
                  <span className="min-w-0 flex-1 truncate text-[10.5px] font-medium text-slate-500">
                    {counter.label}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      ensureFocused();
                      onOpenMaps(maps.url, maps.warnings);
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-white shadow-sm transition hover:brightness-110"
                    style={{ background: style.color }}
                  >
                    {t('cluster.openGoogleMaps')}
                    <ExternalLink className="h-3 w-3" />
                  </button>
                </div>
              </div>
              {maps.warnings.length > 0 ? (
                <p className="flex items-start gap-1 border-t border-amber-100 bg-amber-50 px-2.5 py-1.5 text-[10.5px] leading-snug text-amber-700">
                  <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" />
                  <span>{maps.warnings.map((warning) => translateMessage(warning)).join(' ')}</span>
                </p>
              ) : null}
            </>
          ) : null}
          </>
          )}
        </div>
      ) : null}

      {menu && moveTarget ? (
        <SpotOptionsMenu
          planner={planner}
          spot={moveTarget}
          currentClusterKey={cluster.key}
          anchor={menu}
          onEditSpot={onEditSpot}
          onStartNavigation={onStartNavigation}
          onMoveSpotToDay={(spot, anchor) => {
            setQuickPicker({ spot, anchor });
          }}
          onClose={() => {
            setMenu(null);
            setMoveTarget(null);
          }}
        />
      ) : null}

      {isDayCard ? (
        <DaySpotPickerModal
          open={dayPickerOpen}
          dayNumber={dayKeyParsed}
          startDate={startDate}
          geoClusters={planner.fullGeoClusters}
          spotById={planner.spotById}
          effectiveSpotDays={planner.effectiveSpotDays}
          variant={compact ? 'mobile' : 'desktop'}
          onSave={planner.assignSpotsToDay}
          onClose={() => setDayPickerOpen(false)}
        />
      ) : null}

      <SpotDayQuickPicker
        open={quickPicker !== null}
        spotName={quickPicker?.spot.name ?? ''}
        currentDay={
          quickPicker ? (planner.effectiveSpotDays.get(quickPicker.spot.id) ?? null) : null
        }
        days={planner.tripDays.days}
        startDate={startDate}
        anchor={quickPicker?.anchor ?? null}
        variant={compact ? 'mobile' : 'desktop'}
        onSelectDay={(dayNumber) => {
          if (!quickPicker) {
            return;
          }
          void planner.setSpotDay(quickPicker.spot.id, dayNumber);
        }}
        onAddDay={planner.addDay}
        onClose={() => setQuickPicker(null)}
      />

      {isGeoCard && geoAssign && typeof document !== 'undefined'
        ? createPortal(
            <>
              <button
                type="button"
                aria-label={t('common.closeMenu')}
                onClick={() => setGeoAssign(null)}
                className="fixed inset-0 z-[1299] cursor-default bg-transparent"
                style={{ zIndex: 1299 }}
              />
              <div
                role="menu"
                style={{
                  position: 'fixed',
                  left: geoAssign.anchor.left,
                  top: geoAssign.anchor.top,
                  zIndex: 1300,
                }}
                className="z-[1300] w-[268px] overflow-hidden rounded-xl border border-slate-200 bg-white p-2.5 shadow-2xl ring-1 ring-slate-900/5"
              >
                <p className="truncate text-[12px] font-semibold text-slate-800">{cluster.name}</p>
                {distribution.days.length > 0 ? (
                  <div className="mt-1.5 flex max-h-28 flex-wrap gap-1 overflow-y-auto rounded-lg bg-slate-50 p-1.5 thin-scrollbar">
                    {distribution.days.map((entry) => {
                      const entryTone = dayToneForNumber(entry.day);
                      return (
                        <span
                          key={entry.day}
                          className="inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold"
                          style={{
                            backgroundColor: entryTone.soft,
                            color: entryTone.text,
                            borderColor: withAlpha(entryTone.color, 0.25),
                          }}
                        >
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{ backgroundColor: entryTone.color }}
                            aria-hidden="true"
                          />
                          {t('itinerary.dayBreakdownItem', { day: entry.day, count: entry.count })}
                        </span>
                      );
                    })}
                    {distribution.unscheduled > 0 ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-slate-400"
                          aria-hidden="true"
                        />
                        {t('itinerary.unscheduledBreakdownItem', {
                          count: distribution.unscheduled,
                        })}
                      </span>
                    ) : null}
                  </div>
                ) : null}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setGeoAssign((current) => (current ? { ...current, mode: 'all' } : current))
                    }
                    aria-pressed={geoAssign.mode === 'all'}
                    className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold transition ${
                      geoAssign.mode === 'all'
                        ? 'bg-brand-600 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {t('itinerary.assignWholeGroup')}
                  </button>
                  <button
                    type="button"
                    disabled={unscheduledInCluster === 0}
                    onClick={() =>
                      setGeoAssign((current) =>
                        current ? { ...current, mode: 'unscheduledOnly' } : current,
                      )
                    }
                    aria-pressed={geoAssign.mode === 'unscheduledOnly'}
                    className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold transition disabled:opacity-40 ${
                      geoAssign.mode === 'unscheduledOnly'
                        ? 'bg-brand-600 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {t('itinerary.assignUnscheduledOnly', { count: unscheduledInCluster })}
                  </button>
                </div>
                <div className="mt-2 flex max-h-40 flex-wrap gap-1.5 overflow-y-auto thin-scrollbar">
                  {geoAssignDays.map((day) => (
                    <button
                      key={day}
                      type="button"
                      onClick={() => assignClusterDay(day)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700"
                    >
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: dayColorForNumber(day) }}
                      />
                      {formatDayChipLabel(day, startDate, 'mobile', t)}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={addDayAndAssignCluster}
                    className="inline-flex items-center gap-1 rounded-full border border-dashed border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-600 transition hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700"
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" />
                    {t('itinerary.addDay')}
                  </button>
                  {geoAssign.mode === 'all' && assignedInCluster > 0 ? (
                    <button
                      type="button"
                      onClick={() => assignClusterDay(null)}
                      className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-100"
                    >
                      {t('itinerary.unscheduled')}
                    </button>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setGeoAssign(null);
                    setScheduleOpen(true);
                  }}
                  className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  {t('itinerary.startTime')}
                </button>
              </div>
            </>,
            document.body,
          )
        : null}

      {bulkAssignAnchor !== null && typeof document !== 'undefined'
        ? (() => {
            const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1024;
            const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 768;
            const left = Math.max(8, Math.min(bulkAssignAnchor.left, viewportWidth - 268 - 8));
            const top = Math.max(8, Math.min(bulkAssignAnchor.top, viewportHeight - 280 - 8));
            return createPortal(
              <>
                <button
                  type="button"
                  aria-label={t('common.closeMenu')}
                  onClick={() => setBulkAssignAnchor(null)}
                  className="fixed inset-0 z-[1299] cursor-default bg-transparent"
                  style={{ zIndex: 1299 }}
                />
                <div
                  role="menu"
                  style={{ position: 'fixed', left, top, zIndex: 1300 }}
                  className="z-[1300] w-[268px] overflow-hidden rounded-xl border border-slate-200 bg-white p-2.5 shadow-2xl ring-1 ring-slate-900/5"
                >
                  <p className="mb-2 truncate text-[12px] font-semibold text-slate-700">
                    {t('itinerary.selectedCount', { count: selectedCount })}
                  </p>
                  <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto thin-scrollbar">
                    {geoAssignDays.map((day) => (
                      <button
                        key={day}
                        type="button"
                        disabled={bulkSaving}
                        onClick={() => void handleBulkAssign(day)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 disabled:opacity-40"
                      >
                        <span
                          aria-hidden="true"
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: dayColorForNumber(day) }}
                        />
                        {formatDayChipLabel(day, startDate, 'mobile', t)}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        planner.addDay();
                      }}
                      className="inline-flex items-center gap-1 rounded-full border border-dashed border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-600 transition hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700"
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" />
                      {t('itinerary.addDay')}
                    </button>
                    {!isUnscheduledCard ? (
                      <button
                        type="button"
                        disabled={bulkSaving}
                        onClick={() => void handleBulkAssign(null)}
                        className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-100 disabled:opacity-40"
                      >
                        {t('itinerary.unscheduled')}
                      </button>
                    ) : null}
                  </div>
                </div>
              </>,
              document.body,
            );
          })()
        : null}

      {!isUnscheduledCard ? (
        <ClusterScheduleDrawer
          open={scheduleOpen}
          clusterName={cardScheduleName}
          existingDays={planner.tripDays.days}
          countsByDay={planner.tripDays.countsByDay}
          startDate={startDate}
          dayNumber={schedule.dayNumber}
          startTime={schedule.startTime}
          variant={compact ? 'mobile' : 'desktop'}
          onSave={(patch) => {
            void planner.updateClusterSchedule(cluster.key, patch);
          }}
          onDeleteDay={planner.deleteDay}
          onClose={() => setScheduleOpen(false)}
        />
      ) : null}
    </section>
  );
}

export interface SpotOptionsMenuProps {
  planner: TripPlanner;
  spot: Spot;
  currentClusterKey: string;
  anchor: SpotMenuAnchor;
  onEditSpot: (spot: Spot) => void;
  onStartNavigation?: (spot: Spot, clusterKey: string) => void;
  onMoveSpotToDay?: (spot: Spot, anchor: SpotMenuAnchor) => void;
  onClose: () => void;
}

/** Floating `⋮` menu for editing, deleting, or moving a spot across clusters. */
export function SpotOptionsMenu({
  planner,
  spot,
  currentClusterKey,
  anchor,
  onEditSpot,
  onStartNavigation,
  onMoveSpotToDay,
  onClose,
}: SpotOptionsMenuProps): React.JSX.Element {
  const { t } = useTranslation();
  const menu = (
    <>
      {closeOnBackdrop(onClose, t('common.closeMenu'))}
      <div
        role="menu"
        style={{ position: 'fixed', left: anchor.left, top: anchor.top }}
        className="z-[1050] w-[188px] overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl"
      >
        <p className="truncate px-2.5 py-1 text-[11px] font-semibold text-slate-700">
          {spot.name}
        </p>
        {onStartNavigation ? (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onStartNavigation(spot, currentClusterKey);
              onClose();
            }}
            className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[12px] font-semibold text-brand-700 transition hover:bg-brand-50"
          >
            <Navigation className="h-3 w-3" />
            {t('navigation.startGoing')}
          </button>
        ) : null}
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onEditSpot(spot);
            onClose();
          }}
          className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[12px] font-medium text-slate-600 transition hover:bg-slate-50"
        >
          <Pencil className="h-3 w-3" />
          {t('cluster.editSpot')}
        </button>
        {onMoveSpotToDay ? (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onMoveSpotToDay(spot, anchor);
              onClose();
            }}
            className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[12px] font-medium text-slate-600 transition hover:bg-slate-50"
          >
            <CalendarDays className="h-3 w-3" />
            {t('itinerary.moveSpotToDay')}
          </button>
        ) : null}
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            void planner.deleteSpotById(spot.id);
            onClose();
          }}
          className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[12px] font-medium text-rose-600 transition hover:bg-rose-50"
        >
          <Trash2 className="h-3 w-3" />
          {t('cluster.deleteSpot')}
        </button>
        <div className="my-1 border-t border-slate-100" />
        <p className="flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-500">
          <ArrowRightLeft className="h-2.5 w-2.5" />
          {t('cluster.moveCluster')}
        </p>
        <div className="max-h-40 overflow-y-auto thin-scrollbar">
          {planner.fullGeoClusters
            .filter((candidate) => candidate.key !== currentClusterKey)
            .map((candidate) => {
              const candidateStyle = styleForClusterKey(candidate.key, planner.fullGeoClusters);
              return (
                <button
                  key={candidate.key}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    void planner.moveSpotToCluster(spot, candidate.key);
                    onClose();
                  }}
                  className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[12px] text-slate-600 transition hover:bg-slate-50"
                >
                  <span
                    className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-bold text-white"
                    style={{ background: candidateStyle.color }}
                  >
                    {candidateStyle.badge}
                  </span>
                  <span className="truncate">{candidate.name}</span>
                </button>
              );
            })}
          {spot.manualClusterId ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                void planner.moveSpotToCluster(spot, null);
                onClose();
              }}
              className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[12px] text-slate-500 transition hover:bg-slate-50"
            >
              <Check className="h-3 w-3" />
              {t('cluster.clearManualCluster')}
            </button>
          ) : null}
        </div>
      </div>
    </>
  );
  return typeof document !== 'undefined' ? createPortal(menu, document.body) : menu;
}

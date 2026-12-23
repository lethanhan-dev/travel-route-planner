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
  MoreVertical,
  Navigation,
  Pencil,
  RotateCcw,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import {
  normalizeOpeningHours,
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
import { styleForClusterKey } from '../lib/clusterColors';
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
import { formatDayChipLabel } from './DayFilterBar';
import { OpeningHoursBadge } from './OpeningHoursBadge';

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

  const style = useMemo(
    () => styleForClusterKey(cluster.key, planner.allClusters),
    [cluster.key, planner.allClusters],
  );
  const spots = useMemo(() => planner.orderedSpots(cluster), [planner, cluster]);
  const route = planner.routeOfCluster(cluster.key);
  const schedule = planner.clusterScheduleOf(cluster.key);
  const startDate = planner.activeTrip?.startDate ?? null;
  const counter = visitedCounter(spots);
  const maps = useMemo(() => planner.googleMapsFor(cluster), [planner, cluster]);
  const distance = formatKm(route?.totalDistanceKm ?? null);
  const duration = formatDuration(route?.totalDurationMin ?? null);
  const compact = variant === 'mobile';
  const dimmed = highlightedClusterKey !== null && highlightedClusterKey !== cluster.key;
  const canReorder = spots.length >= 2 && !planner.hasActiveSpotFilter;
  const isCustomOrder = planner.hasCustomOrder(cluster);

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
    enabled: open && canReorder && (compact ? reorderMode : true),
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
      className={`overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition-opacity ${
        showDimmed ? 'opacity-45 hover:opacity-90' : ''
      }`}
      style={{ borderLeftColor: style.color, borderLeftWidth: 3 }}
    >
      <header className="flex items-center gap-2 px-2.5 py-2">
        <button
          type="button"
          onClick={toggleOpen}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <span
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white"
            style={{ background: style.color }}
          >
            {style.badge}
          </span>
          <span className="min-w-0 flex-1">
            {renaming ? null : (
              <span className="block truncate text-[13px] font-semibold text-slate-900">
                {cluster.name}
              </span>
            )}
            <span className="block truncate text-[11px] text-slate-500">
              {t('format.spotCount', { count: spots.length })} · {distance} · {duration}
              {route?.source === 'haversine' ? t('cluster.straightSuffix') : ''}
            </span>
          </span>
        </button>

        {compact && open && spots.length >= 2 ? (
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

        {renaming ? (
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

      <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 px-2.5 py-1.5">
        <button
          type="button"
          onClick={openSchedule}
          className={`inline-flex min-h-[24px] shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold transition ${
            schedule.dayNumber !== null
              ? 'bg-brand-50 text-brand-700 hover:bg-brand-100'
              : 'border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
          }`}
        >
          {schedule.dayNumber !== null ? (
            <CalendarDays className="h-3 w-3 shrink-0" aria-hidden="true" />
          ) : null}
          <span className="truncate">
            {schedule.dayNumber !== null
              ? formatDayChipLabel(schedule.dayNumber, startDate, 'mobile', t)
              : t('itinerary.assignDay')}
          </span>
          <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
        </button>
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
        {spots.length > 0 && route ? (
          <span className="ml-auto shrink-0 whitespace-nowrap text-[11px] tabular-nums text-slate-500">
            {duration} · {distance}
          </span>
        ) : null}
      </div>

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

              return (
                <li
                  key={spot.id}
                  data-reorder-item
                  data-flip-key={spot.id}
                  ref={isRecentSpot ? recentRowRef : undefined}
                  {...(!compact && canReorder ? reorder.rowDragProps(index) : {})}
                  style={reorder.itemStyle(index)}
                  className={`group relative px-2.5 py-1.5 transition-colors ${
                    isRecentSpot
                      ? 'rounded-lg bg-brand-50/90 ring-1 ring-inset ring-brand-200'
                      : ''
                  } ${
                    isDragging
                      ? 'rounded-xl bg-white shadow-lg ring-1 ring-brand-500/40 select-none'
                      : ''
                  } ${isSettled ? 'reorder-row-settle' : ''} ${
                    !compact && canReorder ? 'cursor-grab active:cursor-grabbing' : ''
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
                  {!compact && canReorder ? (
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
                  </label>
                  <button
                    type="button"
                    {...(longPressProps ?? {})}
                    onClick={() => {
                      if (reorder.consumeSuppressedClick()) {
                        return;
                      }
                      if (longPressProps && longPress.consumeSuppressedClick()) {
                        return;
                      }
                      if (onFocusSpot) {
                        onFocusSpot(spot.id);
                        return;
                      }
                      onEditSpot(spot);
                    }}
                    title={onFocusSpot ? t('cluster.focusSpotTitle') : undefined}
                    className="min-w-0 flex-1 text-left"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span
                        className={`min-w-0 truncate text-[12.5px] font-medium ${
                          spot.visited === true ? 'text-slate-400 line-through' : 'text-slate-900'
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
                    <span className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-slate-500">
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ background: style.color }}
                        aria-hidden="true"
                      />
                      {categoryLabel(spot.category)}
                      <span className="text-slate-300">·</span>
                      {formatDistanceFromBase(spot, planner.base)}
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
                  {!compact && canReorder ? (
                    <span
                      data-no-drag
                      className="inline-flex shrink-0 items-center self-center overflow-hidden rounded-lg border border-slate-200 bg-white divide-x divide-slate-200 shadow-2xs opacity-0 transition group-hover:opacity-100 focus-within:opacity-100"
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

          <div className={`flex items-center gap-2 border-t border-slate-100 bg-slate-50/60 ${compact ? 'px-2.5 py-2' : 'px-2.5 py-2'}`}>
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
          {maps.warnings.length > 0 ? (
            <p className="flex items-start gap-1 border-t border-amber-100 bg-amber-50 px-2.5 py-1.5 text-[10.5px] leading-snug text-amber-700">
              <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" />
              <span>{maps.warnings.map((warning) => translateMessage(warning)).join(' ')}</span>
            </p>
          ) : null}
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
          onClose={() => {
            setMenu(null);
            setMoveTarget(null);
          }}
        />
      ) : null}

      <ClusterScheduleDrawer
        open={scheduleOpen}
        clusterName={cluster.name}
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
          {planner.clusters
            .filter((candidate) => candidate.key !== currentClusterKey)
            .map((candidate) => {
              const candidateStyle = styleForClusterKey(candidate.key, planner.allClusters);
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

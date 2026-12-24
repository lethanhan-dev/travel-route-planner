import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  CalendarDays,
  ChevronDown,
  ExternalLink,
  ListChecks,
  MoreVertical,
  Plus,
  Search,
  X,
} from 'lucide-react';
import {
  MAX_TRIP_DAYS,
  filterSpotsByDay,
  type Cluster,
  type Spot,
} from '@travel-planner/shared';
import type { TripPlanner } from '../hooks/useTripPlanner';
import { categoryColor, dayColorForNumber, withAlpha } from '../lib/clusterColors';
import { categoryLabel } from '../lib/categories';
import { filterMasterSpots } from '../lib/spotList';
import { SpotOptionsMenu, anchorSpotMenu, type SpotMenuAnchor } from './ClusterCard';
import { SpotDayTrigger } from './DayBadge';
import { formatDayChipLabel } from './DayFilterBar';
import { OpeningHoursBadge } from './OpeningHoursBadge';
import { SpotDayQuickPicker } from './SpotDayQuickPicker';

export interface AllSpotsListProps {
  planner: TripPlanner;
  variant?: 'desktop' | 'mobile';
  onEditSpot: (spot: Spot) => void;
  onFocusSpot: (spotId: string) => void;
  onStartNavigation?: (spot: Spot, clusterKey: string) => void;
}

/**
 * Flat master list of every visible spot (respecting global filters),
 * with a compact search box and per-spot cluster badges.
 */
export function AllSpotsList({
  planner,
  variant = 'desktop',
  onEditSpot,
  onFocusSpot,
  onStartNavigation,
}: AllSpotsListProps): React.JSX.Element {
  const { t } = useTranslation();
  const [searchQuery, setSearchQuery] = useState('');
  const [menuAnchor, setMenuAnchor] = useState<SpotMenuAnchor | null>(null);
  const [menuSpot, setMenuSpot] = useState<Spot | null>(null);
  const [quickPicker, setQuickPicker] = useState<{
    spot: Spot;
    anchor: SpotMenuAnchor;
  } | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedSpotIds, setSelectedSpotIds] = useState<Set<string>>(() => new Set());
  const [bulkAssignAnchor, setBulkAssignAnchor] = useState<SpotMenuAnchor | null>(null);
  const [bulkSaving, setBulkSaving] = useState(false);

  const dayFilteredSpots = useMemo(
    () =>
      planner.dayFilter === 'all'
        ? planner.visibleSpots
        : filterSpotsByDay(planner.visibleSpots, planner.effectiveSpotDays, planner.dayFilter),
    [planner.visibleSpots, planner.effectiveSpotDays, planner.dayFilter],
  );

  const baseSpots = useMemo(
    () => [...dayFilteredSpots].sort((a, b) => a.sortOrder - b.sortOrder),
    [dayFilteredSpots],
  );

  const clusterBySpotId = useMemo(() => {
    const map = new Map<string, Cluster>();
    for (const cluster of planner.clusters) {
      for (const spotId of cluster.spotIds) {
        map.set(spotId, cluster);
      }
    }
    return map;
  }, [planner.clusters]);

  const visitedCount = useMemo(
    () => baseSpots.filter((spot) => spot.visited === true).length,
    [baseSpots],
  );

  const filteredSpots = useMemo(
    () => filterMasterSpots(baseSpots, { query: searchQuery, status: 'all' }),
    [baseSpots, searchQuery],
  );

  useEffect(() => {
    setSearchQuery('');
    setMenuAnchor(null);
    setMenuSpot(null);
    setQuickPicker(null);
    setSelectMode(false);
    setSelectedSpotIds(new Set());
    setBulkAssignAnchor(null);
    setBulkSaving(false);
  }, [planner.activeTripId]);

  useEffect(() => {
    if (!selectMode) {
      return;
    }
    setSelectedSpotIds((current) => {
      const validIds = new Set(filteredSpots.map((spot) => spot.id));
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
  }, [filteredSpots, selectMode]);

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

  const resetFilter = (): void => {
    setSearchQuery('');
  };

  const toggleSelectMode = (): void => {
    if (selectMode) {
      setSelectMode(false);
      setSelectedSpotIds(new Set());
      setBulkAssignAnchor(null);
      return;
    }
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
      const everySelected =
        filteredSpots.length > 0 && filteredSpots.every((spot) => current.has(spot.id));
      if (everySelected) {
        return new Set();
      }
      return new Set(filteredSpots.map((spot) => spot.id));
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

  const openMenu = (event: React.MouseEvent<HTMLButtonElement>, spot: Spot): void => {
    setMenuAnchor(anchorSpotMenu(event.currentTarget.getBoundingClientRect()));
    setMenuSpot(spot);
  };

  const compact = variant === 'mobile';
  const actionButtonClass = compact
    ? 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-100 hover:text-slate-700'
    : 'inline-flex shrink-0 items-center justify-center rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700';
  const checkboxClass = compact
    ? 'h-4 w-4 shrink-0 cursor-pointer rounded border-slate-300 accent-brand-600'
    : 'h-3.5 w-3.5 shrink-0 cursor-pointer rounded border-slate-300 accent-brand-600';
  const selectedCount = filteredSpots.reduce(
    (count, spot) => count + (selectedSpotIds.has(spot.id) ? 1 : 0),
    0,
  );
  const allSelected = filteredSpots.length > 0 && selectedCount === filteredSpots.length;
  const startDate = planner.activeTrip?.startDate ?? null;
  const bulkDays = planner.tripDays.days.length > 0 ? planner.tripDays.days : [1];
  const canAddDay = Math.max(0, ...planner.tripDays.days) < MAX_TRIP_DAYS;

  if (baseSpots.length === 0) {
    return <></>;
  }

  return (
    <div className="space-y-2">
      <div className="space-y-1.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.currentTarget.value)}
            placeholder={t('spotsList.searchPlaceholder')}
            className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-1.5 pl-8 pr-8 text-xs font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-brand-600 focus:bg-white focus:ring-2 focus:ring-brand-500/20 focus:outline-none"
          />
          {searchQuery.length > 0 ? (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label={t('common.close')}
              className="absolute right-1.5 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
        <div className="flex items-center justify-between gap-2 px-0.5">
          <p className="text-[11px] font-medium tabular-nums text-slate-500">
            {t('spotsList.progress', { done: visitedCount, total: baseSpots.length })}
          </p>
          <button
            type="button"
            onClick={toggleSelectMode}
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
        </div>
      </div>

      {selectMode && filteredSpots.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-brand-200/80 bg-brand-50/80 px-2.5 py-1.5">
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

      {filteredSpots.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-6 text-center">
          <p className="text-[12.5px] font-semibold text-slate-700">
            {t('spotsList.emptyFiltered')}
          </p>
          <button
            type="button"
            onClick={resetFilter}
            className="mt-1 rounded-lg bg-ink-900 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-ink-800"
          >
            {t('spotsList.resetFilter')}
          </button>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white divide-y divide-slate-100">
          {filteredSpots.map((spot) => {
            const geoInfo = planner.geoClusterOfSpot(spot.id);
            const spotDay = planner.effectiveSpotDays.get(spot.id) ?? null;
            const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${spot.lat},${spot.lng}`;
            const isSelected = selectMode && selectedSpotIds.has(spot.id);
            return (
              <div
                key={spot.id}
                className={`flex items-center gap-1.5 ${
                  isSelected ? 'bg-brand-50/70' : ''
                } ${compact ? 'px-2 py-1.5' : 'px-2.5 py-1.5'}`}
              >
                {selectMode ? (
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => toggleSelectSpot(spot.id)}
                    aria-label={t('itinerary.toggleSelectSpotAria', { name: spot.name })}
                    className={checkboxClass}
                  />
                ) : (
                  <input
                    type="checkbox"
                    checked={Boolean(spot.visited)}
                    onChange={() => void planner.toggleVisited(spot)}
                    aria-label={t('cluster.toggleVisitedAria', { name: spot.name })}
                    className={checkboxClass}
                  />
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (selectMode) {
                      toggleSelectSpot(spot.id);
                      return;
                    }
                    onFocusSpot(spot.id);
                  }}
                  title={t('cluster.focusSpotTitle')}
                  className="min-w-0 flex-1 text-left"
                >
                  <span className="block truncate text-[13px] font-medium">
                    <span className={spot.visited ? 'text-slate-400' : 'text-slate-800'}>
                      {spot.name}
                    </span>
                  </span>
                  <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[10.5px] text-slate-500">
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{ background: categoryColor(spot.category) }}
                      aria-hidden="true"
                    />
                    <span className="shrink-0">{categoryLabel(spot.category)}</span>
                    {geoInfo ? (
                      <span
                        className="inline-flex min-w-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                        style={{
                          background: withAlpha(geoInfo.color, 0.12),
                          color: geoInfo.color,
                        }}
                      >
                        <span className="shrink-0">{geoInfo.badge}</span>
                        <span className="truncate">{geoInfo.name}</span>
                      </span>
                    ) : null}
                  </span>
                  {spot.openingHours ? (
                    <OpeningHoursBadge
                      openingHours={spot.openingHours}
                      size="xs"
                      className="mt-0.5"
                    />
                  ) : null}
                </button>
                <SpotDayTrigger
                  dayNumber={spotDay}
                  variant={variant}
                  onClick={(event) => {
                    event.stopPropagation();
                    setQuickPicker({
                      spot,
                      anchor: anchorSpotMenu(event.currentTarget.getBoundingClientRect()),
                    });
                  }}
                />
                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={t('cluster.openGoogleMaps')}
                  title={t('cluster.openGoogleMaps')}
                  className={actionButtonClass}
                >
                  <ExternalLink className={compact ? 'h-4 w-4' : 'h-3.5 w-3.5'} />
                </a>
                <button
                  type="button"
                  onClick={(event) => openMenu(event, spot)}
                  aria-label={t('cluster.spotOptionsAria', { name: spot.name })}
                  className={actionButtonClass}
                >
                  <MoreVertical className={compact ? 'h-4 w-4' : 'h-3.5 w-3.5'} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {menuAnchor && menuSpot ? (
        (() => {
          const menuClusterKey = clusterBySpotId.get(menuSpot.id)?.key ?? '';
          return (
            <SpotOptionsMenu
              planner={planner}
              spot={menuSpot}
              currentClusterKey={menuClusterKey}
              anchor={menuAnchor}
              onEditSpot={onEditSpot}
              onStartNavigation={menuClusterKey ? onStartNavigation : undefined}
              onMoveSpotToDay={(spot, anchor) => setQuickPicker({ spot, anchor })}
              onClose={() => {
                setMenuAnchor(null);
                setMenuSpot(null);
              }}
            />
          );
        })()
      ) : null}

      <SpotDayQuickPicker
        open={quickPicker !== null}
        spotName={quickPicker?.spot.name ?? ''}
        currentDay={
          quickPicker ? (planner.effectiveSpotDays.get(quickPicker.spot.id) ?? null) : null
        }
        days={planner.tripDays.days}
        startDate={planner.activeTrip?.startDate ?? null}
        anchor={quickPicker?.anchor ?? null}
        variant={variant}
        onSelectDay={(dayNumber) => {
          if (!quickPicker) {
            return;
          }
          void planner.setSpotDay(quickPicker.spot.id, dayNumber);
        }}
        onAddDay={planner.addDay}
        onClose={() => setQuickPicker(null)}
      />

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
                    {bulkDays.map((day) => (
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
                    {canAddDay ? (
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
                    ) : null}
                    <button
                      type="button"
                      disabled={bulkSaving}
                      onClick={() => void handleBulkAssign(null)}
                      className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-100 disabled:opacity-40"
                    >
                      {t('itinerary.unscheduled')}
                    </button>
                  </div>
                </div>
              </>,
              document.body,
            );
          })()
        : null}
    </div>
  );
}

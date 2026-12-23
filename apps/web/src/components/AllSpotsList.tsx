import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ExternalLink, MoreVertical, Search, X } from 'lucide-react';
import { filterSpotsByDay, type Cluster, type Spot } from '@travel-planner/shared';
import type { TripPlanner } from '../hooks/useTripPlanner';
import { categoryColor, withAlpha } from '../lib/clusterColors';
import { categoryLabel } from '../lib/categories';
import { filterMasterSpots } from '../lib/spotList';
import { SpotOptionsMenu, anchorSpotMenu, type SpotMenuAnchor } from './ClusterCard';
import { SpotDayTrigger } from './DayBadge';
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
  }, [planner.activeTripId]);

  const resetFilter = (): void => {
    setSearchQuery('');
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
        <p className="px-0.5 text-[11px] font-medium tabular-nums text-slate-500">
          {t('spotsList.progress', { done: visitedCount, total: baseSpots.length })}
        </p>
      </div>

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
            return (
              <div
                key={spot.id}
                className={`flex items-center gap-1.5 ${compact ? 'px-2 py-1.5' : 'px-2.5 py-1.5'}`}
              >
                <input
                  type="checkbox"
                  checked={Boolean(spot.visited)}
                  onChange={() => void planner.toggleVisited(spot)}
                  aria-label={t('cluster.toggleVisitedAria', { name: spot.name })}
                  className={checkboxClass}
                />
                <button
                  type="button"
                  onClick={() => onFocusSpot(spot.id)}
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
    </div>
  );
}

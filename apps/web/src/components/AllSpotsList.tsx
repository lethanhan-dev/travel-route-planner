import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ExternalLink, MoreVertical, Search, X } from 'lucide-react';
import type { Cluster, Spot } from '@travel-planner/shared';
import type { TripPlanner } from '../hooks/useTripPlanner';
import { categoryColor, styleForClusterKey, withAlpha } from '../lib/clusterColors';
import { categoryLabel } from '../lib/categories';
import { filterMasterSpots, type SpotVisitedFilter } from '../lib/spotList';
import { SpotOptionsMenu, anchorSpotMenu, type SpotMenuAnchor } from './ClusterCard';
import { OpeningHoursBadge } from './OpeningHoursBadge';

export interface AllSpotsListProps {
  planner: TripPlanner;
  variant?: 'desktop' | 'mobile';
  onEditSpot: (spot: Spot) => void;
  onFocusSpot: (spotId: string) => void;
}

const STATUS_OPTIONS: readonly {
  value: SpotVisitedFilter;
  labelKey: 'spotsList.statusAll' | 'spotsList.statusPending' | 'spotsList.statusVisited';
}[] = [
  { value: 'all', labelKey: 'spotsList.statusAll' },
  { value: 'pending', labelKey: 'spotsList.statusPending' },
  { value: 'visited', labelKey: 'spotsList.statusVisited' },
];

/**
 * Flat master list of every visible spot (respecting the top category filter),
 * with a compact search box, visited-status pills, and per-spot cluster badges.
 */
export function AllSpotsList({
  planner,
  variant = 'desktop',
  onEditSpot,
  onFocusSpot,
}: AllSpotsListProps): React.JSX.Element {
  const { t } = useTranslation();
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<SpotVisitedFilter>('all');
  const [menuAnchor, setMenuAnchor] = useState<SpotMenuAnchor | null>(null);
  const [menuSpot, setMenuSpot] = useState<Spot | null>(null);

  const baseSpots = useMemo(
    () => [...planner.visibleSpots].sort((a, b) => a.sortOrder - b.sortOrder),
    [planner.visibleSpots],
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
  const pendingCount = baseSpots.length - visitedCount;

  const filteredSpots = useMemo(
    () => filterMasterSpots(baseSpots, { query: searchQuery, status: statusFilter }),
    [baseSpots, searchQuery, statusFilter],
  );

  useEffect(() => {
    setSearchQuery('');
    setStatusFilter('all');
    setMenuAnchor(null);
    setMenuSpot(null);
  }, [planner.activeTripId]);

  const resetFilter = (): void => {
    setSearchQuery('');
    setStatusFilter('all');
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

        <div className="flex items-center gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto pb-0.5 thin-scrollbar">
            {STATUS_OPTIONS.map((option) => {
              const active = option.value === statusFilter;
              const count =
                option.value === 'pending'
                  ? pendingCount
                  : option.value === 'visited'
                    ? visitedCount
                    : null;
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setStatusFilter(option.value)}
                  aria-pressed={active}
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold transition ${
                    active
                      ? 'bg-ink-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
                  }`}
                >
                  {t(option.labelKey)}
                  {count !== null ? (
                    <span
                      className={`ml-1 tabular-nums ${active ? 'text-white/60' : 'text-slate-400'}`}
                    >
                      {count}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
          <p className="shrink-0 text-[11px] font-medium tabular-nums text-slate-500">
            {t('spotsList.progress', { done: visitedCount, total: baseSpots.length })}
          </p>
        </div>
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
            const ownerCluster = clusterBySpotId.get(spot.id);
            const style = ownerCluster
              ? styleForClusterKey(ownerCluster.key, planner.allClusters)
              : null;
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
                    {style && ownerCluster ? (
                      <span
                        className="inline-flex min-w-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                        style={{ background: withAlpha(style.color, 0.12), color: style.color }}
                      >
                        <span className="shrink-0">{style.badge}</span>
                        <span className="truncate">{ownerCluster.name}</span>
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
        <SpotOptionsMenu
          planner={planner}
          spot={menuSpot}
          currentClusterKey={clusterBySpotId.get(menuSpot.id)?.key ?? ''}
          anchor={menuAnchor}
          onEditSpot={onEditSpot}
          onClose={() => {
            setMenuAnchor(null);
            setMenuSpot(null);
          }}
        />
      ) : null}
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowRightLeft,
  Check,
  ChevronDown,
  ExternalLink,
  MoreVertical,
  Pencil,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import type { Cluster, MessageRef, Spot } from '@travel-planner/shared';
import type { TripPlanner } from '../hooks/useTripPlanner';
import { translateMessage } from '../i18n';
import { styleForClusterKey } from '../lib/clusterColors';
import { categoryLabel } from '../lib/categories';
import { formatDistanceFromBase, formatDuration, formatKm, visitedCounter } from '../lib/format';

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
}

export interface SpotMenuAnchor {
  left: number;
  top: number;
}

/** Computes a fixed viewport anchor for the spot `⋮` menu, keeping it inside the screen. */
export function anchorSpotMenu(rect: DOMRect): SpotMenuAnchor {
  const maxTop = typeof window !== 'undefined' ? window.innerHeight - 220 : rect.bottom + 4;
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
}: ClusterCardProps): React.JSX.Element {
  const { t } = useTranslation();
  const [open, setOpen] = useState(defaultOpen);
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState(cluster.name);
  const [menu, setMenu] = useState<SpotMenuAnchor | null>(null);
  const [moveTarget, setMoveTarget] = useState<Spot | null>(null);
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
    () => styleForClusterKey(cluster.key, planner.clusters),
    [cluster.key, planner.clusters],
  );
  const spots = useMemo(() => planner.orderedSpots(cluster), [planner, cluster]);
  const route = planner.routeOfCluster(cluster.key);
  const counter = visitedCounter(spots);
  const maps = useMemo(() => planner.googleMapsFor(cluster), [planner, cluster]);
  const distance = formatKm(route?.totalDistanceKm ?? null);
  const duration = formatDuration(route?.totalDurationMin ?? null);
  const compact = variant === 'mobile';
  const dimmed = highlightedClusterKey !== null && highlightedClusterKey !== cluster.key;

  const commitRename = (): void => {
    const trimmed = draftName.trim();
    setRenaming(false);
    if (trimmed.length === 0 || trimmed === cluster.name) {
      setDraftName(cluster.name);
      return;
    }
    void planner.renameCluster(cluster.key, trimmed);
  };

  const openMenu = (event: React.MouseEvent<HTMLButtonElement>, spot: Spot): void => {
    setMenu(anchorSpotMenu(event.currentTarget.getBoundingClientRect()));
    setMoveTarget(spot);
  };

  return (
    <section
      className={`overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition-opacity ${
        dimmed ? 'opacity-45' : ''
      }`}
      style={{ borderLeftColor: style.color, borderLeftWidth: 3 }}
    >
      <header className="flex items-center gap-2 px-2.5 py-2">
        <button
          type="button"
          onClick={() => {
            setOpen((current) => !current);
            if (!open) {
              onFocusCluster?.(cluster.key);
            }
          }}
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
          {renaming ? null : (
            <ChevronDown
              className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition ${open ? 'rotate-180' : ''}`}
            />
          )}
        </button>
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
      </header>

      {open ? (
        <div className="border-t border-slate-100">
          <ul className="divide-y divide-slate-50">
            {spots.map((spot, index) => {
              const isRecentSpot = spot.id === recentSpotId;
              return (
              <li
                key={spot.id}
                ref={isRecentSpot ? recentRowRef : undefined}
                className={`flex items-start gap-1.5 px-2.5 py-1.5 transition-colors ${
                  isRecentSpot ? 'rounded-lg bg-brand-50/90 ring-1 ring-inset ring-brand-200' : ''
                }`}
              >
                <span className="mt-0.5 inline-flex w-4 shrink-0 justify-center text-[10px] font-semibold tabular-nums text-slate-300">
                  {index + 1}
                </span>
                <label className="mt-0.5 flex shrink-0 cursor-pointer items-center">
                  <input
                    type="checkbox"
                    checked={spot.visited === true}
                    onChange={() => void planner.toggleVisited(spot)}
                    aria-label={t('cluster.toggleVisitedAria', { name: spot.name })}
                    className="h-3.5 w-3.5 cursor-pointer rounded border-slate-300 accent-brand-600"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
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
                </button>
                <button
                  type="button"
                  onClick={(event) => openMenu(event, spot)}
                  aria-label={t('cluster.spotOptionsAria', { name: spot.name })}
                  className="shrink-0 rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                >
                  <MoreVertical className="h-3.5 w-3.5" />
                </button>
              </li>
              );
            })}
          </ul>

          <div className={`flex items-center gap-2 border-t border-slate-100 bg-slate-50/60 ${compact ? 'px-2.5 py-2' : 'px-2.5 py-2'}`}>
            <span className="min-w-0 flex-1 truncate text-[10.5px] font-medium text-slate-500">
              {counter.label}
            </span>
            <button
              type="button"
              onClick={() => onOpenMaps(maps.url, maps.warnings)}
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
          onClose={() => {
            setMenu(null);
            setMoveTarget(null);
          }}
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
  onClose: () => void;
}

/** Floating `⋮` menu for editing, deleting, or moving a spot across clusters. */
export function SpotOptionsMenu({
  planner,
  spot,
  currentClusterKey,
  anchor,
  onEditSpot,
  onClose,
}: SpotOptionsMenuProps): React.JSX.Element {
  const { t } = useTranslation();
  return (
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
              const candidateStyle = styleForClusterKey(candidate.key, planner.clusters);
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
}

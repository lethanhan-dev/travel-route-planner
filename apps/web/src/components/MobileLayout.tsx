import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Building2,
  ChevronDown,
  ChevronUp,
  Download,
  List,
  LogOut,
  Map as MapIcon,
  Pencil,
  Plus,
  Settings2,
  Sparkles,
  Upload,
} from 'lucide-react';
import { ClusteringAlgorithm, ExportFormat } from '@travel-planner/shared';
import type { Cluster, MessageRef } from '@travel-planner/shared';
import type { TripPlanner } from '../hooks/useTripPlanner';
import { useAuth } from '../contexts/AuthContext';
import { CATEGORY_FILTERS, countByCategory } from '../lib/categories';
import { formatDuration, formatKm, initialsOf, visitedCounter } from '../lib/format';
import { styleForClusterKey } from '../lib/clusterColors';
import { AccountModal } from './AccountModal';
import { ClusterCard } from './ClusterCard';
import { Omnibox } from './Omnibox';
import { EmptyState, LanguageSwitcher, Segmented, Slider, Spinner } from './common';
import type { PlannerHandlers } from './planHandlers';

type MobileTab = 'map' | 'list';

export interface MobileLayoutProps {
  planner: TripPlanner;
  handlers: PlannerHandlers;
  activeTab: MobileTab;
  onTabChange: (tab: MobileTab) => void;
  selectedClusterKey: string | null;
  onSelectCluster: (clusterKey: string | null) => void;
  map: React.ReactNode;
}

export function MobileLayout({
  planner,
  handlers,
  activeTab,
  onTabChange,
  selectedClusterKey,
  onSelectCluster,
  map,
}: MobileLayoutProps): React.JSX.Element {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const { activeTrip, trips, clusters, spots, settings, categoryFilter } = planner;
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(true);

  const counts = countByCategory(spots);

  const resolvedCluster = useMemo(() => {
    if (selectedClusterKey) {
      const found = clusters.find((candidate) => candidate.key === selectedClusterKey);
      if (found) {
        return found;
      }
    }
    return clusters[0] ?? null;
  }, [clusters, selectedClusterKey]);

  useEffect(() => {
    if (resolvedCluster && resolvedCluster.key !== selectedClusterKey) {
      onSelectCluster(resolvedCluster.key);
    }
  }, [resolvedCluster, selectedClusterKey, onSelectCluster]);

  return (
    <div className="flex h-full flex-col bg-slate-50">
      {/* ------------------------------------------------------------ top bar */}
      <header className="relative z-[1000] flex items-center gap-2 border-b border-slate-200 bg-white px-3 py-2">
        <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-brand-600 text-white">
          <MapIcon className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[12.5px] font-bold leading-tight text-slate-900">
            {activeTrip?.title ?? t('common.appName')}
          </p>
          <p className="truncate text-[10px] leading-tight text-slate-400">
            {t('format.spotsAndClusters', { spots: spots.length, clusters: clusters.length })}
          </p>
        </div>
        <LanguageSwitcher />
        <button
          type="button"
          onClick={() => setMenuOpen((current) => !current)}
          aria-label={t('mobile.tripMenuAria')}
          aria-expanded={menuOpen}
          className="inline-flex items-center gap-1 rounded-full bg-slate-100 py-0.5 pl-0.5 pr-1.5"
        >
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-ink-900 text-[10px] font-bold text-white">
            {initialsOf(user?.displayName ?? user?.email ?? '?')}
          </span>
          <ChevronDown className="h-3 w-3 text-slate-400" />
        </button>
        {menuOpen ? (
          <>
            <button
              type="button"
              aria-label={t('common.closeMenu')}
              onClick={() => setMenuOpen(false)}
              className="fixed inset-0 z-[1040] cursor-default"
            />
            <div className="absolute inset-x-3 top-full z-[1050] mt-1 max-h-[70vh] overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-xl thin-scrollbar">
              {trips.length > 0 ? (
                <>
                  <p className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    {t('mobile.tripsHeading')}
                  </p>
                  {trips.map((trip) => (
                    <button
                      key={trip.id}
                      type="button"
                      onClick={() => {
                        planner.selectTrip(trip.id);
                        setMenuOpen(false);
                      }}
                      className={`flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs transition hover:bg-slate-50 ${
                        trip.id === activeTrip?.id ? 'font-semibold text-brand-700' : 'text-slate-600'
                      }`}
                    >
                      <span className="min-w-0 flex-1 truncate">{trip.title}</span>
                      <span className="shrink-0 text-[10px] text-slate-400">
                        {t('format.spotCount', { count: trip.spots.length })}
                      </span>
                    </button>
                  ))}
                  <div className="my-1 border-t border-slate-100" />
                </>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  void planner.seedDalat();
                  setMenuOpen(false);
                }}
                className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs font-medium text-brand-700 transition hover:bg-brand-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {t('sidebar.seedDalat')}
              </button>
              <button
                type="button"
                onClick={() => {
                  void planner.importTrip();
                  setMenuOpen(false);
                }}
                className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs font-medium text-slate-600 transition hover:bg-slate-50"
              >
                <Upload className="h-3.5 w-3.5" />
                {t('sidebar.importJson')}
              </button>
              <button
                type="button"
                onClick={() => {
                  void planner.exportTrip(ExportFormat.JSON);
                  setMenuOpen(false);
                }}
                disabled={!planner.activeTripId}
                className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                {t('sidebar.exportJson')}
              </button>
              <button
                type="button"
                onClick={() => {
                  void planner.exportTrip(ExportFormat.CSV);
                  setMenuOpen(false);
                }}
                disabled={!planner.activeTripId}
                className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                {t('sidebar.exportCsv')}
              </button>
              <div className="my-1 border-t border-slate-100" />
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setAccountOpen(true);
                }}
                className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs font-medium text-slate-600 transition hover:bg-slate-50"
              >
                <Settings2 className="h-3.5 w-3.5" />
                {t('sidebar.accountAndPassword')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void logout();
                }}
                className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs font-medium text-slate-600 transition hover:bg-slate-50"
              >
                <LogOut className="h-3.5 w-3.5" />
                {t('sidebar.logout')}
              </button>
            </div>
          </>
        ) : null}
      </header>

      <AccountModal open={accountOpen} onClose={() => setAccountOpen(false)} />

      {/* ------------------------------------------------------------ tabs */}
      <div className="border-b border-slate-200 bg-white px-3 py-1.5">
        <Segmented
          ariaLabel={t('mobile.viewModeAria')}
          size="sm"
          value={activeTab}
          onChange={onTabChange}
          options={[
            { value: 'map', label: t('mobile.mapTab'), icon: <MapIcon className="h-3.5 w-3.5" /> },
            { value: 'list', label: t('mobile.listTab'), icon: <List className="h-3.5 w-3.5" /> },
          ]}
        />
      </div>

      {activeTab === 'map' ? (
        <div className="relative min-h-0 flex-1">
          {map}

          <button
            type="button"
            onClick={handlers.onCreateSpot}
            aria-label={t('mobile.addSpotAria')}
            className="absolute bottom-4 right-4 z-[1000] inline-flex h-12 w-12 items-center justify-center rounded-full bg-brand-600 text-white shadow-xl ring-4 ring-white/60 transition hover:bg-brand-700 active:scale-95"
          >
            <Plus className="h-5 w-5" />
          </button>

          {resolvedCluster ? (
            <ClusterSheet
              planner={planner}
              cluster={resolvedCluster}
              open={sheetOpen}
              onToggle={() => setSheetOpen((current) => !current)}
              onSelectCluster={onSelectCluster}
              onOpenMaps={handlers.onOpenMaps}
              onEditSpot={handlers.onEditSpot}
            />
          ) : (
            <div className="pointer-events-none absolute inset-x-3 bottom-4 z-[1000]">
              <div className="pointer-events-auto rounded-2xl bg-white/95 px-3 py-2.5 text-center shadow-xl ring-1 ring-slate-900/10">
                <p className="text-[11px] font-medium text-slate-500">
                  {t('mobile.emptyMapHint')}
                </p>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2.5 thin-scrollbar">
          {/* base */}
          <div className="mb-2 flex items-center gap-2 rounded-xl border border-violet-100 bg-violet-50/70 px-2.5 py-2">
            <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-violet-600 text-white">
              <Building2 className="h-3.5 w-3.5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[9.5px] font-semibold uppercase tracking-wider text-violet-500">{t('common.base')}</p>
              <p className="truncate text-[12px] font-semibold leading-tight text-slate-800">
                {activeTrip?.baseName ?? (planner.hasBase ? t('common.hotel') : t('common.noBaseSet'))}
              </p>
            </div>
            <button
              type="button"
              onClick={handlers.onEditBase}
              disabled={!planner.activeTripId}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white px-2 py-1 text-[11px] font-semibold text-violet-700 shadow-sm disabled:opacity-50"
            >
              <Pencil className="h-3 w-3" />
              {t('common.change')}
            </button>
          </div>

          <div className="mb-2 space-y-2 rounded-xl border border-slate-200 bg-white px-2.5 py-2">
            <Slider
              label={t('settings.clusterRadius')}
              min={0.5}
              max={10}
              step={0.5}
              suffix=" km"
              value={settings.epsKm}
              onChange={(epsKm) => planner.setSettings({ epsKm })}
            />
            {settings.algorithm === ClusteringAlgorithm.CORRIDOR ? (
              <Slider
                label={t('settings.sectorAngle')}
                min={5}
                max={180}
                step={5}
                suffix="°"
                value={settings.sectorDeg}
                onChange={(sectorDeg) => planner.setSettings({ sectorDeg })}
              />
            ) : null}
            <div className="flex items-center gap-1.5">
              <div className="min-w-0 flex-1">
                <Segmented
                  ariaLabel={t('settings.algorithmAria')}
                  size="sm"
                  value={settings.algorithm}
                  onChange={(algorithm) => planner.setSettings({ algorithm })}
                  options={[
                    { value: ClusteringAlgorithm.DBSCAN, label: t('settings.dbscan') },
                    { value: ClusteringAlgorithm.CORRIDOR, label: t('settings.corridor') },
                  ]}
                />
              </div>
              <button
                type="button"
                onClick={() => planner.setRouteMode(planner.routeMode === 'osrm' ? 'straight' : 'osrm')}
                aria-pressed={planner.routeMode === 'osrm'}
                className={`shrink-0 rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                  planner.routeMode === 'osrm'
                    ? 'bg-brand-600 text-white'
                    : 'bg-slate-100 text-slate-500'
                }`}
              >
                {t('mobile.osrmToggle')}
              </button>
            </div>
          </div>

          <div className="mb-2">
            <Omnibox
              client={planner.client}
              base={planner.base}
              onPick={handlers.onCreateSpotFromPick}
              onCreate={handlers.onCreateSpot}
              onError={(message) => planner.notify(message, 'error')}
            />
          </div>

          <div className="mb-2.5 flex flex-wrap gap-1">
            {CATEGORY_FILTERS.map((filter) => {
              const active = filter.id === categoryFilter;
              const count = counts[filter.id] ?? 0;
              return (
                <button
                  key={filter.id}
                  type="button"
                  onClick={() => planner.setCategoryFilter(filter.id)}
                  aria-pressed={active}
                  className={`rounded-full px-2 py-0.5 text-[11px] font-semibold transition ${
                    active ? 'bg-ink-900 text-white' : 'bg-white text-slate-500 ring-1 ring-slate-200'
                  }`}
                >
                  {t(filter.labelKey)}
                  <span className={`ml-1 tabular-nums ${active ? 'text-white/60' : 'text-slate-400'}`}>
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          {planner.loading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-slate-400">
              <Spinner /> {t('sidebar.loadingTrips')}
            </div>
          ) : clusters.length === 0 ? (
            <EmptyState
              icon={<MapIcon className="h-8 w-8" />}
              title={t('sidebar.emptyTitle')}
              hint={t('mobile.emptyListHint')}
            />
          ) : (
            <div className="space-y-1.5 pb-4">
              {clusters.map((cluster, index) => (
                <ClusterCard
                  key={cluster.key}
                  planner={planner}
                  cluster={cluster}
                  variant="mobile"
                  defaultOpen={index === 0}
                  onEditSpot={handlers.onEditSpot}
                  onOpenMaps={handlers.onOpenMaps}
                  onFocusCluster={handlers.onFocusCluster}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------- bottom sheet */

interface ClusterSheetProps {
  planner: TripPlanner;
  cluster: Cluster;
  open: boolean;
  onToggle: () => void;
  onSelectCluster: (clusterKey: string) => void;
  onOpenMaps: (url: string, warnings: readonly MessageRef[]) => void;
  onEditSpot: (spot: import('@travel-planner/shared').Spot) => void;
}

function ClusterSheet({
  planner,
  cluster,
  open,
  onToggle,
  onSelectCluster,
  onOpenMaps,
  onEditSpot,
}: ClusterSheetProps): React.JSX.Element {
  const { t } = useTranslation();
  const style = styleForClusterKey(cluster.key, planner.clusters);
  const spots = planner.spotsOfCluster(cluster);
  const route = planner.routeOfCluster(cluster.key);
  const counter = visitedCounter(spots);
  const maps = planner.googleMapsFor(cluster);

  return (
    <div className="absolute inset-x-0 bottom-0 z-[1000]">
      <div className="mx-2 mb-2 overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-slate-900/10">
        <div className="flex items-center gap-1 overflow-x-auto px-2 pt-2 no-scrollbar">
          {planner.clusters.map((candidate) => {
            const candidateStyle = styleForClusterKey(candidate.key, planner.clusters);
            const active = candidate.key === cluster.key;
            return (
              <button
                key={candidate.key}
                type="button"
                onClick={() => onSelectCluster(candidate.key)}
                aria-pressed={active}
                className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold transition ${
                  active ? 'text-white shadow-sm' : 'bg-slate-100 text-slate-500'
                }`}
                style={active ? { background: candidateStyle.color } : undefined}
              >
                <span
                  className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-bold text-white"
                  style={{ background: active ? 'rgba(255,255,255,0.28)' : candidateStyle.color }}
                >
                  {candidateStyle.badge}
                </span>
                <span className="max-w-[92px] truncate">{candidate.name}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="flex w-full items-start gap-2 px-3 pb-2 pt-2 text-left"
        >
          <span
            className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white"
            style={{ background: style.color }}
          >
            {style.badge}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-bold leading-snug text-slate-900">
              {t('mobile.sheetTitle', {
                badge: style.badge,
                name: cluster.name,
                count: spots.length,
                distance: formatKm(route?.totalDistanceKm ?? null),
              })}
            </span>
            <span className="block truncate text-[11px] leading-snug text-slate-500">
              {formatDuration(route?.totalDurationMin ?? null)} ·{' '}
              {t('format.visitedShort', { done: counter.done, total: counter.total })}
            </span>
          </span>
          {open ? (
            <ChevronDown className="mt-1 h-4 w-4 shrink-0 text-slate-400" />
          ) : (
            <ChevronUp className="mt-1 h-4 w-4 shrink-0 text-slate-400" />
          )}
        </button>

        {open ? (
          <div className="max-h-[26vh] overflow-y-auto border-t border-slate-100 thin-scrollbar">
            <ul className="divide-y divide-slate-50">
              {spots.map((spot, index) => (
                <li key={spot.id} className="flex items-center gap-1.5 px-3 py-1.5">
                  <span className="inline-flex w-4 shrink-0 justify-center text-[10px] font-semibold tabular-nums text-slate-300">
                    {index + 1}
                  </span>
                  <input
                    type="checkbox"
                    checked={spot.visited === true}
                    onChange={() => void planner.toggleVisited(spot)}
                    aria-label={t('cluster.toggleVisitedAria', { name: spot.name })}
                    className="h-3.5 w-3.5 shrink-0 cursor-pointer rounded border-slate-300 accent-brand-600"
                  />
                  <button
                    type="button"
                    onClick={() => onEditSpot(spot)}
                    className={`min-w-0 flex-1 truncate text-left text-[12px] font-medium ${
                      spot.visited === true ? 'text-slate-400 line-through' : 'text-slate-700'
                    }`}
                  >
                    {spot.name}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="border-t border-slate-100 px-3 py-2">
          <button
            type="button"
            onClick={() => onOpenMaps(maps.url, maps.warnings)}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl py-2 text-[12px] font-semibold text-white shadow-sm transition hover:brightness-110"
            style={{ background: style.color }}
          >
            {t('cluster.openGoogleMaps')}
          </button>
        </div>
      </div>
    </div>
  );
}

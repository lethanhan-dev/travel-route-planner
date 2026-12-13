import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Building2,
  ChevronDown,
  Download,
  LogOut,
  Map as MapIcon,
  Pencil,
  Plus,
  Settings2,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { ExportFormat } from '@travel-planner/shared';
import type { TripPlanner } from '../hooks/useTripPlanner';
import { useAuth } from '../contexts/AuthContext';
import { CATEGORY_FILTERS, countByCategory } from '../lib/categories';
import { formatKm, initialsOf } from '../lib/format';
import { AccountModal } from './AccountModal';
import { ClusterCard } from './ClusterCard';
import { ClusterSettings } from './ClusterSettings';
import { Omnibox } from './Omnibox';
import { EmptyState, LanguageSwitcher, Spinner } from './common';
import type { PlannerHandlers } from './planHandlers';

export interface TripSidebarProps {
  planner: TripPlanner;
  handlers: PlannerHandlers;
}

export function TripSidebar({ planner, handlers }: TripSidebarProps): React.JSX.Element {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const { activeTrip, trips, settings, categoryFilter, clusters, spots } = planner;
  const [userMenu, setUserMenu] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [tripMenu, setTripMenu] = useState(false);
  const [creatingTrip, setCreatingTrip] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!userMenu && !tripMenu) {
      return;
    }
    const onDown = (event: MouseEvent): void => {
      if (!menuRef.current?.contains(event.target as Node)) {
        setUserMenu(false);
        setTripMenu(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [userMenu, tripMenu]);

  const counts = countByCategory(spots);
  const totalKm = clusters.reduce(
    (sum, cluster) => sum + (planner.routeOfCluster(cluster.key)?.totalDistanceKm ?? 0),
    0,
  );

  const submitTrip = (): void => {
    const trimmed = newTitle.trim();
    if (trimmed.length === 0) {
      setCreatingTrip(false);
      return;
    }
    void planner.createTrip(trimmed);
    setNewTitle('');
    setCreatingTrip(false);
    setTripMenu(false);
  };

  return (
    <aside className="flex h-full w-[380px] shrink-0 flex-col border-r border-slate-200 bg-white">
      {/* ------------------------------------------------------------ header */}
      <header className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
        <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-brand-600 text-white shadow-sm">
          <MapIcon className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-bold leading-tight text-slate-900">
            {t('common.appName')}
          </p>
          <p className="truncate text-[10.5px] leading-tight text-slate-400">
            {t('sidebar.subtitle')}
          </p>
        </div>
        <LanguageSwitcher />
        <div ref={menuRef} className="relative">
          <button
            type="button"
            onClick={() => setUserMenu((current) => !current)}
            aria-label={t('sidebar.userMenuAria')}
            aria-expanded={userMenu}
            className="inline-flex items-center gap-1 rounded-full bg-slate-100 py-0.5 pl-0.5 pr-1.5 transition hover:bg-slate-200"
          >
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-ink-900 text-[10px] font-bold text-white">
              {initialsOf(user?.displayName ?? user?.email ?? '?')}
            </span>
            <ChevronDown className="h-3 w-3 text-slate-400" />
          </button>
          {userMenu ? (
            <div className="absolute right-0 top-full z-[1000] mt-1.5 w-52 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
              <div className="border-b border-slate-100 px-3 py-2">
                <p className="truncate text-xs font-semibold text-slate-800">
                  {user?.displayName ?? t('sidebar.defaultUser')}
                </p>
                <p className="truncate text-[11px] text-slate-400">{user?.email ?? ''}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setUserMenu(false);
                  setAccountOpen(true);
                }}
                className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-xs font-medium text-slate-600 transition hover:bg-slate-50"
              >
                <Settings2 className="h-3.5 w-3.5" />
                {t('sidebar.accountAndPassword')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setUserMenu(false);
                  void logout();
                }}
                className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-xs font-medium text-slate-600 transition hover:bg-slate-50"
              >
                <LogOut className="h-3.5 w-3.5" />
                {t('sidebar.logout')}
              </button>
            </div>
          ) : null}
        </div>
      </header>

      {/* ---------------------------------------------------- trip + base */}
      <div className="space-y-2 border-b border-slate-100 px-4 py-3">
        <div className="flex items-center gap-1.5">
          <div className="relative min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setTripMenu((current) => !current)}
              aria-expanded={tripMenu}
              className="flex w-full items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-left transition hover:bg-slate-100"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-semibold text-slate-800">
                  {activeTrip?.title ?? t('sidebar.noTrips')}
                </span>
                <span className="block truncate text-[10px] text-slate-400">
                  {t('format.spotsAndClusters', { spots: spots.length, clusters: clusters.length })}
                </span>
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition ${tripMenu ? 'rotate-180' : ''}`}
              />
            </button>
            {tripMenu ? (
              <div className="absolute inset-x-0 top-full z-[1000] mt-1 max-h-72 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-xl thin-scrollbar">
                {trips.map((trip) => (
                  <button
                    key={trip.id}
                    type="button"
                    onClick={() => {
                      planner.selectTrip(trip.id);
                      setTripMenu(false);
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
                {creatingTrip ? (
                  <div className="flex items-center gap-1 px-2 py-1">
                    <input
                      autoFocus
                      value={newTitle}
                      maxLength={120}
                      placeholder={t('sidebar.newTripPlaceholder')}
                      onChange={(event) => setNewTitle(event.currentTarget.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          submitTrip();
                        }
                        if (event.key === 'Escape') {
                          setCreatingTrip(false);
                          setNewTitle('');
                        }
                      }}
                      className="min-w-0 flex-1 rounded-lg border border-brand-400 px-2 py-1 text-xs focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={submitTrip}
                      className="rounded-lg bg-brand-600 px-2 py-1 text-[11px] font-semibold text-white"
                    >
                      {t('common.create')}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setCreatingTrip(true)}
                    className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs font-medium text-slate-600 transition hover:bg-slate-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {t('sidebar.newTrip')}
                  </button>
                )}
                {activeTrip ? (
                  <button
                    type="button"
                    onClick={() => {
                      void planner.deleteTrip(activeTrip.id);
                      setTripMenu(false);
                    }}
                    className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs font-medium text-rose-600 transition hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {t('sidebar.deleteTrip')}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => void planner.seedDalat()}
            disabled={planner.saving}
            title={t('sidebar.seedDalatTitle')}
            className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-brand-50 px-2 py-1.5 text-[11px] font-semibold text-brand-700 transition hover:bg-brand-100 disabled:opacity-60"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {t('sidebar.seedDalat')}
          </button>
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-violet-100 bg-violet-50/60 px-2.5 py-2">
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-violet-600 text-white">
            <Building2 className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[9.5px] font-semibold uppercase tracking-wider text-violet-500">
              {t('common.base')}
            </p>
            <p className="truncate text-[12px] font-semibold leading-tight text-slate-800">
              {activeTrip?.baseName ?? (planner.hasBase ? t('common.hotel') : t('common.noBaseSet'))}
            </p>
          </div>
          <button
            type="button"
            onClick={handlers.onEditBase}
            disabled={!planner.activeTripId}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white px-2 py-1 text-[11px] font-semibold text-violet-700 shadow-sm transition hover:bg-violet-100 disabled:opacity-50"
          >
            <Pencil className="h-3 w-3" />
            {t('common.change')}
          </button>
        </div>

        <Omnibox
          client={planner.client}
          base={planner.base}
          hotkey
          onPick={handlers.onCreateSpotFromPick}
          onCreate={handlers.onCreateSpot}
          onError={(message) => planner.notify(message, 'error')}
        />

        <div className="flex flex-wrap gap-1">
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
                  active
                    ? 'bg-ink-900 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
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

        <ClusterSettings settings={settings} onChange={planner.setSettings} />
      </div>

      {/* --------------------------------------------------------- clusters */}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2.5 thin-scrollbar">
        <div className="mb-1.5 flex items-center justify-between px-0.5">
          <p className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
            {t('sidebar.clustersHeading')}
          </p>
          <p className="text-[10.5px] font-medium tabular-nums text-slate-400">
            {t('format.clusterCount', { count: clusters.length })} · {formatKm(totalKm)}
          </p>
        </div>
        {planner.loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-slate-400">
            <Spinner /> {t('sidebar.loadingTrips')}
          </div>
        ) : clusters.length === 0 ? (
          <EmptyState
            icon={<MapIcon className="h-8 w-8" />}
            title={t('sidebar.emptyTitle')}
            hint={t('sidebar.emptyHint')}
          />
        ) : (
          <div className="space-y-1.5">
            {clusters.map((cluster, index) => (
              <ClusterCard
                key={cluster.key}
                planner={planner}
                cluster={cluster}
                defaultOpen={index === 0}
                onEditSpot={handlers.onEditSpot}
                onOpenMaps={handlers.onOpenMaps}
                onFocusCluster={handlers.onFocusCluster}
              />
            ))}
          </div>
        )}
      </div>

      {/* ------------------------------------------------------- bottom bar */}
      <footer className="grid grid-cols-3 gap-1.5 border-t border-slate-100 bg-slate-50/70 px-3 py-2">
        <button
          type="button"
          onClick={() => void planner.importTrip()}
          className="inline-flex items-center justify-center gap-1 rounded-lg bg-white px-2 py-1.5 text-[11px] font-semibold text-slate-600 shadow-sm ring-1 ring-slate-200 transition hover:text-slate-900"
        >
          <Upload className="h-3 w-3" />
          {t('sidebar.importJson')}
        </button>
        <button
          type="button"
          onClick={() => void planner.exportTrip(ExportFormat.JSON)}
          disabled={!planner.activeTripId}
          className="inline-flex items-center justify-center gap-1 rounded-lg bg-white px-2 py-1.5 text-[11px] font-semibold text-slate-600 shadow-sm ring-1 ring-slate-200 transition hover:text-slate-900 disabled:opacity-50"
        >
          <Download className="h-3 w-3" />
          {t('sidebar.exportJson')}
        </button>
        <button
          type="button"
          onClick={() => void planner.exportTrip(ExportFormat.CSV)}
          disabled={!planner.activeTripId}
          className="inline-flex items-center justify-center gap-1 rounded-lg bg-white px-2 py-1.5 text-[11px] font-semibold text-slate-600 shadow-sm ring-1 ring-slate-200 transition hover:text-slate-900 disabled:opacity-50"
        >
          <Download className="h-3 w-3" />
          {t('sidebar.exportCsv')}
        </button>
      </footer>

      <AccountModal open={accountOpen} onClose={() => setAccountOpen(false)} />
    </aside>
  );
}

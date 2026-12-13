import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ChevronDown,
  ChevronUp,
  Crosshair,
  Download,
  List,
  LogOut,
  Map as MapIcon,
  MapPin,
  MoreVertical,
  Pencil,
  Plus,
  Settings2,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { ClusteringAlgorithm, ExportFormat, MessageCode, type GeoPoint } from '@travel-planner/shared';
import type { Cluster, MessageRef, Spot } from '@travel-planner/shared';
import type { TripPlanner } from '../hooks/useTripPlanner';
import { useAuth } from '../contexts/AuthContext';
import { translateMessage } from '../i18n';
import { CATEGORY_FILTERS, countByCategory } from '../lib/categories';
import { formatDuration, formatKm, initialsOf, visitedCounter } from '../lib/format';
import { GeolocationError, requestCurrentLocation } from '../lib/geolocation';
import { styleForClusterKey } from '../lib/clusterColors';
import { AccountModal } from './AccountModal';
import { ClusterCard, SpotOptionsMenu, anchorSpotMenu, type SpotMenuAnchor } from './ClusterCard';
import { ClusterSettings, sectorPresetOf } from './ClusterSettings';
import { Omnibox } from './Omnibox';
import { ConfirmModal, EmptyState, LanguageSwitcher, Segmented, Spinner } from './common';
import type { PlannerHandlers } from './planHandlers';

type MobileTab = 'map' | 'list';

export interface MobileLayoutProps {
  planner: TripPlanner;
  handlers: PlannerHandlers;
  activeTab: MobileTab;
  onTabChange: (tab: MobileTab) => void;
  selectedClusterKey: string | null;
  onSelectCluster: (clusterKey: string | null) => void;
  sheetOpen: boolean;
  onSheetOpenChange: (open: boolean) => void;
  /** Cluster currently expanded/focused — other cards are dimmed. */
  highlightedClusterKey?: string | null;
  map: React.ReactNode;
}

export function MobileLayout({
  planner,
  handlers,
  activeTab,
  onTabChange,
  selectedClusterKey,
  onSelectCluster,
  sheetOpen,
  onSheetOpenChange,
  highlightedClusterKey = null,
  map,
}: MobileLayoutProps): React.JSX.Element {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const { activeTrip, trips, clusters, spots, settings, categoryFilter } = planner;
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [locating, setLocating] = useState(false);
  const [baseOpen, setBaseOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const baseTouchedRef = useRef(false);

  const counts = countByCategory(spots);

  useEffect(() => {
    if (planner.hasBase && !baseTouchedRef.current) {
      setBaseOpen(false);
    }
  }, [planner.hasBase]);

  const corridor = settings.algorithm === ClusteringAlgorithm.CORRIDOR;
  const sectorPreset = sectorPresetOf(settings.sectorDeg);
  const sectorLabel =
    sectorPreset === 'narrow'
      ? t('settings.sectorNarrow')
      : sectorPreset === 'balanced'
        ? t('settings.sectorBalanced')
        : t('settings.sectorWide');
  const settingsSummary = corridor
    ? `${t('settings.corridor')} · ${settings.coreRadiusKm.toFixed(1)} km · ${sectorLabel}`
    : `${t('settings.dbscan')} · ${settings.epsKm.toFixed(1)} km`;
  const filteredEmpty = clusters.length === 0 && spots.length > 0 && categoryFilter !== 'all';

  const useCurrentLocation = async (): Promise<void> => {
    setLocating(true);
    try {
      const point: GeoPoint = await requestCurrentLocation();
      await planner.updateBase({ name: t('startingPoint.gpsName'), lat: point.lat, lng: point.lng });
    } catch (caught) {
      const message =
        caught instanceof GeolocationError
          ? translateMessage(caught.code)
          : translateMessage(MessageCode.GEO_LOCATION_UNAVAILABLE);
      planner.notify(message, 'error');
    } finally {
      setLocating(false);
    }
  };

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
                  setMenuOpen(false);
                  handlers.onOpenCreateTrip();
                }}
                className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs font-medium text-slate-600 transition hover:bg-slate-50"
              >
                <Plus className="h-3.5 w-3.5" />
                {t('sidebar.newTrip')}
              </button>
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
              {activeTrip ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      handlers.onEditTrip(activeTrip);
                    }}
                    className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs font-medium text-slate-600 transition hover:bg-slate-50"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    {t('sidebar.editTrip')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setDeleteOpen(true);
                    }}
                    className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs font-medium text-rose-600 transition hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {t('sidebar.deleteTrip')}
                  </button>
                </>
              ) : null}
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
            className={`absolute right-3 z-[1000] inline-flex h-12 w-12 items-center justify-center rounded-full bg-brand-600 text-white shadow-xl ring-4 ring-white/60 transition hover:bg-brand-700 active:scale-95 ${
              resolvedCluster ? 'bottom-[13.5rem]' : 'bottom-4'
            }`}
          >
            <Plus className="h-5 w-5" />
          </button>

          {resolvedCluster ? (
            <ClusterSheet
              planner={planner}
              cluster={resolvedCluster}
              open={sheetOpen}
              onToggle={() => onSheetOpenChange(!sheetOpen)}
              onSelectCluster={onSelectCluster}
              onOpenMaps={handlers.onOpenMaps}
              onEditSpot={handlers.onEditSpot}
              onFocusSpot={(spotId) => {
                onSheetOpenChange(false);
                handlers.onFocusSpot(spotId);
              }}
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
          <div className="mb-2 rounded-xl border border-brand-100 bg-brand-50/70 px-2.5 py-2">
            <button
              type="button"
              onClick={() => {
                baseTouchedRef.current = true;
                setBaseOpen((current) => !current);
              }}
              aria-expanded={baseOpen}
              className="flex w-full items-center gap-2 text-left"
            >
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand-600 text-white">
                <MapPin className="h-3.5 w-3.5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[9.5px] font-semibold uppercase tracking-wider text-brand-600">
                  {t('startingPoint.label')}
                </span>
                <span className="block truncate text-[12px] font-semibold leading-tight text-slate-800">
                  {activeTrip?.baseName ?? (planner.hasBase ? t('common.hotel') : t('startingPoint.empty'))}
                </span>
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 text-brand-600/70 transition ${
                  baseOpen ? 'rotate-180' : ''
                }`}
              />
            </button>
            {baseOpen ? (
              <div className="mt-2 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void useCurrentLocation()}
                  disabled={!planner.activeTripId || locating || planner.saving}
                  title={t('startingPoint.useGpsTitle')}
                  className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-white px-2 py-1 text-[11px] font-semibold text-brand-700 shadow-sm transition hover:bg-brand-100 disabled:opacity-50"
                >
                  {locating ? <Spinner className="h-3 w-3" /> : <Crosshair className="h-3 w-3" />}
                  {t('startingPoint.useGps')}
                </button>
                <button
                  type="button"
                  onClick={handlers.onEditBase}
                  disabled={!planner.activeTripId}
                  title={t('startingPoint.chooseTitle')}
                  className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-white px-2 py-1 text-[11px] font-semibold text-brand-700 shadow-sm transition hover:bg-brand-100 disabled:opacity-50"
                >
                  <MapPin className="h-3 w-3" />
                  {t('startingPoint.choose')}
                </button>
              </div>
            ) : null}
          </div>

          <div className="mb-2 rounded-xl border border-slate-200 bg-white px-2.5 py-2">
            <button
              type="button"
              onClick={() => setSettingsOpen((current) => !current)}
              aria-expanded={settingsOpen}
              className="flex w-full items-center gap-2 text-left"
            >
              <Settings2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span className="min-w-0 flex-1">
                <span className="block text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">
                  {t('settings.heading')}
                </span>
                <span className="block truncate text-[11.5px] font-semibold leading-tight text-slate-700">
                  {settingsSummary}
                </span>
              </span>
              {planner.hasManualClusters ? (
                <span
                  title={t('settings.manualPinsBanner')}
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
                />
              ) : null}
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition ${
                  settingsOpen ? 'rotate-180' : ''
                }`}
              />
            </button>
            {settingsOpen ? (
              <div className="mt-2 space-y-2">
                <ClusterSettings
                  settings={settings}
                  onChange={planner.setSettings}
                  hasManualClusters={planner.hasManualClusters}
                  onClearManualClusters={() => void planner.clearManualClusters()}
                  compact
                />
                <button
                  type="button"
                  onClick={() =>
                    planner.setRouteMode(planner.routeMode === 'osrm' ? 'straight' : 'osrm')
                  }
                  aria-pressed={planner.routeMode === 'osrm'}
                  className={`w-full rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                    planner.routeMode === 'osrm'
                      ? 'bg-brand-600 text-white'
                      : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {t('mobile.osrmToggle')}
                </button>
              </div>
            ) : null}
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
                    active
                      ? 'bg-ink-900 text-white'
                      : `bg-white text-slate-500 ring-1 ring-slate-200 ${count === 0 ? 'opacity-60' : ''}`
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
          ) : filteredEmpty ? (
            <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-400">
                <MapPin className="h-4 w-4" />
              </span>
              <p className="text-[12.5px] font-semibold text-slate-700">
                {t('sidebar.filteredEmptyTitle')}
              </p>
              <p className="text-[11px] leading-snug text-slate-400">
                {t('sidebar.filteredEmptyHint')}
              </p>
              <button
                type="button"
                onClick={() => planner.setCategoryFilter('all')}
                className="mt-1 rounded-lg bg-ink-900 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-ink-800"
              >
                {t('sidebar.showAll')}
              </button>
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
                  highlightedClusterKey={highlightedClusterKey}
                  onEditSpot={handlers.onEditSpot}
                  onOpenMaps={handlers.onOpenMaps}
                  onFocusCluster={handlers.onFocusCluster}
                  onFocusSpot={handlers.onFocusSpot}
                />
              ))}
            </div>
          )}
        </div>
      )}

      <ConfirmModal
        open={deleteOpen && activeTrip !== null}
        title={t('sidebar.deleteTripTitle')}
        message={t('sidebar.deleteTripMessage', {
          title: activeTrip?.title ?? '',
          spots: activeTrip?.spots.length ?? 0,
        })}
        confirmLabel={t('sidebar.deleteTripConfirm')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={() => {
          if (activeTrip) {
            void planner.deleteTrip(activeTrip.id);
          }
          setDeleteOpen(false);
        }}
        onClose={() => setDeleteOpen(false)}
      />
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
  onEditSpot: (spot: Spot) => void;
  onFocusSpot: (spotId: string) => void;
}

function ClusterSheet({
  planner,
  cluster,
  open,
  onToggle,
  onSelectCluster,
  onOpenMaps,
  onEditSpot,
  onFocusSpot,
}: ClusterSheetProps): React.JSX.Element {
  const { t } = useTranslation();
  const [menuAnchor, setMenuAnchor] = useState<SpotMenuAnchor | null>(null);
  const [menuSpot, setMenuSpot] = useState<Spot | null>(null);
  const style = styleForClusterKey(cluster.key, planner.clusters);
  const spots = planner.spotsOfCluster(cluster);
  const route = planner.routeOfCluster(cluster.key);
  const counter = visitedCounter(spots);
  const maps = planner.googleMapsFor(cluster);

  const openSpotMenu = (event: React.MouseEvent<HTMLButtonElement>, spot: Spot): void => {
    setMenuAnchor(anchorSpotMenu(event.currentTarget.getBoundingClientRect()));
    setMenuSpot(spot);
  };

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
                    onClick={() => onFocusSpot(spot.id)}
                    title={t('cluster.focusSpotTitle')}
                    className={`min-w-0 flex-1 truncate text-left text-[12px] font-medium ${
                      spot.visited === true ? 'text-slate-400 line-through' : 'text-slate-700'
                    }`}
                  >
                    {spot.name}
                  </button>
                  <button
                    type="button"
                    onClick={(event) => openSpotMenu(event, spot)}
                    aria-label={t('cluster.spotOptionsAria', { name: spot.name })}
                    className="shrink-0 rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                  >
                    <MoreVertical className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {menuAnchor && menuSpot ? (
          <SpotOptionsMenu
            planner={planner}
            spot={menuSpot}
            currentClusterKey={cluster.key}
            anchor={menuAnchor}
            onEditSpot={onEditSpot}
            onClose={() => {
              setMenuAnchor(null);
              setMenuSpot(null);
            }}
          />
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

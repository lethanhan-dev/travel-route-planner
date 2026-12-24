import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowUpDown,
  Calendar,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Crosshair,
  Globe,
  GripVertical,
  HelpCircle,
  Info,
  List,
  LogIn,
  LogOut,
  Map as MapIcon,
  MapPin,
  MoreVertical,
  Pencil,
  Plus,
  RotateCcw,
  Settings2,
  Share2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  ClusteringAlgorithm,
  MAX_TRIP_DAYS,
  MessageCode,
  parseDayClusterKey,
  type GeoPoint,
} from '@travel-planner/shared';
import type { Cluster, MessageRef, Spot } from '@travel-planner/shared';
import type { TripPlanner } from '../hooks/useTripPlanner';
import type { TripRunnerController } from '../hooks/useTripRunner';
import {
  computeRailY,
  reorderArray,
  useFlipReorder,
  usePointerReorder,
  useTouchLongPress,
  type ReorderItemMetric,
} from '../hooks/usePointerReorder';
import { useAuth } from '../contexts/AuthContext';
import { translateMessage } from '../i18n';
import { SpotFilterBar } from './SpotFilterBar';
import {
  formatClockTime,
  formatDuration,
  formatKm,
  initialsOf,
  visitedCounter,
} from '../lib/format';
import { GeolocationError, requestCurrentLocation } from '../lib/geolocation';
import { dayColorForNumber, styleForClusterKey, withAlpha } from '../lib/clusterColors';
import { navigateTo } from '../lib/routes';
import { AccountModal } from './AccountModal';
import { AllSpotsList } from './AllSpotsList';
import { ClusterCard, SpotOptionsMenu, anchorSpotMenu, type SpotMenuAnchor } from './ClusterCard';
import { ClusterScheduleDrawer } from './ClusterScheduleDrawer';
import { ClusterSettings, sectorPresetOf } from './ClusterSettings';
import { DayCalendarBadge, SpotDayTrigger } from './DayBadge';
import { DayFilterBar, formatDayChipLabel } from './DayFilterBar';
import { DaySpotPickerModal } from './DaySpotPickerModal';
import { DepartureDatePicker } from './DepartureDatePicker';
import { Omnibox } from './Omnibox';
import { SpotDayQuickPicker } from './SpotDayQuickPicker';
import { ConfirmModal, EmptyState, LanguageSwitcher, Segmented, Spinner } from './common';
import { TripRunnerBar } from './TripRunnerBar';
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
  /** Whether the on-map clustering settings drawer is open. */
  clusterDrawerOpen: boolean;
  onClusterDrawerOpenChange: (open: boolean) => void;
  /** Cluster currently expanded/focused — other cards are dimmed. */
  highlightedClusterKey?: string | null;
  /** Localized city for the location-aware sample-trip trigger (optional). */
  recommendedCity?: string | null;
  /** Hides the header, tab bar, and map overlays so the map fills the viewport. */
  mapFullscreen?: boolean;
  tripRunner?: TripRunnerController;
  map: React.ReactNode;
  /** Reopens the interactive onboarding tour. */
  onReplayTour?: () => void;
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
  clusterDrawerOpen,
  onClusterDrawerOpenChange,
  highlightedClusterKey = null,
  recommendedCity = null,
  mapFullscreen = false,
  tripRunner,
  map,
  onReplayTour,
}: MobileLayoutProps): React.JSX.Element {
  const { t } = useTranslation();
  const { user, logout, isGuest } = useAuth();
  const { activeTrip, trips, clusters, spots, settings } = planner;
  const [guestBannerDismissed, setGuestBannerDismissed] = useState(false);
  const [tripMenuOpen, setTripMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [locating, setLocating] = useState(false);
  const [baseOpen, setBaseOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [dayPickerDay, setDayPickerDay] = useState<number | null>(null);
  const baseTouchedRef = useRef(false);
  const tripMenuRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);

  const totalKm = clusters.reduce(
    (sum, cluster) => sum + (planner.routeOfCluster(cluster.key)?.totalDistanceKm ?? 0),
    0,
  );

  useEffect(() => {
    if (planner.hasBase && !baseTouchedRef.current) {
      setBaseOpen(false);
    }
  }, [planner.hasBase]);

  useEffect(() => {
    if (!tripMenuOpen) {
      return;
    }
    const onDown = (event: MouseEvent): void => {
      if (!tripMenuRef.current?.contains(event.target as Node)) {
        setTripMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [tripMenuOpen]);

  useEffect(() => {
    if (!userMenuOpen) {
      return;
    }
    const onDown = (event: MouseEvent): void => {
      if (!userMenuRef.current?.contains(event.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [userMenuOpen]);

  useEffect(() => {
    if (mapFullscreen) {
      setTripMenuOpen(false);
      setUserMenuOpen(false);
    }
  }, [mapFullscreen]);

  const corridor = settings.algorithm === ClusteringAlgorithm.CORRIDOR;
  const sectorPreset = sectorPresetOf(settings.sectorDeg);
  const sectorLabel =
    sectorPreset === 'narrow'
      ? t('settings.sectorNarrow')
      : sectorPreset === 'balanced'
        ? t('settings.sectorBalanced')
        : t('settings.sectorWide');
  const settingsSummary = corridor
    ? `${t('settings.corridorShort')} · ${settings.coreRadiusKm.toFixed(1)} km · ${sectorLabel}`
    : `${t('settings.dbscanShort')} · ${settings.epsKm.toFixed(1)} km`;
  const filteredEmpty = clusters.length === 0 && spots.length > 0 && planner.hasActiveSpotFilter;
  const dayFilterLabel =
    planner.dayFilter === 'all'
      ? null
      : planner.dayFilter === 'unscheduled'
        ? t('itinerary.unscheduled')
        : formatDayChipLabel(planner.dayFilter, activeTrip?.startDate, 'mobile', t);
  const dayFilterEmpty =
    !filteredEmpty && planner.dayFilter !== 'all' && clusters.length === 0;
  const quickAssignTargetDay =
    typeof planner.dayFilter === 'number' ? planner.dayFilter : null;
  const isDayRouteView =
    planner.viewMode !== 'all' && (planner.viewMode === 'days' || planner.dayFilter !== 'all');
  const segmentedView =
    planner.dayFilter !== 'all' && planner.viewMode !== 'all' ? 'days' : planner.viewMode;
  const daysEmpty = planner.tripDays.days.length === 0;
  const unscheduledCluster =
    planner.clusters.find((cluster) => parseDayClusterKey(cluster.key) === 'unscheduled') ?? null;
  const handleViewModeChange = (mode: 'clusters' | 'days' | 'all'): void => {
    planner.setViewMode(mode);
    if (mode === 'clusters' && planner.dayFilter !== 'all') {
      planner.setDayFilter('all');
    }
  };
  const isFullscreenMap = activeTab === 'map' && mapFullscreen;
  const runnerVisible = tripRunner !== undefined && tripRunner.status !== 'idle';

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
      {!isFullscreenMap && !runnerVisible ? (
        <>
          {/* ------------------------------------------------------------ top bar */}
          <header className="relative z-[1050] flex items-center gap-1.5 border-b border-slate-200 bg-white px-2.5 py-2">
        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand-600 text-white">
          <MapIcon className="h-3.5 w-3.5" />
        </span>
        <div ref={tripMenuRef} data-tour="trip-selector" className="relative min-w-0 flex-1">
          <button
            type="button"
            onClick={() => {
              setTripMenuOpen((current) => !current);
              setUserMenuOpen(false);
            }}
            aria-label={t('mobile.tripMenuAria')}
            aria-expanded={tripMenuOpen}
            className="flex w-full items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/80 px-2.5 py-1 text-left transition hover:bg-slate-100"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12.5px] font-semibold leading-tight text-slate-900">
                {activeTrip?.title ?? t('common.appName')}
              </span>
              <span className="block truncate text-[10px] leading-tight text-slate-500">
                {t('format.spotsAndClusters', {
                  spots: spots.length,
                  clusters: planner.allClusters.length,
                })}
              </span>
            </span>
            <ChevronDown
              className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition ${
                tripMenuOpen ? 'rotate-180' : ''
              }`}
            />
          </button>
          {tripMenuOpen ? (
            <div className="absolute left-0 right-0 top-full z-[1050] mt-1 max-h-[70vh] min-w-[230px] overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-xl thin-scrollbar">
              <p className="px-3 py-1 text-xs font-semibold text-slate-700">
                {t('mobile.tripsHeading')}
              </p>
              {trips.map((trip) => (
                <button
                  key={trip.id}
                  type="button"
                  onClick={() => {
                    planner.selectTrip(trip.id);
                    setTripMenuOpen(false);
                  }}
                  className={`flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs transition ${
                    trip.id === activeTrip?.id
                      ? 'bg-brand-50/70 font-semibold text-brand-700'
                      : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                    {trip.id === activeTrip?.id ? <Check className="h-3.5 w-3.5" /> : null}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{trip.title}</span>
                  <span className="shrink-0 text-[10px] text-slate-500">
                    {t('format.spotCount', { count: trip.spots.length })}
                  </span>
                </button>
              ))}
              <div className="my-1 border-t border-slate-100" />
              <button
                type="button"
                onClick={() => {
                  setTripMenuOpen(false);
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
                  handlers.onOpenSampleTrips();
                  setTripMenuOpen(false);
                }}
                className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs font-medium text-brand-700 transition hover:bg-brand-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {recommendedCity
                  ? t('templates.triggerButtonCity', { city: recommendedCity })
                  : t('templates.triggerButton')}
              </button>
              {activeTrip ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setTripMenuOpen(false);
                      handlers.onShareTrip();
                    }}
                    className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs font-medium text-slate-600 transition hover:bg-slate-50"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    {t('share.menuItem')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTripMenuOpen(false);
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
                      setTripMenuOpen(false);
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
              {onReplayTour ? (
                <button
                  type="button"
                  onClick={() => {
                    setTripMenuOpen(false);
                    onReplayTour();
                  }}
                  aria-label={t('tour.replayAria')}
                  className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs font-medium text-slate-600 transition hover:bg-slate-50"
                >
                  <HelpCircle className="h-3.5 w-3.5" />
                  {t('tour.replayTitle')}
                </button>
              ) : null}
              <div className="flex items-center justify-between gap-2 px-3 py-1.5">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                  <Globe className="h-3.5 w-3.5 shrink-0" />
                  {t('common.languageAria')}
                </span>
                <LanguageSwitcher />
              </div>
              {isGuest ? (
                <button
                  type="button"
                  onClick={() => {
                    setTripMenuOpen(false);
                    navigateTo('/welcome');
                  }}
                  className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs font-medium text-slate-600 transition hover:bg-slate-50"
                >
                  <Info className="h-3.5 w-3.5" />
                  {t('nav.aboutApp')}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
        {activeTrip ? (
          <button
            type="button"
            data-tour="share-trip"
            onClick={handlers.onShareTrip}
            title={activeTrip.shareToken ? t('share.activeAria') : t('share.menuItem')}
            aria-label={activeTrip.shareToken ? t('share.activeAria') : t('share.button')}
            className="relative inline-flex min-h-[34px] min-w-[34px] shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-brand-700"
          >
            <Share2 className="h-3.5 w-3.5" />
            {activeTrip.shareToken ? (
              <span
                className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-emerald-500"
                aria-hidden="true"
              />
            ) : null}
          </button>
        ) : null}
        {isGuest ? (
          <button
            type="button"
            onClick={() => handlers.onOpenAuth('login')}
            aria-label={t('guest.loginAria')}
            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-600 px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm transition hover:bg-brand-700 active:scale-95"
          >
            <LogIn className="h-3 w-3" />
            <span>{t('guest.loginButton')}</span>
          </button>
        ) : (
          <div ref={userMenuRef} className="relative shrink-0">
            <button
              type="button"
              onClick={() => {
                setUserMenuOpen((current) => !current);
                setTripMenuOpen(false);
              }}
              aria-label={t('sidebar.userMenuAria')}
              aria-expanded={userMenuOpen}
              className="inline-flex items-center gap-1 rounded-full bg-slate-100 py-0.5 pl-0.5 pr-1.5 transition hover:bg-slate-200"
            >
              <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-ink-900 text-[10px] font-bold text-white">
                {initialsOf(user?.displayName ?? user?.email ?? '?')}
              </span>
              <ChevronDown className="h-3 w-3 text-slate-400" />
            </button>
            {userMenuOpen ? (
              <div className="absolute right-0 top-full z-[1050] mt-1.5 w-52 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
                <div className="border-b border-slate-100 px-3 py-2">
                  <p className="truncate text-xs font-semibold text-slate-800">
                    {user?.displayName ?? t('sidebar.defaultUser')}
                  </p>
                  <p className="truncate text-[11px] text-slate-400">{user?.email ?? ''}</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setUserMenuOpen(false);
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
                    setUserMenuOpen(false);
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
        )}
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

      {isGuest && !guestBannerDismissed ? (
        <div className="flex items-center gap-2 border-b border-amber-200/80 bg-amber-50/90 px-3 py-1.5 text-[11px]">
          <span className="min-w-0 flex-1 truncate font-medium text-amber-900">
            {t('guest.mobileStripText')}
          </span>
          <button
            type="button"
            onClick={() => handlers.onOpenAuth('register')}
            className="shrink-0 font-semibold text-brand-700 underline decoration-brand-300 underline-offset-2 transition hover:text-brand-800"
          >
            {t('guest.mobileStripCta')}
          </button>
          <button
            type="button"
            onClick={() => setGuestBannerDismissed(true)}
            aria-label={t('guest.bannerDismissAria')}
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-amber-700/70 transition hover:bg-amber-100 hover:text-amber-900"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      ) : null}
        </>
      ) : null}

      <div className={activeTab === 'map' ? 'relative min-h-0 flex-1' : 'hidden'}>
        {map}

          {runnerVisible && tripRunner ? (
            <TripRunnerBar runner={tripRunner} variant="mobile" />
          ) : null}

          {!isFullscreenMap && !runnerVisible ? (
            <>
              {!sheetOpen && !clusterDrawerOpen ? (
                <button
                  type="button"
                  onClick={handlers.onCreateSpot}
                  aria-label={t('mobile.addSpotAria')}
                  className={`absolute right-3 z-[1000] inline-flex h-12 w-12 items-center justify-center rounded-full bg-brand-600 text-white shadow-xl ring-4 ring-white/60 transition hover:bg-brand-700 active:scale-95 ${
                    resolvedCluster
                      ? planner.tripDays.days.length > 0
                        ? 'bottom-[13.5rem]'
                        : 'bottom-[10.5rem]'
                      : 'bottom-4'
                  }`}
                >
                  <Plus className="h-5 w-5" />
                </button>
              ) : null}

              {clusterDrawerOpen ? (
                <div className="absolute inset-x-0 bottom-0 z-[1000]">
                  <div className="mx-2 mb-2 rounded-2xl bg-white p-3 shadow-2xl ring-1 ring-slate-900/10">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-700">
                        {t('settings.heading')}
                      </span>
                      <button
                        type="button"
                        onClick={() => onClusterDrawerOpenChange(false)}
                        className="rounded-lg px-2 py-1 text-[11px] font-semibold text-brand-600 transition hover:bg-brand-50"
                      >
                        {t('settings.done')}
                      </button>
                    </div>
                    <ClusterSettings
                      settings={settings}
                      onChange={planner.setSettings}
                      hasManualClusters={planner.hasManualClusters}
                      onClearManualClusters={() => void planner.clearManualClusters()}
                      compact
                      hideHints
                    />
                  </div>
                </div>
              ) : resolvedCluster ? (
                <ClusterSheet
                  planner={planner}
                  cluster={resolvedCluster}
                  open={sheetOpen}
                  onToggle={() => onSheetOpenChange(!sheetOpen)}
                  onSelectCluster={handlers.onFocusCluster}
                  onOpenMaps={handlers.onOpenMaps}
                  onEditSpot={handlers.onEditSpot}
                  onStartNavigation={handlers.onStartNavigation}
                  onFocusSpot={(spotId) => {
                    onSheetOpenChange(false);
                    handlers.onFocusSpot(spotId);
                  }}
                />
              ) : dayFilterEmpty ? (
                <div className="pointer-events-none absolute inset-x-3 bottom-4 z-[1000]">
                  <div className="pointer-events-auto rounded-2xl bg-white/95 px-3 py-3 text-center shadow-xl ring-1 ring-slate-900/10">
                    <p className="text-[12px] font-semibold text-slate-700">
                      {t('itinerary.emptyDayTitle', { label: dayFilterLabel ?? '' })}
                    </p>
                    {quickAssignTargetDay !== null && planner.fullGeoClusters.length > 0 ? (
                      <>
                        <p className="mt-1 text-[11px] leading-snug text-slate-400">
                          {t('itinerary.quickAssignHint')}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center justify-center gap-1.5">
                          {planner.fullGeoClusters.map((cluster) => {
                            const pillStyle = styleForClusterKey(cluster.key, planner.fullGeoClusters);
                            return (
                              <button
                                key={cluster.key}
                                type="button"
                                onClick={() =>
                                  void planner.assignClusterToDay(cluster.key, quickAssignTargetDay, 'all')
                                }
                                className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 shadow-2xs transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700"
                              >
                                <Plus className="h-3 w-3 text-slate-400" aria-hidden="true" />
                                <span
                                  className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[9px] font-bold leading-none"
                                  style={{ background: pillStyle.soft, color: pillStyle.text }}
                                  aria-hidden="true"
                                >
                                  {pillStyle.badge}
                                </span>
                                <span className="max-w-[120px] truncate">{cluster.name}</span>
                              </button>
                            );
                          })}
                        </div>
                      </>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => planner.setDayFilter('all')}
                      className="mt-1.5 rounded-lg bg-ink-900 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-ink-800"
                    >
                      {t('itinerary.showAllDays')}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="pointer-events-none absolute inset-x-3 bottom-4 z-[1000]">
                  <div className="pointer-events-auto rounded-2xl bg-white/95 px-3 py-2.5 text-center shadow-xl ring-1 ring-slate-900/10">
                    <p className="text-[11px] font-medium text-slate-500">
                      {t('mobile.emptyMapHint')}
                    </p>
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>
      <div className={activeTab === 'list' ? 'min-h-0 flex-1 overflow-y-auto px-3 py-2.5 thin-scrollbar' : 'hidden'}>
          {activeTrip ? (
            <>
          <div data-tour="starting-point" className="mb-2 rounded-xl border border-brand-100 bg-brand-50/70 px-2.5 py-2">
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
                <span className="block text-xs font-semibold text-brand-700">
                  {t('startingPoint.label')}
                </span>
                <span className="block truncate text-[12px] font-semibold leading-tight text-slate-900">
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

          {activeTrip ? (
            <DepartureDatePicker
              value={activeTrip.startDate ?? null}
              onChange={(next) => void planner.updateTripStartDate(next)}
              variant="pill"
              size="mobile"
              className="mb-2"
            />
          ) : null}

          <button
            type="button"
            data-tour="clustering"
            onClick={() => {
              onSheetOpenChange(false);
              onClusterDrawerOpenChange(true);
              onTabChange('map');
            }}
            aria-label={t('mobile.editClusteringOnMapAria')}
            className="mb-2 flex w-full items-center gap-2 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-left transition hover:bg-slate-50"
          >
            <Settings2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span className="shrink-0 text-xs font-semibold text-slate-700">
              {t('settings.heading')}
            </span>
            <span className="min-w-0 flex-1 truncate text-[11.5px] font-medium text-slate-500">
              {settingsSummary}
            </span>
            {planner.hasManualClusters ? (
              <span
                title={t('settings.manualPinsBanner')}
                className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
              />
            ) : null}
            <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-semibold text-brand-600">
              {t('mobile.editOnMap')}
              <ChevronRight className="h-3.5 w-3.5" />
            </span>
          </button>

          <div data-tour="omnibox" className="mb-2">
            <Omnibox
              client={planner.client}
              base={planner.base}
              onPick={handlers.onCreateSpotFromPick}
              onCreate={handlers.onCreateSpot}
              onError={(message) => planner.notify(message, 'error')}
              onPickOnMap={handlers.onStartMapPickFromOmnibox}
            />
          </div>

          <SpotFilterBar
            totalSpots={spots.length}
            categoryFilter={planner.categoryFilter}
            visitedFilter={planner.visitedFilter}
            openNowOnly={planner.openNowOnly}
            hasActiveFilters={planner.hasActiveSpotFilter}
            counts={planner.spotFilterCounts}
            onCategoryChange={planner.setCategoryFilter}
            onVisitedChange={planner.setVisitedFilter}
            onOpenNowChange={planner.setOpenNowOnly}
            onReset={planner.resetSpotFilters}
            variant="mobile"
            className="mb-2.5"
          />

          <DayFilterBar
            tripDays={planner.tripDays}
            startDate={activeTrip?.startDate}
            value={planner.dayFilter}
            onChange={planner.setDayFilter}
            onDeleteDay={planner.deleteDay}
            variant="mobile"
            className="mb-2"
          />
            </>
          ) : null}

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
                {t('spotFilters.emptyTitle')}
              </p>
              <p className="text-[11px] leading-snug text-slate-400">
                {t('spotFilters.emptyHint')}
              </p>
              <button
                type="button"
                onClick={planner.resetSpotFilters}
                className="mt-1 rounded-lg bg-ink-900 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-ink-800"
              >
                {t('spotFilters.clearFilters')}
              </button>
            </div>
          ) : dayFilterEmpty ? (
            <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-brand-50 text-brand-600">
                <Calendar className="h-4 w-4" />
              </span>
              <p className="text-[12.5px] font-semibold text-slate-700">
                {t('itinerary.emptyDayTitle', { label: dayFilterLabel ?? '' })}
              </p>
              {quickAssignTargetDay !== null && planner.fullGeoClusters.length > 0 ? (
                <>
                  <p className="text-[11px] leading-snug text-slate-400">
                    {t('itinerary.quickAssignHint')}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center justify-center gap-1.5">
                    {planner.fullGeoClusters.map((cluster) => {
                      const pillStyle = styleForClusterKey(cluster.key, planner.fullGeoClusters);
                      return (
                        <button
                          key={cluster.key}
                          type="button"
                          onClick={() =>
                            void planner.assignClusterToDay(cluster.key, quickAssignTargetDay, 'all')
                          }
                          className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 shadow-2xs transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700"
                        >
                          <Plus className="h-3 w-3 text-slate-400" aria-hidden="true" />
                          <span
                            className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[9px] font-bold leading-none"
                            style={{ background: pillStyle.soft, color: pillStyle.text }}
                            aria-hidden="true"
                          >
                            {pillStyle.badge}
                          </span>
                          <span className="max-w-[120px] truncate">{cluster.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : (
                <p className="text-[11px] leading-snug text-slate-400">
                  {t('itinerary.emptyDayHint')}
                </p>
              )}
              <button
                type="button"
                onClick={() => planner.setDayFilter('all')}
                className="mt-1 rounded-lg bg-ink-900 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-ink-800"
              >
                {t('itinerary.showAllDays')}
              </button>
            </div>
          ) : clusters.length === 0 ? (
            trips.length === 0 ? (
              <div className="flex flex-col items-center gap-3">
                <EmptyState
                  icon={<MapIcon className="h-8 w-8" />}
                  title={t('onboarding.emptyTitle')}
                  hint={t('onboarding.emptyHint')}
                />
                <div className="flex w-full max-w-[320px] flex-col gap-2 sm:flex-row sm:justify-center">
                  <button
                    type="button"
                    onClick={() => handlers.onOpenSampleTrips()}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-brand-600 px-3 py-2 text-[12px] font-semibold text-white transition hover:bg-brand-700"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {t('onboarding.loadSampleCta')}
                  </button>
                  <button
                    type="button"
                    onClick={() => handlers.onOpenCreateTrip()}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-[12px] font-semibold text-slate-700 transition hover:bg-slate-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {t('onboarding.createTripCta')}
                  </button>
                </div>
              </div>
            ) : (
              <EmptyState
                icon={<MapIcon className="h-8 w-8" />}
                title={t('sidebar.emptyTitle')}
                hint={t('mobile.emptyListHint')}
              />
            )
          ) : (
            <div data-tour="day-itinerary" className="pb-4">
              <Segmented<'clusters' | 'days' | 'all'>
                ariaLabel={t('spotsList.viewModeAria')}
                size="sm"
                value={segmentedView}
                onChange={handleViewModeChange}
                options={[
                  { value: 'clusters', label: t('spotsList.byAreaTab') },
                  { value: 'days', label: t('spotsList.byDayTab') },
                  { value: 'all', label: t('spotsList.allSpotsShort') },
                ]}
              />
              {planner.viewMode === 'all' ? (
                <div className="mt-1.5">
                  <AllSpotsList
                    planner={planner}
                    variant="mobile"
                    onEditSpot={handlers.onEditSpot}
                    onFocusSpot={handlers.onFocusSpot}
                    onStartNavigation={handlers.onStartNavigation}
                  />
                </div>
              ) : isDayRouteView ? (
                <>
                  <div className="mt-1.5 mb-1.5 flex items-center justify-between gap-2 px-0.5">
                    <p className="text-xs font-medium tabular-nums text-slate-500">
                      {t('itinerary.daysSummary', {
                        days: planner.tripDays.days.length,
                        spots: planner.visibleSpots.length,
                      })}
                    </p>
                    {planner.tripDays.days.length < MAX_TRIP_DAYS ? (
                      <button
                        type="button"
                        onClick={() => planner.addDay()}
                        className="inline-flex shrink-0 items-center gap-1 rounded-full border border-dashed border-slate-300 px-2 py-0.5 text-[10.5px] font-semibold text-slate-600 transition hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700"
                      >
                        <Plus className="h-3 w-3" aria-hidden="true" />
                        {t('itinerary.addDay')}
                      </button>
                    ) : null}
                  </div>
                  {daysEmpty ? (
                    <div className="space-y-1.5">
                      <div className="space-y-2.5 rounded-2xl border border-brand-200 bg-white p-3 shadow-sm">
                        <div className="flex items-center gap-2">
                          <DayCalendarBadge dayNumber={1} color={dayColorForNumber(1)} />
                          <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-slate-900">
                            {formatDayChipLabel(1, activeTrip?.startDate, 'mobile', t)}
                          </span>
                          <span className="shrink-0 text-[11px] font-medium tabular-nums text-slate-500">
                            {t('format.spotCount', { count: 0 })}
                          </span>
                        </div>
                        <p className="text-[11.5px] leading-relaxed text-slate-500">
                          {t('itinerary.pickSpotsEmptyHint')}
                        </p>
                        <button
                          type="button"
                          onClick={() => setDayPickerDay(1)}
                          className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl bg-brand-600 px-3 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-brand-700"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          {t('itinerary.pickSpotsForDay', { day: 1 })}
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
                                    onClick={() =>
                                      void planner.assignClusterToDay(geoCluster.key, 1, 'all')
                                    }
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
                      {unscheduledCluster ? (
                        <ClusterCard
                          planner={planner}
                          cluster={unscheduledCluster}
                          variant="mobile"
                          defaultOpen
                          highlightedClusterKey={highlightedClusterKey}
                          recentSpotId={planner.lastMutatedSpot?.spotId ?? null}
                          recentSpotKind={planner.lastMutatedSpot?.kind ?? null}
                          onEditSpot={handlers.onEditSpot}
                          onOpenMaps={handlers.onOpenMaps}
                          onFocusCluster={handlers.onFocusCluster}
                          onFocusSpot={handlers.onFocusSpot}
                          onStartNavigation={handlers.onStartNavigation}
                        />
                      ) : null}
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {clusters.map((cluster, index) => {
                        const parsed = parseDayClusterKey(cluster.key);
                        const defaultOpenForCard =
                          index === 0 &&
                          !(parsed === 'unscheduled' && planner.tripDays.days.length > 0);
                        return (
                          <div key={cluster.key} data-tour={index === 0 ? 'cluster-list' : undefined}>
                            <ClusterCard
                              planner={planner}
                              cluster={cluster}
                              variant="mobile"
                              defaultOpen={defaultOpenForCard}
                              highlightedClusterKey={highlightedClusterKey}
                              recentSpotId={planner.lastMutatedSpot?.spotId ?? null}
                              recentSpotKind={planner.lastMutatedSpot?.kind ?? null}
                              onEditSpot={handlers.onEditSpot}
                              onOpenMaps={handlers.onOpenMaps}
                              onFocusCluster={handlers.onFocusCluster}
                              onFocusSpot={handlers.onFocusSpot}
                              onStartNavigation={handlers.onStartNavigation}
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="mt-1.5 mb-1.5 flex items-center justify-between gap-2 px-0.5">
                    <p className="text-xs font-semibold text-slate-700">
                      {t('sidebar.clustersHeading')}
                    </p>
                    <p className="text-xs font-medium tabular-nums text-slate-500">
                      {t('format.clusterCount', { count: clusters.length })} · {formatKm(totalKm)}
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    {clusters.map((cluster, index) => (
                      <div key={cluster.key} data-tour={index === 0 ? 'cluster-list' : undefined}>
                        <ClusterCard
                          planner={planner}
                          cluster={cluster}
                          variant="mobile"
                          defaultOpen={index === 0}
                          highlightedClusterKey={highlightedClusterKey}
                          recentSpotId={planner.lastMutatedSpot?.spotId ?? null}
                          recentSpotKind={planner.lastMutatedSpot?.kind ?? null}
                          onEditSpot={handlers.onEditSpot}
                          onOpenMaps={handlers.onOpenMaps}
                          onFocusCluster={handlers.onFocusCluster}
                          onFocusSpot={handlers.onFocusSpot}
                          onStartNavigation={handlers.onStartNavigation}
                        />
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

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

      <DaySpotPickerModal
        open={dayPickerDay !== null}
        dayNumber={dayPickerDay ?? 1}
        startDate={activeTrip?.startDate ?? null}
        geoClusters={planner.fullGeoClusters}
        spotById={planner.spotById}
        effectiveSpotDays={planner.effectiveSpotDays}
        variant="mobile"
        onSave={planner.assignSpotsToDay}
        onClose={() => setDayPickerDay(null)}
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
  onStartNavigation?: (spot: Spot, clusterKey: string) => void;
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
  onStartNavigation,
  onFocusSpot,
}: ClusterSheetProps): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const [menuAnchor, setMenuAnchor] = useState<SpotMenuAnchor | null>(null);
  const [menuSpot, setMenuSpot] = useState<Spot | null>(null);
  const [reorderMode, setReorderMode] = useState(false);
  const [flashRailY, setFlashRailY] = useState<number | null>(null);
  const [settledSpotId, setSettledSpotId] = useState<string | null>(null);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [dayPickerOpen, setDayPickerOpen] = useState(false);
  const [quickPicker, setQuickPicker] = useState<{
    spot: Spot;
    anchor: SpotMenuAnchor;
  } | null>(null);
  const lastRailYRef = useRef<number>(0);
  const flashTimerRef = useRef<number | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const dayKeyParsed = parseDayClusterKey(cluster.key);
  const isDayCard = typeof dayKeyParsed === 'number';
  const isUnscheduledCard = dayKeyParsed === 'unscheduled';
  const baseStyle = styleForClusterKey(cluster.key, planner.allClusters);
  const style = isUnscheduledCard
    ? {
        ...baseStyle,
        color: '#64748B',
        soft: 'rgba(100,116,139,0.12)',
        text: '#475569',
        badge: '…',
      }
    : baseStyle;
  const spots = planner.orderedSpots(cluster);
  const route = planner.routeOfCluster(cluster.key);
  const schedule = planner.clusterScheduleOf(cluster.key);
  const startDate = planner.activeTrip?.startDate ?? null;
  const counter = visitedCounter(spots);
  const maps = planner.googleMapsFor(cluster);

  const canReorder =
    spots.length >= 2 && !planner.hasActiveSpotFilter && !isUnscheduledCard;
  const isCustomOrder = !isUnscheduledCard && planner.hasCustomOrder(cluster);
  const dayLabel = isDayCard
    ? formatDayChipLabel(dayKeyParsed, startDate, 'mobile', t)
    : null;
  const sheetDisplayName =
    dayLabel ?? (isUnscheduledCard ? t('itinerary.unscheduled') : cluster.name);
  const sheetBadge = isDayCard
    ? t('itinerary.dayShortBadge', { day: dayKeyParsed })
    : style.badge;
  const dayModeActive = planner.isDayRouteMode;

  const openSpotDayPicker = (
    event: React.MouseEvent<HTMLButtonElement>,
    spot: Spot,
  ): void => {
    event.stopPropagation();
    setQuickPicker({ spot, anchor: anchorSpotMenu(event.currentTarget.getBoundingClientRect()) });
  };

  useEffect(() => {
    if (!open || !canReorder) {
      setReorderMode(false);
    }
  }, [open, canReorder]);

  useEffect(() => {
    setReorderMode(false);
  }, [cluster.key]);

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
    planner.reorderCluster(
      cluster.key,
      reorderArray(spots, fromIndex, toIndex).map((spot) => spot.id),
    );
  };

  const reorder = usePointerReorder({
    itemCount: spots.length,
    enabled: open && canReorder && reorderMode,
    onMove: moveSpot,
  });

  const longPress = useTouchLongPress({
    enabled: open && canReorder && !reorderMode,
    onTrigger: () => setReorderMode(true),
  });

  const spotKeys = useMemo(() => spots.map((spot) => spot.id), [spots]);

  useFlipReorder(reorder.listRef, spotKeys, reorder.skipNextFlipRef);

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

  const openSpotMenu = (event: React.MouseEvent<HTMLButtonElement>, spot: Spot): void => {
    setMenuAnchor(anchorSpotMenu(event.currentTarget.getBoundingClientRect()));
    setMenuSpot(spot);
  };

  return (
    <div className="absolute inset-x-0 bottom-0 z-[1000]">
      <div className="mx-2 mb-2 overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-slate-900/10">
        {planner.tripDays.days.length > 0 ? (
          <div className="border-b border-slate-100 bg-slate-50/60 px-2.5 py-1.5">
            <DayFilterBar
              tripDays={planner.tripDays}
              startDate={startDate}
              value={planner.dayFilter}
              onChange={planner.setDayFilter}
              onDeleteDay={planner.deleteDay}
              variant="mobile"
            />
          </div>
        ) : null}
        <div className="flex items-center gap-1.5 px-2 pt-2">
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto no-scrollbar pr-2">
            {planner.clusters.map((candidate) => {
              const candidateStyle = styleForClusterKey(candidate.key, planner.allClusters);
              const active = candidate.key === cluster.key;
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
                  onClick={() => onSelectCluster(candidate.key)}
                  aria-pressed={active}
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold transition ${
                    active ? 'text-white shadow-sm' : 'bg-slate-100 text-slate-500'
                  }`}
                  style={active ? { background: candidateStyle.color } : undefined}
                >
                  {typeof candidateDay === 'number' ? (
                    <DayCalendarBadge
                      dayNumber={candidateDay}
                      color={candidateStyle.color}
                      size="sm"
                    />
                  ) : (
                    <span
                      className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-bold text-white"
                      style={{ background: active ? 'rgba(255,255,255,0.28)' : candidateStyle.color }}
                    >
                      {candidateBadge}
                    </span>
                  )}
                  <span className="max-w-[92px] truncate">{candidateLabel}</span>
                </button>
              );
            })}
            {dayModeActive && planner.tripDays.days.length < MAX_TRIP_DAYS ? (
              <button
                type="button"
                onClick={() => planner.addDay()}
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-dashed border-slate-300 px-2 py-0.5 text-[11px] font-semibold text-slate-600 transition hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                {t('itinerary.addDay')}
              </button>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            aria-label={open ? t('mobile.collapseSheetAria') : t('mobile.expandSheetAria')}
            title={open ? t('mobile.collapseSheetAria') : t('mobile.expandSheetAria')}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 active:scale-95"
          >
            {open ? (
              <ChevronDown className="h-4 w-4" />
            ) : (
              <ChevronUp className="h-4 w-4" />
            )}
          </button>
        </div>

        <div className="flex w-full items-start gap-2 px-3 pb-2 pt-2">
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            className="flex min-w-0 flex-1 items-start gap-2 text-left"
          >
            {isDayCard ? (
              <DayCalendarBadge dayNumber={dayKeyParsed} color={style.color} />
            ) : (
              <span
                className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white"
                style={{ background: style.color }}
              >
                {sheetBadge}
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-bold leading-snug text-slate-900">
                {t('mobile.sheetTitle', {
                  name: sheetDisplayName,
                  count: spots.length,
                  distance: formatKm(route?.totalDistanceKm ?? null),
                })}
              </span>
              <span className="block truncate text-[11px] leading-snug text-slate-500">
                {formatDuration(route?.totalDurationMin ?? null)} ·{' '}
                {t('format.visitedShort', { done: counter.done, total: counter.total })}
              </span>
            </span>
          </button>
          {open && spots.length >= 2 && !isUnscheduledCard ? (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                setReorderMode((current) => !current);
              }}
              disabled={!canReorder}
              title={!canReorder ? t('cluster.reorderDisabledFiltered') : undefined}
              className={
                reorderMode
                  ? 'mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-full border border-brand-300 bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700 transition hover:bg-brand-100'
                  : 'mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-100 disabled:opacity-40'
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
        </div>

        {open ? (
          <>
            {isUnscheduledCard ? null : (
              <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 px-3 py-1.5">
                {isDayCard ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setScheduleOpen(true)}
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
                      onClick={() => setDayPickerOpen(true)}
                      style={{
                        backgroundColor: style.soft,
                        color: style.text,
                        borderColor: withAlpha(style.color, 0.3),
                      }}
                      className="inline-flex min-h-[24px] shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition hover:brightness-95"
                    >
                      <Plus className="h-3 w-3 shrink-0" aria-hidden="true" />
                      {t('itinerary.pickSpots')}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setScheduleOpen(true)}
                      className={`inline-flex min-h-[24px] max-w-[60%] shrink items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold transition ${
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
                        onClick={() => setScheduleOpen(true)}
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
              </div>
            )}
            {isCustomOrder ? (
              <div className="flex items-center justify-between gap-2 border-b border-amber-200/70 bg-amber-50/80 px-3 py-1.5">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100/80 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
                  {t('cluster.customOrderBadge')}
                </span>
                <button
                  type="button"
                  onClick={() => void planner.resetClusterOrder(cluster.key)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-amber-200/90 bg-white px-2.5 py-1 text-[11px] font-semibold text-brand-700 shadow-2xs transition hover:border-brand-300 hover:bg-brand-50"
                >
                  <RotateCcw className="h-3 w-3" />
                  {t('cluster.resetOrderShort')}
                </button>
              </div>
            ) : null}
            {isDayCard && spots.length === 0 ? (
              <div className="space-y-2.5 border-t border-slate-100 px-3 py-3">
                <p className="text-[11.5px] leading-relaxed text-slate-500">
                  {t('itinerary.pickSpotsEmptyHint')}
                </p>
                <button
                  type="button"
                  onClick={() => setDayPickerOpen(true)}
                  className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl bg-brand-600 px-3 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-brand-700"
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
                            onClick={() =>
                              void planner.assignClusterToDay(geoCluster.key, dayKeyParsed, 'all')
                            }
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
            <div
              className={`max-h-[26vh] overflow-y-auto thin-scrollbar ${
                isCustomOrder ? '' : 'border-t border-slate-100'
              }`}
            >
              <div className="relative">
                <ul
                  ref={reorder.listRef}
                  className={
                    reorderMode ? 'space-y-1.5 bg-slate-50/90 p-2' : 'divide-y divide-slate-50'
                  }
                >
                {spots.map((spot, index) => {
                  const isRecentSpot = spot.id === planner.lastMutatedSpot?.spotId;
                  const recentSpotKind = planner.lastMutatedSpot?.kind ?? null;
                  const isDragging = reorder.draggingIndex === index;
                  const isSettled = spot.id === settledSpotId;
                  const nodeTone =
                    isDragging || isSettled
                      ? { backgroundColor: style.color, color: '#ffffff' }
                      : { backgroundColor: `${style.color}22`, color: style.color };
                  const longPressProps =
                    canReorder && !reorderMode ? longPress.handleProps() : undefined;
                  const geoInfo = planner.geoClusterOfSpot(spot.id);

                  if (reorderMode) {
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
                          className={`min-w-0 flex-1 truncate text-[12px] font-medium ${
                            spot.visited === true ? 'text-slate-400 line-through' : 'text-slate-700'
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

                  return (
                    <li
                      key={spot.id}
                      data-flip-key={spot.id}
                      className={`flex items-center gap-2 px-3 py-1.5 transition-colors ${
                        isRecentSpot ? 'bg-brand-50/90' : ''
                      }`}
                    >
                      <span
                        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10.5px] font-bold tabular-nums transition-colors"
                        style={nodeTone}
                      >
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
                        {...(longPressProps ?? {})}
                        onClick={() => {
                          if (longPressProps && longPress.consumeSuppressedClick()) {
                            return;
                          }
                          onFocusSpot(spot.id);
                        }}
                        title={t('cluster.focusSpotTitle')}
                        className="min-w-0 flex-1 text-left"
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span
                            className={`min-w-0 truncate text-[12px] font-medium ${
                              spot.visited === true
                                ? 'text-slate-400 line-through'
                                : 'text-slate-700'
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
                        {dayModeActive ? (
                          <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[10.5px] text-slate-500">
                            <span
                              className="h-1.5 w-1.5 shrink-0 rounded-full"
                              style={{ background: geoInfo?.color ?? style.color }}
                              aria-hidden="true"
                            />
                            <span className="truncate">{geoInfo?.name ?? ''}</span>
                          </span>
                        ) : null}
                      </button>
                      {dayModeActive ? (
                        <SpotDayTrigger
                          dayNumber={planner.effectiveSpotDays.get(spot.id) ?? null}
                          variant="mobile"
                          onClick={(event) => openSpotDayPicker(event, spot)}
                        />
                      ) : null}
                      <button
                        type="button"
                        onClick={(event) => openSpotMenu(event, spot)}
                        aria-label={t('cluster.spotOptionsAria', { name: spot.name })}
                        className="-mr-1 shrink-0 rounded-md p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                      >
                        <MoreVertical className="h-3.5 w-3.5" />
                      </button>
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
                      transition:
                        'transform 200ms cubic-bezier(0.22, 1, 0.36, 1), opacity 150ms ease',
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
            </div>
            )}
          </>
        ) : null}

        {menuAnchor && menuSpot ? (
          <SpotOptionsMenu
            planner={planner}
            spot={menuSpot}
            currentClusterKey={cluster.key}
            anchor={menuAnchor}
            onEditSpot={onEditSpot}
            onStartNavigation={onStartNavigation}
            onMoveSpotToDay={(spot, anchor) => setQuickPicker({ spot, anchor })}
            onClose={() => {
              setMenuAnchor(null);
              setMenuSpot(null);
            }}
          />
        ) : null}

        {!isUnscheduledCard ? (
          <ClusterScheduleDrawer
            open={scheduleOpen}
            clusterName={sheetDisplayName}
            existingDays={planner.tripDays.days}
            countsByDay={planner.tripDays.countsByDay}
            startDate={startDate}
            dayNumber={schedule.dayNumber}
            startTime={schedule.startTime}
            variant="mobile"
            onSave={(patch) => {
              void planner.updateClusterSchedule(cluster.key, patch);
            }}
            onDeleteDay={planner.deleteDay}
            onClose={() => setScheduleOpen(false)}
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
            variant="mobile"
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
          variant="mobile"
          onSelectDay={(dayNumber) => {
            if (!quickPicker) {
              return;
            }
            void planner.setSpotDay(quickPicker.spot.id, dayNumber);
          }}
          onAddDay={planner.addDay}
          onClose={() => setQuickPicker(null)}
        />

        {!isUnscheduledCard ? (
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
        ) : null}
      </div>
    </div>
  );
}

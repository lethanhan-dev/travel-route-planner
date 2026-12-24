import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  Calendar,
  Check,
  ChevronDown,
  Crosshair,
  HelpCircle,
  LogIn,
  LogOut,
  Map as MapIcon,
  MapPin,
  Maximize2,
  Minimize2,
  Pencil,
  Plus,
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
import type { TripPlanner } from '../hooks/useTripPlanner';
import { useAuth } from '../contexts/AuthContext';
import { translateMessage } from '../i18n';
import { SpotFilterBar } from './SpotFilterBar';
import { dayColorForNumber, styleForClusterKey } from '../lib/clusterColors';
import { formatKm, initialsOf } from '../lib/format';
import { GeolocationError, requestCurrentLocation } from '../lib/geolocation';
import { navigateTo } from '../lib/routes';
import {
  MIN_SIDEBAR_TOP_PX,
  SIDEBAR_RESIZE_STEP_PX,
  clampSidebarTopHeightWithContent,
  computeEffectiveMaxTopHeight,
} from '../lib/sidebarResize';
import { AccountModal } from './AccountModal';
import { AllSpotsList } from './AllSpotsList';
import { ClusterCard } from './ClusterCard';
import { DayCalendarBadge } from './DayBadge';
import { ClusterSettings, sectorPresetOf } from './ClusterSettings';
import { DaySpotPickerModal } from './DaySpotPickerModal';
import { Omnibox } from './Omnibox';
import { ConfirmModal, EmptyState, LanguageSwitcher, Segmented, Spinner } from './common';
import { DayFilterBar, formatDayChipLabel } from './DayFilterBar';
import { DepartureDatePicker } from './DepartureDatePicker';
import type { PlannerHandlers } from './planHandlers';

export interface TripSidebarProps {
  planner: TripPlanner;
  handlers: PlannerHandlers;
  /** Cluster currently expanded/focused — other cards are dimmed. */
  highlightedClusterKey?: string | null;
  /** Localized city for the location-aware sample-trip trigger (optional). */
  recommendedCity?: string | null;
  /** Reopens the interactive onboarding tour. */
  onReplayTour?: () => void;
}

export function TripSidebar({
  planner,
  handlers,
  highlightedClusterKey = null,
  recommendedCity = null,
  onReplayTour,
}: TripSidebarProps): React.JSX.Element {
  const { t } = useTranslation();
  const { user, logout, isGuest } = useAuth();
  const { activeTrip, trips, settings, clusters, spots } = planner;
  const [guestBannerDismissed, setGuestBannerDismissed] = useState(false);
  const [userMenu, setUserMenu] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [tripMenu, setTripMenu] = useState(false);
  const [locating, setLocating] = useState(false);
  const [baseOpen, setBaseOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [clustersExpanded, setClustersExpanded] = useState(false);
  const [dayPickerDay, setDayPickerDay] = useState<number | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const tripMenuRef = useRef<HTMLDivElement>(null);
  const tripMenuPortalRef = useRef<HTMLDivElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const topSectionRef = useRef<HTMLDivElement>(null);
  const topContentRef = useRef<HTMLDivElement>(null);
  const pendingScrollDeltaRef = useRef<number>(0);
  const resizerRef = useRef<HTMLDivElement>(null);
  const baseTouchedRef = useRef(false);
  const lastTripIdRef = useRef<string | null>(null);
  const [topHeight, setTopHeight] = useState<number | null>(null);
  const [topContentHeight, setTopContentHeight] = useState<number | null>(null);
  const [availableHeight, setAvailableHeight] = useState<number>(0);
  const [isDraggingResize, setIsDraggingResize] = useState<boolean>(false);
  const [tripMenuRect, setTripMenuRect] = useState<{
    left: number;
    top: number;
    width: number;
  } | null>(null);
  const dragResizeRef = useRef<{
    pointerId: number;
    startY: number;
    startHeight: number;
    latestHeight: number;
  } | null>(null);

  const hasActiveTrip = Boolean(activeTrip);

  useEffect(() => {
    pendingScrollDeltaRef.current = 0;
    setTopHeight(null);
  }, [user?.id, isGuest, hasActiveTrip]);

  useEffect(() => {
    if (planner.hasBase && !baseTouchedRef.current) {
      setBaseOpen(false);
    }
  }, [planner.hasBase]);

  useEffect(() => {
    if (lastTripIdRef.current === planner.activeTripId) {
      return;
    }
    lastTripIdRef.current = planner.activeTripId;
    setBaseOpen(!planner.hasBase);
    setSettingsOpen(false);
    setClustersExpanded(false);
  }, [planner.activeTripId, planner.hasBase]);

  const handleViewModeChange = (mode: 'clusters' | 'days' | 'all'): void => {
    planner.setViewMode(mode);
    if (mode === 'clusters' && planner.dayFilter !== 'all') {
      planner.setDayFilter('all');
    }
  };

  useEffect(() => {
    if (!userMenu) {
      return;
    }
    const onDown = (event: MouseEvent): void => {
      if (!userMenuRef.current?.contains(event.target as Node)) {
        setUserMenu(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [userMenu]);

  useEffect(() => {
    if (!tripMenu) {
      return;
    }
    const onDown = (event: MouseEvent): void => {
      const target = event.target instanceof Node ? event.target : null;
      if (!target) {
        return;
      }
      if (
        tripMenuRef.current?.contains(target) ||
        tripMenuPortalRef.current?.contains(target)
      ) {
        return;
      }
      setTripMenu(false);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setTripMenu(false);
      }
    };
    const close = (): void => {
      setTripMenu(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    const topSection = topSectionRef.current;
    topSection?.addEventListener('scroll', close);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
      topSection?.removeEventListener('scroll', close);
    };
  }, [tripMenu]);

  useEffect(() => {
    const aside = asideRef.current;
    if (!aside) {
      return;
    }
    const measure = (): void => {
      const asideHeight = aside.getBoundingClientRect().height;
      const headerHeight = headerRef.current?.getBoundingClientRect().height ?? 0;
      const resizerHeight = clustersExpanded
        ? 0
        : (resizerRef.current?.getBoundingClientRect().height ?? 10);
      setAvailableHeight(Math.max(0, Math.floor(asideHeight - headerHeight - resizerHeight)));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(aside);
    if (headerRef.current) {
      observer.observe(headerRef.current);
    }
    return () => observer.disconnect();
  }, [clustersExpanded]);

  useEffect(() => {
    if (clustersExpanded) {
      return;
    }
    const content = topContentRef.current;
    if (!content) {
      return;
    }
    const measureContent = (): void => {
      const next = Math.ceil(content.getBoundingClientRect().height);
      if (next > 0) {
        setTopContentHeight((prev) => (prev === next ? prev : next));
      }
    };
    measureContent();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measureContent);
      return () => window.removeEventListener('resize', measureContent);
    }
    const observer = new ResizeObserver(measureContent);
    observer.observe(content);
    return () => observer.disconnect();
  }, [clustersExpanded]);

  const effectiveMaxTopHeight = computeEffectiveMaxTopHeight(availableHeight, topContentHeight);
  const effectiveMinTopHeight = Math.min(MIN_SIDEBAR_TOP_PX, effectiveMaxTopHeight);
  const effectiveTopHeight =
    topHeight !== null
      ? availableHeight > 0
        ? clampSidebarTopHeightWithContent(topHeight, availableHeight, topContentHeight)
        : Math.max(MIN_SIDEBAR_TOP_PX, Math.round(topHeight))
      : null;

  useLayoutEffect(() => {
    const delta = pendingScrollDeltaRef.current;
    if (delta === 0) {
      return;
    }
    pendingScrollDeltaRef.current = 0;
    const el = topSectionRef.current;
    if (!el) {
      return;
    }
    el.scrollTop = Math.max(0, el.scrollTop + delta);
  }, [effectiveTopHeight]);

  const currentAriaValue = Math.min(
    effectiveMaxTopHeight,
    Math.max(
      effectiveMinTopHeight,
      effectiveTopHeight ??
        Math.round(topSectionRef.current?.getBoundingClientRect().height ?? MIN_SIDEBAR_TOP_PX),
    ),
  );

  const handleToggleTripMenu = (): void => {
    if (tripMenu) {
      setTripMenu(false);
      return;
    }
    const rect = tripMenuRef.current?.getBoundingClientRect();
    if (rect) {
      setTripMenuRect({ left: rect.left, top: rect.bottom + 4, width: rect.width });
    }
    setTripMenu(true);
  };

  const handleResizeReset = (): void => {
    pendingScrollDeltaRef.current = 0;
    setTopHeight(null);
  };

  const handleResizePointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    const measured = Math.round(
      topSectionRef.current?.getBoundingClientRect().height ??
        effectiveTopHeight ??
        MIN_SIDEBAR_TOP_PX,
    );
    const startHeight =
      availableHeight > 0
        ? clampSidebarTopHeightWithContent(measured, availableHeight, topContentHeight)
        : Math.max(MIN_SIDEBAR_TOP_PX, measured);
    pendingScrollDeltaRef.current = 0;
    dragResizeRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeight,
      latestHeight: startHeight,
    };
    setIsDraggingResize(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture may fail for synthetic or already-released pointers.
    }
  };

  const handleResizePointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const drag = dragResizeRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    const prev = drag.latestHeight;
    const next = clampSidebarTopHeightWithContent(
      drag.startHeight + (event.clientY - drag.startY),
      availableHeight,
      topContentHeight,
    );
    if (next !== prev) {
      pendingScrollDeltaRef.current += prev - next;
      drag.latestHeight = next;
      setTopHeight(next);
    }
  };

  const handleResizePointerEnd = (event: React.PointerEvent<HTMLDivElement>): void => {
    const drag = dragResizeRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    dragResizeRef.current = null;
    setIsDraggingResize(false);
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Pointer capture may already be released.
    }
  };

  const handleResizeKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const prev = Math.round(
      topSectionRef.current?.getBoundingClientRect().height ??
        effectiveTopHeight ??
        MIN_SIDEBAR_TOP_PX,
    );
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      handleResizeReset();
      return;
    }
    let desired: number;
    if (event.key === 'ArrowUp') {
      desired = prev - SIDEBAR_RESIZE_STEP_PX;
    } else if (event.key === 'ArrowDown') {
      desired = prev + SIDEBAR_RESIZE_STEP_PX;
    } else if (event.key === 'Home') {
      desired = effectiveMinTopHeight;
    } else if (event.key === 'End') {
      desired = effectiveMaxTopHeight;
    } else {
      return;
    }
    const next = clampSidebarTopHeightWithContent(desired, availableHeight, topContentHeight);
    event.preventDefault();
    if (next !== prev) {
      pendingScrollDeltaRef.current += prev - next;
      setTopHeight(next);
    }
  };

  const totalKm = clusters.reduce(
    (sum, cluster) => sum + (planner.routeOfCluster(cluster.key)?.totalDistanceKm ?? 0),
    0,
  );
  const corridor = settings.algorithm === ClusteringAlgorithm.CORRIDOR;
  const sectorLabel =
    sectorPresetOf(settings.sectorDeg) === 'narrow'
      ? t('settings.sectorNarrow')
      : sectorPresetOf(settings.sectorDeg) === 'balanced'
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
        : formatDayChipLabel(planner.dayFilter, activeTrip?.startDate, 'desktop', t);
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

  return (
    <aside
      ref={asideRef}
      className="flex h-full w-[380px] shrink-0 flex-col border-r border-slate-200 bg-white"
    >
      {/* ------------------------------------------------------------ header */}
      <header
        ref={headerRef}
        className="flex items-center gap-2 border-b border-slate-100 px-4 py-3"
      >
        {isGuest ? (
          <button
            type="button"
            onClick={() => navigateTo('/welcome')}
            title={t('nav.aboutApp')}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
          >
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-white shadow-sm">
              <MapIcon className="h-4 w-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-bold leading-tight text-slate-900">
                {t('common.appName')}
              </span>
              <span className="block truncate text-[10.5px] leading-tight text-slate-400">
                {t('sidebar.subtitle')}
              </span>
            </span>
          </button>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-2 text-left">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-white shadow-sm">
              <MapIcon className="h-4 w-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-bold leading-tight text-slate-900">
                {t('common.appName')}
              </span>
              <span className="block truncate text-[10.5px] leading-tight text-slate-400">
                {t('sidebar.subtitle')}
              </span>
            </span>
          </div>
        )}
        <LanguageSwitcher />
        {onReplayTour ? (
          <button
            type="button"
            onClick={onReplayTour}
            aria-label={t('tour.replayAria')}
            title={t('tour.replayTitle')}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-50 hover:text-brand-700"
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </button>
        ) : null}
        {isGuest ? (
          <button
            type="button"
            onClick={() => handlers.onOpenAuth('login')}
            aria-label={t('guest.loginAria')}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-brand-600 px-2.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-brand-700 active:scale-95"
          >
            <LogIn className="h-3.5 w-3.5" />
            <span>{t('guest.loginButton')}</span>
          </button>
        ) : (
          <div ref={userMenuRef} className="relative">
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
        )}
      </header>

      {/* ---------------------------------------------------- trip + base */}
      <div
        ref={topSectionRef}
        className={
          clustersExpanded
            ? 'hidden'
            : 'shrink-0 overflow-y-auto thin-scrollbar'
        }
        style={
          !clustersExpanded
            ? {
                height: effectiveTopHeight !== null ? `${effectiveTopHeight}px` : undefined,
                maxHeight: availableHeight > 0 ? `${effectiveMaxTopHeight}px` : undefined,
              }
            : undefined
        }
      >
        <div ref={topContentRef} className="space-y-2 px-4 py-3">
        <div className="flex items-center gap-1.5">
          <div ref={tripMenuRef} data-tour="trip-selector" className="relative min-w-0 flex-1">
            <button
              type="button"
              onClick={handleToggleTripMenu}
              aria-expanded={tripMenu}
              className="flex w-full items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-left transition hover:bg-slate-100"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-semibold text-slate-800">
                  {activeTrip?.title ?? t('sidebar.noTrips')}
                </span>
                <span className="block truncate text-[10px] text-slate-400">
                  {t('format.spotsAndClusters', {
                    spots: spots.length,
                    clusters: planner.allClusters.length,
                  })}
                </span>
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition ${tripMenu ? 'rotate-180' : ''}`}
              />
            </button>
            {tripMenu && tripMenuRect !== null && typeof document !== 'undefined'
              ? createPortal(
                  <div
                    ref={tripMenuPortalRef}
                    style={{
                      position: 'fixed',
                      left: tripMenuRect.left,
                      top: tripMenuRect.top,
                      width: tripMenuRect.width,
                      zIndex: 1050,
                    }}
                    className="max-h-72 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-xl thin-scrollbar"
                  >
                    {trips.map((trip) => (
                      <button
                        key={trip.id}
                        type="button"
                        onClick={() => {
                          planner.selectTrip(trip.id);
                          setTripMenu(false);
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
                        setTripMenu(false);
                        handlers.onOpenCreateTrip();
                      }}
                      className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs font-medium text-slate-600 transition hover:bg-slate-50"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {t('sidebar.newTrip')}
                    </button>
                    {activeTrip ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setTripMenu(false);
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
                            setTripMenu(false);
                            setDeleteOpen(true);
                          }}
                          className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs font-medium text-rose-600 transition hover:bg-rose-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          {t('sidebar.deleteTrip')}
                        </button>
                      </>
                    ) : null}
                  </div>,
                  document.body,
                )
              : null}
          </div>
          {activeTrip ? (
            <button
              type="button"
              data-tour="share-trip"
              onClick={handlers.onShareTrip}
              title={activeTrip.shareToken ? t('share.activeAria') : t('share.menuItem')}
              aria-label={activeTrip.shareToken ? t('share.activeAria') : t('share.button')}
              className="relative inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-brand-700"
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
          <button
            type="button"
            onClick={handlers.onOpenSampleTrips}
            title={t('templates.triggerTitle')}
            className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-brand-50 px-2 py-1.5 text-[11px] font-semibold text-brand-700 transition hover:bg-brand-100"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {recommendedCity
              ? t('templates.triggerButtonCity', { city: recommendedCity })
              : t('templates.triggerButton')}
          </button>
        </div>

        {activeTrip ? (
          <DepartureDatePicker
            value={activeTrip.startDate ?? null}
            onChange={(next) => void planner.updateTripStartDate(next)}
            variant="pill"
            size="desktop"
          />
        ) : null}

        {isGuest && !guestBannerDismissed ? (
          <div className="mb-2.5 rounded-xl border border-amber-200/90 bg-amber-50/90 p-2.5">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-amber-900">{t('guest.bannerTitle')}</p>
                <p className="mt-0.5 text-[11px] leading-snug text-amber-800/90">
                  {t('guest.bannerText')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGuestBannerDismissed(true)}
                aria-label={t('guest.bannerDismissAria')}
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-amber-700/70 transition hover:bg-amber-100 hover:text-amber-900"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => handlers.onOpenAuth('register')}
              className="mt-2 inline-flex w-full items-center justify-center rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-700 active:scale-[0.99]"
            >
              {t('guest.bannerCta')}
            </button>
          </div>
        ) : null}

        {activeTrip ? (
          <>
        <div data-tour="starting-point" className="rounded-xl border border-brand-100 bg-brand-50/70 px-2.5 py-2">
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

        <div data-tour="omnibox">
          <Omnibox
            client={planner.client}
            base={planner.base}
            onPick={handlers.onCreateSpotFromPick}
            onCreate={handlers.onCreateSpot}
            onError={(message) => planner.notify(message, 'error')}
            onPickOnMap={handlers.onStartMapPickFromOmnibox}
            portalDropdown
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
          variant="desktop"
        />

        <div data-tour="clustering" className="rounded-xl border border-slate-200 bg-slate-50/70 px-2.5 py-2">
          <button
            type="button"
            onClick={() => setSettingsOpen((current) => !current)}
            aria-label={t('settings.toggleAria')}
            aria-expanded={settingsOpen}
            className="flex w-full items-center gap-2 text-left"
          >
            <Settings2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span className="shrink-0 text-xs font-semibold text-slate-700">
              {t('settings.heading')}
            </span>
            {!settingsOpen ? (
              <span className="min-w-0 flex-1 truncate text-right text-[11.5px] font-medium text-slate-500">
                {settingsSummary}
              </span>
            ) : (
              <span className="min-w-0 flex-1" />
            )}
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
            <div className="mt-2">
              <ClusterSettings
                settings={settings}
                onChange={planner.setSettings}
                hasManualClusters={planner.hasManualClusters}
                onClearManualClusters={() => void planner.clearManualClusters()}
                compact
              />
            </div>
          ) : null}
        </div>
          </>
        ) : null}
        </div>
      </div>

      {!clustersExpanded && activeTrip ? (
        <div
          ref={resizerRef}
          role="separator"
          aria-orientation="horizontal"
          aria-label={t('sidebar.resizeSectionsAria')}
          aria-valuemin={effectiveMinTopHeight}
          aria-valuemax={effectiveMaxTopHeight}
          aria-valuenow={currentAriaValue}
          title={t('sidebar.resizeSectionsTitle')}
          tabIndex={0}
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={handleResizePointerEnd}
          onPointerCancel={handleResizePointerEnd}
          onLostPointerCapture={handleResizePointerEnd}
          onDoubleClick={handleResizeReset}
          onKeyDown={handleResizeKeyDown}
          className={`group relative flex h-2.5 shrink-0 cursor-row-resize touch-none select-none items-center justify-center border-y border-slate-100 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500/40 ${
            isDraggingResize ? 'bg-brand-50' : 'bg-slate-50/70 hover:bg-brand-50/70'
          }`}
        >
          <span
            aria-hidden="true"
            className={`h-1 w-10 rounded-full transition-colors ${
              isDraggingResize ? 'bg-brand-600' : 'bg-slate-300/80 group-hover:bg-brand-500'
            }`}
          />
        </div>
      ) : null}

      {/* --------------------------------------------------------- clusters */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div
        data-tour="day-itinerary"
        className="shrink-0 space-y-1.5 border-b border-slate-100 bg-white px-3 pt-2.5 pb-2"
      >
        <div className="flex items-center gap-1.5">
          <div className="min-w-0 flex-1">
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
          </div>
          <button
            type="button"
            onClick={() => setClustersExpanded((current) => !current)}
            aria-label={clustersExpanded ? t('sidebar.collapseClusters') : t('sidebar.expandClusters')}
            title={clustersExpanded ? t('sidebar.collapseClusters') : t('sidebar.expandClusters')}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            {clustersExpanded ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
        {planner.viewMode === 'days' || isDayRouteView ? (
          <div className="flex items-center justify-between gap-2 px-0.5">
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
        ) : planner.viewMode === 'clusters' ? (
          <div className="flex items-center justify-between gap-2 px-0.5">
            <p className="text-xs font-semibold text-slate-700">
              {t('sidebar.clustersHeading')}
            </p>
            <p className="text-xs font-medium tabular-nums text-slate-500">
              {t('format.clusterCount', { count: clusters.length })} · {formatKm(totalKm)}
            </p>
          </div>
        ) : null}
        <DayFilterBar
          tripDays={planner.tripDays}
          startDate={activeTrip?.startDate}
          value={planner.dayFilter}
          onChange={planner.setDayFilter}
          onDeleteDay={planner.deleteDay}
          variant="desktop"
          className="pt-0.5"
        />
      </div>
      <div
        className={`thin-scrollbar min-h-0 flex-1 overflow-y-auto px-3 py-2 ${
          clustersExpanded ? 'min-h-[220px]' : ''
        }`}
      >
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
          <div className="min-h-[220px]">
            {trips.length === 0 ? (
              <EmptyState
                icon={<MapIcon className="h-8 w-8" />}
                title={t('onboarding.emptyTitle')}
                hint={t('onboarding.emptyHint')}
                action={
                  <>
                    <button
                      type="button"
                      onClick={handlers.onOpenSampleTrips}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-700"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {t('onboarding.loadSampleCta')}
                    </button>
                    <button
                      type="button"
                      onClick={handlers.onOpenCreateTrip}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {t('onboarding.createTripCta')}
                    </button>
                  </>
                }
              />
            ) : (
              <EmptyState
                icon={<MapIcon className="h-8 w-8" />}
                title={t('sidebar.emptyTitle')}
                hint={t('sidebar.emptyHint')}
              />
            )}
          </div>
        ) : planner.viewMode === 'all' ? (
          <AllSpotsList
            planner={planner}
            variant="desktop"
            onEditSpot={handlers.onEditSpot}
            onFocusSpot={handlers.onFocusSpot}
            onStartNavigation={handlers.onStartNavigation}
          />
        ) : isDayRouteView && daysEmpty ? (
          <div className="space-y-1.5">
            <div className="space-y-2.5 rounded-2xl border border-brand-200 bg-white p-3 shadow-sm">
              <div className="flex items-center gap-2">
                <DayCalendarBadge dayNumber={1} color={dayColorForNumber(1)} />
                <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-slate-900">
                  {formatDayChipLabel(1, activeTrip?.startDate, 'desktop', t)}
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
                className="inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-xl bg-brand-600 px-3 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-brand-700"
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
                          onClick={() => void planner.assignClusterToDay(geoCluster.key, 1, 'all')}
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
                index === 0 && !(parsed === 'unscheduled' && planner.tripDays.days.length > 0);
              return (
                <div key={cluster.key} data-tour={index === 0 ? 'cluster-list' : undefined}>
                  <ClusterCard
                    planner={planner}
                    cluster={cluster}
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
      </div>
      </div>

      <DaySpotPickerModal
        open={dayPickerDay !== null}
        dayNumber={dayPickerDay ?? 1}
        startDate={activeTrip?.startDate ?? null}
        geoClusters={planner.fullGeoClusters}
        spotById={planner.spotById}
        effectiveSpotDays={planner.effectiveSpotDays}
        variant="desktop"
        onSave={planner.assignSpotsToDay}
        onClose={() => setDayPickerDay(null)}
      />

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

      <AccountModal open={accountOpen} onClose={() => setAccountOpen(false)} />
    </aside>
  );
}

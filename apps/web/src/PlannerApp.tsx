import 'maplibre-gl/dist/maplibre-gl.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  getSampleTripTemplate,
  recommendSampleTrip,
  type GeoPoint,
  type SampleTripTemplateId,
  type Spot,
} from '@travel-planner/shared';
import { useAuth } from './contexts/AuthContext';
import { translateMessage } from './i18n';
import { useTripPlanner } from './hooks/useTripPlanner';
import { useLiveGpsTracking } from './hooks/useLiveGpsTracking';
import { useTripRunner } from './hooks/useTripRunner';
import { AuthModal } from './components/AuthModal';
import { LandingPage } from './components/LandingPage';
import { MapView, type MapFocusCluster, type MapFocusSpot } from './components/MapView';
import { MobileLayout } from './components/MobileLayout';
import { SampleTripsModal } from './components/SampleTripsModal';
import { ShareTripModal } from './components/ShareTripModal';
import { TripSidebar } from './components/TripSidebar';
import { SpotModal, type SpotModalMode } from './components/SpotModal';
import { CreateTripModal } from './components/CreateTripModal';
import { EditTripModal } from './components/EditTripModal';
import { ToastBanner, Spinner } from './components/common';
import { WelcomeChoiceModal } from './components/WelcomeChoiceModal';
import { SpotlightTour } from './components/SpotlightTour';
import type { PlannerHandlers } from './components/planHandlers';
import type { OmniboxPick } from './components/Omnibox';
import { describeApiError } from './lib/api';
import { requestCurrentLocation } from './lib/geolocation';
import { GUEST_MAX_TRIPS, countDirtyGuestTrips } from './lib/guestStore';
import {
  TOUR_STEPS,
  hasCompletedTour,
  markTourCompleted,
  type TourStep,
} from './lib/onboardingTour';
import { PENDING_CLONE_STORAGE_KEY, consumePendingCloneToken, readOneShotQueryParam } from './lib/routes';

const DESKTOP_QUERY = '(min-width: 768px)';
const TOAST_TIMEOUT_MS = 4_000;

export type MapPickTarget =
  | 'omnibox'
  | 'spotModal'
  | 'createTripBase'
  | 'createTripSpot'
  | 'editTripBase'
  | 'editTripSpot';

export interface MapPickSession {
  target: MapPickTarget;
  initialName?: string;
}

export interface PickedMapLocation {
  seq: number;
  target: MapPickTarget;
  point: GeoPoint;
  initialName?: string;
}

interface ModalState {
  open: boolean;
  mode: SpotModalMode;
  spot: Spot | null;
  point: { lat: number; lng: number } | null;
  name: string | null;
  address: string | null;
  openingHours: string | null;
  isCustomName: boolean;
}

const CLOSED_MODAL: ModalState = {
  open: false,
  mode: 'create',
  spot: null,
  point: null,
  name: null,
  address: null,
  openingHours: null,
  isCustomName: true,
};

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState<boolean>(() =>
    typeof window === 'undefined' ? true : window.matchMedia(query).matches,
  );

  useEffect(() => {
    const media = window.matchMedia(query);
    const onChange = (event: MediaQueryListEvent): void => setMatches(event.matches);
    setMatches(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [query]);

  return matches;
}

export function PlannerApp(): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const { status, isGuest, oauthModalError } = useAuth();
  const isDesktop = useMediaQuery(DESKTOP_QUERY);

  const [modal, setModal] = useState<ModalState>(CLOSED_MODAL);
  const [createTripOpen, setCreateTripOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<'map' | 'list'>('map');
  const [mobileSheetOpen, setMobileSheetOpen] = useState(true);
  const [mobileClusterOpen, setMobileClusterOpen] = useState(false);
  const [mobileMapFullscreen, setMobileMapFullscreen] = useState(false);
  const [selectedClusterKey, setSelectedClusterKey] = useState<string | null>(null);
  const [focusCluster, setFocusCluster] = useState<MapFocusCluster | null>(null);
  const [highlightedClusterKey, setHighlightedClusterKey] = useState<string | null>(null);
  const [focusSpot, setFocusSpot] = useState<MapFocusSpot | null>(null);
  const [selectedSpotId, setSelectedSpotId] = useState<string | null>(null);
  const [editingTripId, setEditingTripId] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mapPickSession, setMapPickSession] = useState<MapPickSession | null>(null);
  const [pickedLocation, setPickedLocation] = useState<PickedMapLocation | null>(null);
  const [sampleTripsOpen, setSampleTripsOpen] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [welcomeChoiceOpen, setWelcomeChoiceOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const [pendingOAuthCloneRunning, setPendingOAuthCloneRunning] = useState(false);
  const [authModal, setAuthModal] = useState<{
    open: boolean;
    mode: 'login' | 'register';
    initialForgot: boolean;
    reason: 'default' | 'limit';
  }>({ open: false, mode: 'login', initialForgot: false, reason: 'default' });
  const [authViewForgot, setAuthViewForgot] = useState(false);
  const focusSeqRef = useRef(0);
  const pickSeqRef = useRef(0);
  const pendingAuthRef = useRef<'login' | 'register' | 'forgot' | null | undefined>(undefined);
  const pendingTemplateRef = useRef<SampleTripTemplateId | null | undefined>(undefined);
  const templateHandledRef = useRef(false);
  const pendingTripIdRef = useRef<string | null | undefined>(undefined);
  const pendingClonedFlagRef = useRef<string | null | undefined>(undefined);
  const pendingClonedHandledRef = useRef(false);
  const pendingOAuthCloneHandledRef = useRef(false);
  const welcomeCheckedForStatusRef = useRef<string | null>(null);
  const tourAutoCheckedRef = useRef(false);
  const preNavSidebarCollapsedRef = useRef<boolean | null>(null);
  const prevRunnerVisibleRef = useRef(false);
  const sidebarCollapsedRef = useRef(sidebarCollapsed);
  sidebarCollapsedRef.current = sidebarCollapsed;

  const closeModal = useCallback(() => setModal(CLOSED_MODAL), []);

  const openAuthModal = useCallback(
    (
      mode: 'login' | 'register' = 'login',
      reason: 'default' | 'limit' = 'default',
      initialForgot = false,
    ) => {
      setWelcomeChoiceOpen(false);
      setCreateTripOpen(false);
      setSampleTripsOpen(false);
      setAuthModal({ open: true, mode, initialForgot, reason });
    },
    [],
  );

  const planner = useTripPlanner({ onGuestLimitReached: () => openAuthModal('register', 'limit') });

  const gps = useLiveGpsTracking({
    onError: (code) => planner.notify(translateMessage(code), 'error'),
  });
  const userLocation = gps.location;
  const setSeedLocation = gps.setSeedLocation;
  const tripRunner = useTripRunner(planner, gps);
  const runnerVisible = tripRunner.status !== 'idle';

  useEffect(() => {
    const wasVisible = prevRunnerVisibleRef.current;
    prevRunnerVisibleRef.current = runnerVisible;
    if (!wasVisible && runnerVisible) {
      if (isDesktop) {
        preNavSidebarCollapsedRef.current = sidebarCollapsedRef.current;
        setSidebarCollapsed(true);
      }
      return;
    }
    if (wasVisible && !runnerVisible) {
      if (preNavSidebarCollapsedRef.current !== null) {
        setSidebarCollapsed(preNavSidebarCollapsedRef.current);
        preNavSidebarCollapsedRef.current = null;
      }
    }
  }, [runnerVisible, isDesktop]);

  const editingTrip = planner.trips.find((trip) => trip.id === editingTripId) ?? null;
  const anyModalOpen =
    welcomeChoiceOpen ||
    createTripOpen ||
    sampleTripsOpen ||
    shareModalOpen ||
    authModal.open ||
    modal.open ||
    editingTrip !== null ||
    mapPickSession !== null;

  useEffect(() => {
    if (pendingAuthRef.current === undefined) {
      const value = readOneShotQueryParam('auth');
      pendingAuthRef.current =
        value === 'login' || value === 'register' || value === 'forgot' ? value : null;
    }
    const mode = pendingAuthRef.current;
    if (mode === null || mode === undefined) {
      return;
    }
    if (mode === 'forgot') {
      if (isGuest) {
        pendingAuthRef.current = null;
        openAuthModal('login', 'default', true);
      } else if (status === 'anonymous') {
        pendingAuthRef.current = null;
        setAuthViewForgot(true);
      }
      return;
    }
    if (isGuest) {
      pendingAuthRef.current = null;
      openAuthModal(mode, 'default');
    }
  }, [isGuest, openAuthModal, status]);

  useEffect(() => {
    if (pendingTemplateRef.current === undefined) {
      const value = readOneShotQueryParam('template');
      pendingTemplateRef.current = value === null ? null : getSampleTripTemplate(value)?.id ?? null;
    }
    if (templateHandledRef.current) {
      return;
    }
    if (status === 'loading' || status === 'anonymous' || planner.loading || !planner.loaded) {
      return;
    }
    const templateId = pendingTemplateRef.current;
    if (templateId === null || templateId === undefined) {
      return;
    }
    const template = getSampleTripTemplate(templateId);
    if (template === null) {
      return;
    }
    templateHandledRef.current = true;
    const normalizedTitle = template.title.trim().toLowerCase();
    const normalizedTitleEn = template.titleEn.trim().toLowerCase();
    const match = planner.trips.find((trip) => {
      const title = trip.title.trim().toLowerCase();
      return title === normalizedTitle || title === normalizedTitleEn;
    });
    if (match) {
      planner.selectTrip(match.id);
    } else {
      void planner.seedTemplate(template.id);
    }
  }, [status, planner]);

  useEffect(() => {
    if (pendingTripIdRef.current === undefined) {
      pendingTripIdRef.current = readOneShotQueryParam('trip');
    }
    if (pendingClonedFlagRef.current === undefined) {
      pendingClonedFlagRef.current = readOneShotQueryParam('cloned');
    }
    if (!planner.loaded || pendingClonedHandledRef.current) {
      return;
    }
    const targetId = pendingTripIdRef.current;
    if (!targetId) {
      return;
    }
    pendingClonedHandledRef.current = true;
    if (planner.trips.some((trip) => trip.id === targetId)) {
      planner.selectTrip(targetId);
    }
    if (pendingClonedFlagRef.current === '1') {
      planner.notify(t(isGuest ? 'share.clonedGuestToast' : 'share.clonedToast'), 'success');
    }
  }, [isGuest, planner, t]);

  useEffect(() => {
    if (status !== 'authenticated' || pendingOAuthCloneHandledRef.current) {
      return;
    }
    const token = consumePendingCloneToken();
    if (!token) {
      return;
    }
    pendingOAuthCloneHandledRef.current = true;
    setPendingOAuthCloneRunning(true);
    void (async () => {
      try {
        const cloned = await planner.client.cloneSharedTrip(token);
        await planner.reload(cloned.id);
        planner.notify(t('share.clonedToast'), 'success');
      } catch (caught) {
        planner.notify(describeApiError(caught), 'error');
      } finally {
        setPendingOAuthCloneRunning(false);
      }
    })();
  }, [status, planner, t]);

  useEffect(() => {
    if (planner.trips.length > 0) {
      setWelcomeChoiceOpen(false);
    }
  }, [planner.trips.length]);

  useEffect(() => {
    if (status !== 'guest' && status !== 'authenticated') {
      return;
    }
    if (!planner.loaded || planner.loading || pendingOAuthCloneRunning) {
      return;
    }
    if (welcomeCheckedForStatusRef.current === status) {
      return;
    }
    welcomeCheckedForStatusRef.current = status;

    let hasPendingCloneToken = false;
    try {
      const raw = window.sessionStorage.getItem(PENDING_CLONE_STORAGE_KEY);
      hasPendingCloneToken = typeof raw === 'string' && raw.length > 0;
    } catch {
      hasPendingCloneToken = false;
    }

    if (
      planner.trips.length === 0 &&
      pendingTemplateRef.current == null &&
      !pendingTripIdRef.current &&
      !hasPendingCloneToken &&
      !createTripOpen &&
      !sampleTripsOpen &&
      !authModal.open &&
      mapPickSession === null
    ) {
      setWelcomeChoiceOpen(true);
    }
  }, [
    status,
    planner.loaded,
    planner.loading,
    planner.trips.length,
    pendingOAuthCloneRunning,
    createTripOpen,
    sampleTripsOpen,
    authModal.open,
    mapPickSession,
  ]);

  useEffect(() => {
    if (status !== 'guest' && status !== 'authenticated') {
      return;
    }
    if (!planner.loaded || planner.loading || pendingOAuthCloneRunning) {
      return;
    }
    if (tourAutoCheckedRef.current) {
      return;
    }
    if (hasCompletedTour()) {
      tourAutoCheckedRef.current = true;
      return;
    }
    if (planner.trips.length === 0 || anyModalOpen) {
      return;
    }
    tourAutoCheckedRef.current = true;
    setTourOpen(true);
  }, [
    status,
    planner.loaded,
    planner.loading,
    planner.trips.length,
    pendingOAuthCloneRunning,
    anyModalOpen,
  ]);

  useEffect(() => {
    if (tourOpen && anyModalOpen) {
      setTourOpen(false);
    }
  }, [tourOpen, anyModalOpen]);

  useEffect(() => {
    if (isGuest && oauthModalError) {
      openAuthModal('login', 'default');
    }
  }, [isGuest, oauthModalError, openAuthModal]);

  const handleFocusSpot = useCallback((spotId: string) => {
    focusSeqRef.current += 1;
    setFocusSpot({ spotId, seq: focusSeqRef.current });
  }, []);

  const handleSelectSpotFromMap = useCallback((spotId: string, clusterKey: string) => {
    setSelectedSpotId(spotId);
    setSelectedClusterKey(clusterKey);
    setHighlightedClusterKey(clusterKey);
    setFocusCluster(null);
  }, []);

  const handleClearSpotIfSelected = useCallback((spotId: string) => {
    setSelectedSpotId((current) => (current === spotId ? null : current));
  }, []);

  const handleConfirmMapPick = useCallback(
    (point: GeoPoint) => {
      const session = mapPickSession;
      setMapPickSession(null);
      if (!session) {
        return;
      }
      if (session.target === 'omnibox') {
        setModal({
          open: true,
          mode: 'create',
          spot: null,
          point: { lat: point.lat, lng: point.lng },
          name: session.initialName ?? null,
          address: null,
          openingHours: null,
          isCustomName: true,
        });
        return;
      }
      pickSeqRef.current += 1;
      setPickedLocation({
        seq: pickSeqRef.current,
        target: session.target,
        point,
        initialName: session.initialName,
      });
    },
    [mapPickSession],
  );

  const startMapPick = useCallback(
    (target: MapPickTarget, initialName?: string) => {
      if (tripRunner.status !== 'idle') {
        tripRunner.stop();
      }
      const trimmed = initialName?.trim();
      setMapPickSession({ target, ...(trimmed ? { initialName: trimmed } : {}) });
      setMobileSheetOpen(false);
      setMobileClusterOpen(false);
      setMobileTab('map');
      setMobileMapFullscreen(false);
    },
    [tripRunner.status, tripRunner.stop],
  );

  const handleMobileFullscreenChange = useCallback((next: boolean) => {
    setMobileMapFullscreen(next);
    if (next) {
      setMobileClusterOpen(false);
    }
  }, []);

  const handleCancelMapPick = useCallback(() => {
    setMapPickSession(null);
  }, []);

  const { toast, dismissToast } = planner;

  useEffect(() => {
    if (!toast) {
      return;
    }
    const timer = window.setTimeout(() => dismissToast(), TOAST_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [toast, dismissToast]);

  useEffect(() => {
    const key = planner.lastMutatedSpot?.clusterKey ?? null;
    if (key !== null) {
      setSelectedClusterKey(key);
    }
  }, [planner.lastMutatedSpot]);

  useEffect(() => {
    if (isDesktop) {
      setMobileTab('map');
      setMobileClusterOpen(false);
      setMobileMapFullscreen(false);
    }
  }, [isDesktop]);

  useEffect(() => {
    if (mobileTab !== 'map') {
      setMobileClusterOpen(false);
      setMobileMapFullscreen(false);
    }
  }, [mobileTab]);

  // Never trigger a permission prompt on load: only read the current geolocation
  // permission state and silently resolve the position when it is already granted.
  useEffect(() => {
    if (status !== 'authenticated' && status !== 'guest') {
      return;
    }
    const permissions = navigator.permissions;
    if (!permissions?.query) {
      return;
    }
    let cancelled = false;
    permissions
      .query({ name: 'geolocation' as PermissionName })
      .then((result) => {
        if (cancelled || result.state !== 'granted') {
          return;
        }
        requestCurrentLocation()
          .then((location) => {
            if (!cancelled) {
              setSeedLocation(location);
            }
          })
          .catch(() => {
            // Ignore quietly — the user can still opt in via the explicit buttons.
          });
      })
      .catch(() => {
        // Ignore quietly — some browsers throw for the geolocation permission query.
      });
    return () => {
      cancelled = true;
    };
  }, [status, setSeedLocation]);

  useEffect(() => {
    if (status === 'authenticated') {
      setAuthModal((current) => (current.open ? { ...current, open: false } : current));
    }
  }, [status]);

  const recommendedTemplate = useMemo(
    () => (userLocation ? recommendSampleTrip(userLocation) : null),
    [userLocation],
  );

  const handlePrepareTourStep = useCallback(
    (step: TourStep) => {
      if (isDesktop) {
        setSidebarCollapsed(false);
        return;
      }
      setMobileMapFullscreen(false);
      if (step.mobileTab) {
        setMobileTab(step.mobileTab);
      }
      if (step.mobileTab === 'map') {
        setMobileClusterOpen(false);
        setMobileSheetOpen(false);
      }
    },
    [isDesktop],
  );

  const handleCompleteTour = useCallback(() => {
    markTourCompleted();
    setTourOpen(false);
  }, []);

  const handleSkipTour = useCallback(() => {
    markTourCompleted();
    setTourOpen(false);
  }, []);

  const handleReplayTour = useCallback(() => {
    setSidebarCollapsed(false);
    setMobileMapFullscreen(false);
    setTourOpen(true);
  }, []);

  const startRunnerSpot = tripRunner.startSpot;

  const handlers = useMemo<PlannerHandlers>(
    () => ({
      onEditSpot: (spot) =>
        setModal({
          open: true,
          mode: 'edit',
          spot,
          point: null,
          name: null,
          address: spot.address ?? null,
          openingHours: spot.openingHours ?? null,
          isCustomName: spot.isCustomName === true,
        }),
      onCreateSpot: () =>
        setModal({
          open: true,
          mode: 'create',
          spot: null,
          point: null,
          name: null,
          address: null,
          openingHours: null,
          isCustomName: true,
        }),
      onCreateSpotFromPick: (pick: OmniboxPick) =>
        setModal({
          open: true,
          mode: 'create',
          spot: null,
          point: { lat: pick.lat, lng: pick.lng },
          name: pick.name,
          address: pick.address ?? null,
          openingHours: pick.openingHours ?? null,
          isCustomName: pick.isCustomName,
        }),
      onEditBase: () =>
        setModal({
          open: true,
          mode: 'base',
          spot: null,
          point: null,
          name: null,
          address: null,
          openingHours: null,
          isCustomName: true,
        }),
      onOpenMaps: (url, warnings) => {
        window.open(url, '_blank', 'noopener,noreferrer');
        if (warnings.length > 0) {
          planner.notify(warnings.map((warning) => translateMessage(warning)).join(' '), 'info');
        }
      },
      onFocusCluster: (clusterKey) => {
        focusSeqRef.current += 1;
        setFocusSpot(null);
        setSelectedSpotId(null);
        setSelectedClusterKey(clusterKey);
        setFocusCluster({ clusterKey, seq: focusSeqRef.current });
        setHighlightedClusterKey(clusterKey);
      },
      onFocusSpot: (spotId) => {
        const owner = planner.clusters.find((candidate) => candidate.spotIds.includes(spotId));
        if (owner) {
          setSelectedClusterKey(owner.key);
          setHighlightedClusterKey(owner.key);
        }
        setFocusCluster(null);
        setSelectedSpotId(spotId);
        handleFocusSpot(spotId);
        setMobileSheetOpen(false);
        setMobileTab('map');
      },
      onOpenCreateTrip: () => {
        if (isGuest && planner.trips.length >= GUEST_MAX_TRIPS) {
          openAuthModal('register', 'limit');
          return;
        }
        setCreateTripOpen(true);
      },
      onOpenSampleTrips: () => setSampleTripsOpen(true),
      onOpenAuth: openAuthModal,
      onEditTrip: (trip) => setEditingTripId(trip.id),
      onShareTrip: () => setShareModalOpen(true),
      onStartMapPickFromOmnibox: (initialName) => startMapPick('omnibox', initialName),
      onStartNavigation: (spot, clusterKey) => {
        setSelectedSpotId(null);
        setFocusSpot(null);
        setFocusCluster(null);
        setMobileSheetOpen(false);
        setMobileClusterOpen(false);
        if (!isDesktop) {
          setMobileTab('map');
        }
        startRunnerSpot(spot, clusterKey);
      },
    }),
    [planner, handleFocusSpot, startMapPick, isGuest, openAuthModal, isDesktop, startRunnerSpot],
  );

  const clearClusterFocus = useCallback(() => {
    setSelectedSpotId(null);
    setFocusSpot(null);
    setHighlightedClusterKey(null);
    setFocusCluster(null);
  }, []);

  useEffect(() => {
    setHighlightedClusterKey(null);
    setFocusCluster(null);
    setFocusSpot(null);
    setSelectedSpotId(null);
  }, [planner.activeTripId]);

  useEffect(() => {
    setHighlightedClusterKey(null);
    setFocusCluster(null);
    setFocusSpot(null);
    setSelectedSpotId(null);
    setSelectedClusterKey(null);
  }, [planner.viewMode, planner.dayFilter]);

  useEffect(() => {
    if (selectedSpotId !== null && !planner.visibleSpots.some((spot) => spot.id === selectedSpotId)) {
      setSelectedSpotId(null);
      setFocusSpot(null);
    }
  }, [planner.visibleSpots, selectedSpotId]);

  const recommendedCity =
    recommendedTemplate?.isLocal
      ? i18n.language === 'en'
        ? recommendedTemplate.template.cityEn
        : recommendedTemplate.template.city
      : null;

  if (status === 'loading') {
    return (
      <div className="flex h-full items-center justify-center bg-slate-950 text-white">
        <span className="inline-flex items-center gap-2 text-sm font-medium text-white/70">
          <Spinner className="h-4 w-4" /> {t('auth.restoringSession')}
        </span>
      </div>
    );
  }

  if (status === 'anonymous') {
    return <LandingPage initialAuthOpen initialAuthForgot={authViewForgot} />;
  }

  const mapPickMode: 'spot' | 'base' | null = mapPickSession
    ? mapPickSession.target === 'createTripBase' ||
      mapPickSession.target === 'editTripBase' ||
      (mapPickSession.target === 'spotModal' && modal.mode === 'base')
      ? 'base'
      : 'spot'
    : null;

  const isMobileFullscreen = !isDesktop && mobileTab === 'map' && mobileMapFullscreen;

  const map = (
    <MapView
      planner={planner}
      onEditSpot={handlers.onEditSpot}
      onSelectCluster={(clusterKey) => setSelectedClusterKey(clusterKey)}
      onClearFocusCluster={clearClusterFocus}
      focusCluster={focusCluster}
      highlightedClusterKey={highlightedClusterKey}
      focusSpot={focusSpot}
      selectedSpotId={selectedSpotId}
      onSelectSpot={handleSelectSpotFromMap}
      onClearSpotIfSelected={handleClearSpotIfSelected}
      pickMode={mapPickMode}
      onConfirmPick={handleConfirmMapPick}
      onCancelPick={handleCancelMapPick}
      showMobileClusterToggle={!isDesktop && mobileTab === 'map'}
      mobileClusterOpen={mobileClusterOpen}
      onToggleMobileCluster={() => setMobileClusterOpen((value) => !value)}
      showMobileFullscreenToggle={!isDesktop && mobileTab === 'map' && mapPickMode === null}
      mobileFullscreen={isMobileFullscreen}
      onToggleMobileFullscreen={() => handleMobileFullscreenChange(!mobileMapFullscreen)}
      hideBottomControls={
        !isDesktop &&
        mobileTab === 'map' &&
        ((!isMobileFullscreen && mobileSheetOpen) || mobileClusterOpen || mapPickSession !== null)
      }
      mobileBottomInset={!isDesktop && (!isMobileFullscreen || tripRunner.status !== 'idle')}
      mobileSheetOpen={!isDesktop && mobileTab === 'map' && mobileSheetOpen && !isMobileFullscreen}
      userLocation={userLocation}
      onUserLocationChange={setSeedLocation}
      gpsMode={gps.mode}
      gpsRecenterSeq={gps.recenterSeq}
      onToggleGps={gps.toggleGpsButton}
      onReleaseFollow={gps.releaseFollow}
      tripRunner={tripRunner}
      onStartNavigation={handlers.onStartNavigation}
    />
  );

  return (
    <div className="h-full bg-slate-100">
      {isDesktop ? (
        <div className="flex h-full">
          <div
            aria-hidden={sidebarCollapsed}
            className={`shrink-0 overflow-hidden transition-[width] duration-200 ease-out ${
              sidebarCollapsed ? 'w-0' : 'w-[380px]'
            }`}
          >
            <TripSidebar
              planner={planner}
              handlers={handlers}
              highlightedClusterKey={highlightedClusterKey}
              recommendedCity={recommendedCity}
              onReplayTour={handleReplayTour}
            />
          </div>
          <main className="relative min-w-0 flex-1">
            {map}
            <button
              type="button"
              onClick={() => setSidebarCollapsed((value) => !value)}
              aria-expanded={!sidebarCollapsed}
              aria-label={
                sidebarCollapsed ? t('sidebar.expandPanel') : t('sidebar.collapsePanel')
              }
              title={sidebarCollapsed ? t('sidebar.expandPanel') : t('sidebar.collapsePanel')}
              className="absolute left-0 top-1/2 z-[1000] flex h-12 w-6 -translate-y-1/2 items-center justify-center rounded-r-xl bg-white/95 text-slate-600 shadow-lg ring-1 ring-slate-900/10 backdrop-blur transition hover:bg-white hover:text-slate-900"
            >
              {sidebarCollapsed ? (
                <ChevronRight className="h-4 w-4" />
              ) : (
                <ChevronLeft className="h-4 w-4" />
              )}
            </button>
          </main>
        </div>
      ) : (
        <MobileLayout
          planner={planner}
          handlers={handlers}
          activeTab={mobileTab}
          onTabChange={setMobileTab}
          selectedClusterKey={selectedClusterKey}
          onSelectCluster={setSelectedClusterKey}
          sheetOpen={mobileSheetOpen}
          onSheetOpenChange={setMobileSheetOpen}
          clusterDrawerOpen={mobileClusterOpen}
          onClusterDrawerOpenChange={setMobileClusterOpen}
          highlightedClusterKey={highlightedClusterKey}
          recommendedCity={recommendedCity}
          mapFullscreen={mobileMapFullscreen}
          tripRunner={tripRunner}
          map={map}
          onReplayTour={handleReplayTour}
        />
      )}

      {planner.error ? (
        <div className="pointer-events-none fixed inset-x-0 top-0 z-[1200] flex justify-center px-4 pt-3">
          <p className="pointer-events-auto inline-flex items-center gap-1.5 rounded-xl bg-rose-600/95 px-3 py-1.5 text-xs font-semibold text-white shadow-lg">
            <AlertTriangle className="h-3.5 w-3.5" />
            {planner.error}
          </p>
        </div>
      ) : null}

      <ToastBanner toast={planner.toast} onDismiss={planner.dismissToast} />

      <SpotModal
        open={modal.open}
        mode={modal.mode}
        client={planner.client}
        spot={modal.spot}
        baseName={planner.activeTrip?.baseName ?? null}
        base={planner.base}
        initialPoint={modal.point}
        initialName={modal.name}
        initialAddress={modal.address}
        initialOpeningHours={modal.openingHours}
        initialIsCustomName={modal.isCustomName}
        layout={isDesktop ? 'desktop' : 'mobile'}
        onClose={closeModal}
        onCreate={planner.createSpot}
        onUpdate={planner.updateSpotById}
        onSaveBase={planner.updateBase}
        onDelete={planner.deleteSpotById}
        previewCluster={planner.previewClusterForSpot}
        minimized={mapPickSession?.target === 'spotModal'}
        pickedLocation={pickedLocation?.target === 'spotModal' ? pickedLocation : null}
        onPickOnMap={(query) => startMapPick('spotModal', query)}
        existingSpots={planner.spots}
        days={planner.tripDays.days}
        startDate={planner.activeTrip?.startDate ?? null}
        initialDayNumber={
          modal.spot
            ? (planner.effectiveSpotDays.get(modal.spot.id) ?? modal.spot.dayNumber ?? null)
            : null
        }
        onAddDay={planner.addDay}
        onFocusExistingSpot={(spotId) => {
          closeModal();
          handlers.onFocusSpot(spotId);
        }}
      />

      <CreateTripModal
        open={createTripOpen}
        client={planner.client}
        onClose={() => setCreateTripOpen(false)}
        onCreate={planner.createTrip}
        onCreated={(trip) => {
          setCreateTripOpen(false);
          planner.selectTrip(trip.id);
        }}
        layout={isDesktop ? 'desktop' : 'mobile'}
        minimized={
          mapPickSession?.target === 'createTripBase' ||
          mapPickSession?.target === 'createTripSpot'
        }
        pickedLocation={
          pickedLocation &&
          (pickedLocation.target === 'createTripBase' ||
            pickedLocation.target === 'createTripSpot')
            ? pickedLocation
            : null
        }
        onPickBaseOnMap={(query) => startMapPick('createTripBase', query)}
        onPickSpotOnMap={(query) => startMapPick('createTripSpot', query)}
      />

      <EditTripModal
        open={editingTrip !== null}
        trip={editingTrip}
        client={planner.client}
        onClose={() => setEditingTripId(null)}
        onSave={planner.updateTrip}
        minimized={
          mapPickSession?.target === 'editTripBase' ||
          mapPickSession?.target === 'editTripSpot'
        }
        pickedLocation={
          pickedLocation &&
          (pickedLocation.target === 'editTripBase' || pickedLocation.target === 'editTripSpot')
            ? pickedLocation
            : null
        }
        onPickBaseOnMap={(query) => startMapPick('editTripBase', query)}
        onPickSpotOnMap={(query) => startMapPick('editTripSpot', query)}
      />

      <SampleTripsModal
        open={sampleTripsOpen}
        layout={isDesktop ? 'desktop' : 'mobile'}
        userLocation={userLocation}
        onUserLocationChange={setSeedLocation}
        busy={planner.saving}
        onSelectTemplate={async (id) => {
          await planner.seedTemplate(id);
          setSampleTripsOpen(false);
        }}
        onNotify={planner.notify}
        onClose={() => setSampleTripsOpen(false)}
      />

      <ShareTripModal
        open={shareModalOpen}
        trip={planner.activeTrip}
        spotsCount={planner.spots.length}
        clustersCount={planner.allClusters.length}
        isGuest={isGuest}
        onUpdateShare={planner.updateTripShare}
        onOpenAuth={openAuthModal}
        onClose={() => setShareModalOpen(false)}
      />

      <WelcomeChoiceModal
        open={welcomeChoiceOpen}
        onLoadSample={() => {
          setWelcomeChoiceOpen(false);
          setSampleTripsOpen(true);
        }}
        onCreateTrip={() => {
          setWelcomeChoiceOpen(false);
          setCreateTripOpen(true);
        }}
        onClose={() => setWelcomeChoiceOpen(false)}
      />

      <AuthModal
        open={authModal.open}
        initialMode={authModal.mode}
        initialForgot={authModal.initialForgot}
        reason={authModal.reason}
        dirtyTripCount={authModal.open && isGuest ? countDirtyGuestTrips() : 0}
        onClose={() =>
          setAuthModal((current) => ({ ...current, open: false, initialForgot: false }))
        }
      />

      <SpotlightTour
        open={tourOpen}
        steps={TOUR_STEPS}
        onPrepareStep={handlePrepareTourStep}
        onComplete={handleCompleteTour}
        onSkip={handleSkipTour}
      />
    </div>
  );
}

export default PlannerApp;

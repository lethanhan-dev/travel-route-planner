import type { RoutePlan, Spot } from '@travel-planner/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  buildLiveGoogleMapsUrl,
  estimateRemainingMetrics,
  findNextUnvisitedSpot,
  resolveNavigationHeading,
  resolveNextManeuver,
  shouldReroute,
  type ActiveManeuver,
} from '../lib/liveNavigation';
import { createScreenWakeLock } from '../lib/wakeLock';
import type { GpsTrackingMode, LiveGpsTracking } from './useLiveGpsTracking';
import type { TripPlanner } from './useTripPlanner';

export type TripRunnerStatus = 'idle' | 'active' | 'completed';
export type NavCameraMode = 'follow3d' | 'overview2d';
export type NavOrientation = 'heading' | 'north';

export interface TripRunnerController {
  status: TripRunnerStatus;
  clusterKey: string | null;
  clusterName: string | null;
  clusterSpots: readonly Spot[];
  activeSpot: Spot | null;
  spotIndex: number;
  clusterSpotCount: number;
  route: RoutePlan | null;
  routeLoading: boolean;
  routeFailed: boolean;
  remainingKm: number | null;
  remainingMin: number | null;
  isEstimated: boolean;
  googleMapsUrl: string | null;
  completedCount: number;
  signalLost: boolean;
  gpsMode: GpsTrackingMode;
  navCameraMode: NavCameraMode;
  navOrientation: NavOrientation;
  nextManeuver: ActiveManeuver | null;
  headingDeg: number | null;
  startSpot: (spot: Spot, clusterKey: string) => void;
  selectSpot: (spot: Spot) => void;
  markArrived: () => Promise<void>;
  stop: () => void;
  toggleCameraMode: () => void;
  toggleOrientation: () => void;
  recenter: () => void;
}

type RunnerState =
  | { status: 'idle' }
  | {
      status: 'active';
      tripId: string | null;
      clusterKey: string;
      spotId: string;
      route: RoutePlan | null;
      routeLoading: boolean;
      routeFailed: boolean;
    }
  | {
      status: 'completed';
      tripId: string | null;
      clusterKey: string;
      completedCount: number;
    };

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

export function useTripRunner(planner: TripPlanner, gps: LiveGpsTracking): TripRunnerController {
  const [state, setState] = useState<RunnerState>({ status: 'idle' });
  const [navCameraMode, setNavCameraMode] = useState<NavCameraMode>('follow3d');
  const [navOrientation, setNavOrientation] = useState<NavOrientation>('heading');
  const wakeLockRef = useRef(createScreenWakeLock());
  const lastRerouteAtRef = useRef(0);
  const routeSeqRef = useRef(0);
  const routeAbortRef = useRef<AbortController | null>(null);

  const abortInFlightRoute = useCallback(() => {
    routeAbortRef.current?.abort();
    routeAbortRef.current = null;
    routeSeqRef.current += 1;
  }, []);

  const clusterKey = state.status === 'idle' ? null : state.clusterKey;
  const cluster =
    clusterKey === null
      ? null
      : (planner.allClusters.find((candidate) => candidate.key === clusterKey) ??
        planner.allDayClusters.find((candidate) => candidate.key === clusterKey) ??
        planner.allGeoClusters.find((candidate) => candidate.key === clusterKey) ??
        null);
  const orderedSpots = cluster ? planner.orderedSpots(cluster) : [];
  const activeSpot =
    state.status === 'active' ? (planner.spotById.get(state.spotId) ?? null) : null;
  const spotIndexRaw = activeSpot
    ? orderedSpots.findIndex((spot) => spot.id === activeSpot.id)
    : -1;
  const spotIndex = spotIndexRaw >= 0 ? spotIndexRaw + 1 : 1;
  const route = state.status === 'active' ? state.route : null;
  const routeLoading = state.status === 'active' ? state.routeLoading : false;
  const routeFailed = state.status === 'active' ? state.routeFailed : false;
  const completedCount = state.status === 'completed' ? state.completedCount : 0;
  const clusterName = cluster?.name ?? null;
  const clusterSpots = orderedSpots;

  const activeTripId = planner.activeTrip?.id ?? null;
  const toggleVisited = planner.toggleVisited;
  const stopTracking = gps.stopTracking;
  const startFollowing = gps.startFollowing;
  const releaseFollow = gps.releaseFollow;

  const startSpot = useCallback(
    (spot: Spot, nextClusterKey: string) => {
      abortInFlightRoute();
      lastRerouteAtRef.current = 0;
      setNavCameraMode('follow3d');
      setNavOrientation('heading');
      setState({
        status: 'active',
        tripId: activeTripId,
        clusterKey: nextClusterKey,
        spotId: spot.id,
        route: null,
        routeLoading: false,
        routeFailed: false,
      });
      startFollowing();
    },
    [abortInFlightRoute, activeTripId, startFollowing],
  );

  const selectSpot = useCallback(
    (spot: Spot) => {
      if (state.status === 'active') {
        if (spot.id === state.spotId) {
          return;
        }
        abortInFlightRoute();
        lastRerouteAtRef.current = 0;
        setState((current) =>
          current.status === 'active'
            ? {
                ...current,
                spotId: spot.id,
                route: null,
                routeLoading: false,
                routeFailed: false,
              }
            : current,
        );
        return;
      }
      if (state.status === 'completed') {
        abortInFlightRoute();
        lastRerouteAtRef.current = 0;
        setState({
          status: 'active',
          tripId: state.tripId,
          clusterKey: state.clusterKey,
          spotId: spot.id,
          route: null,
          routeLoading: false,
          routeFailed: false,
        });
        startFollowing();
      }
    },
    [abortInFlightRoute, startFollowing, state],
  );

  const markArrived = useCallback(async () => {
    if (!activeSpot) {
      return;
    }
    if (activeSpot.visited !== true) {
      await toggleVisited(activeSpot);
    }

    const next = findNextUnvisitedSpot(orderedSpots, activeSpot.id);
    if (next) {
      abortInFlightRoute();
      lastRerouteAtRef.current = 0;
      setState((current) =>
        current.status === 'active'
          ? {
              ...current,
              spotId: next.id,
              route: null,
              routeLoading: false,
              routeFailed: false,
            }
          : current,
      );
      return;
    }

    abortInFlightRoute();
    lastRerouteAtRef.current = 0;
    setState((current) =>
      current.status === 'active'
        ? {
            status: 'completed',
            tripId: current.tripId,
            clusterKey: current.clusterKey,
            completedCount: orderedSpots.length,
          }
        : current,
    );
    stopTracking();
  }, [abortInFlightRoute, activeSpot, orderedSpots, stopTracking, toggleVisited]);

  const stop = useCallback(() => {
    abortInFlightRoute();
    lastRerouteAtRef.current = 0;
    setNavCameraMode('follow3d');
    setNavOrientation('heading');
    setState({ status: 'idle' });
    stopTracking();
  }, [abortInFlightRoute, stopTracking]);

  const toggleCameraMode = useCallback(() => {
    if (navCameraMode === 'follow3d') {
      setNavCameraMode('overview2d');
      releaseFollow();
    } else {
      setNavCameraMode('follow3d');
      startFollowing();
    }
  }, [navCameraMode, releaseFollow, startFollowing]);

  const toggleOrientation = useCallback(() => {
    setNavOrientation((current) => (current === 'heading' ? 'north' : 'heading'));
  }, []);

  const recenter = useCallback(() => {
    setNavCameraMode('follow3d');
    startFollowing();
  }, [startFollowing]);

  useEffect(() => {
    const wakeLock = wakeLockRef.current;
    if (state.status === 'active') {
      void wakeLock.acquire();
    } else {
      void wakeLock.release();
    }
  }, [state.status]);

  useEffect(() => {
    const wakeLock = wakeLockRef.current;
    return () => {
      void wakeLock.release();
    };
  }, []);

  useEffect(() => {
    if (state.status === 'idle') {
      return;
    }
    if ((planner.activeTrip?.id ?? null) !== state.tripId) {
      abortInFlightRoute();
      lastRerouteAtRef.current = 0;
      setNavCameraMode('follow3d');
      setNavOrientation('heading');
      setState({ status: 'idle' });
      stopTracking();
      return;
    }
    if (state.status === 'active' && !planner.spotById.has(state.spotId)) {
      abortInFlightRoute();
      lastRerouteAtRef.current = 0;
      setNavCameraMode('follow3d');
      setNavOrientation('heading');
      setState({ status: 'idle' });
      stopTracking();
    }
  }, [abortInFlightRoute, planner.activeTrip?.id, planner.spotById, state, stopTracking]);

  useEffect(() => {
    if (state.status !== 'active' || !activeSpot || !gps.location) {
      return;
    }
    const now = Date.now();
    const needsRoute = shouldReroute({
      current: gps.location,
      target: { lat: activeSpot.lat, lng: activeSpot.lng },
      route,
      lastRerouteAt: lastRerouteAtRef.current,
      now,
    });
    if (!needsRoute) {
      return;
    }

    abortInFlightRoute();
    const seq = routeSeqRef.current;
    const controller = new AbortController();
    routeAbortRef.current = controller;
    lastRerouteAtRef.current = now;
    setState((current) =>
      current.status === 'active' ? { ...current, routeLoading: true } : current,
    );

    planner.client
      .route(
        [
          { lat: gps.location.lat, lng: gps.location.lng, name: 'Current location' },
          { lat: activeSpot.lat, lng: activeSpot.lng, name: activeSpot.name },
        ],
        controller.signal,
      )
      .then((nextRoute) => {
        if (routeSeqRef.current !== seq) {
          return;
        }
        setState((current) =>
          current.status === 'active'
            ? {
                ...current,
                route: nextRoute,
                routeLoading: false,
                routeFailed: false,
              }
            : current,
        );
      })
      .catch((error: unknown) => {
        if (isAbortError(error)) {
          return;
        }
        if (routeSeqRef.current !== seq) {
          return;
        }
        setState((current) =>
          current.status === 'active'
            ? { ...current, routeLoading: false, routeFailed: true }
            : current,
        );
      });
  }, [abortInFlightRoute, activeSpot, gps.location, planner.client, route, state.status]);

  useEffect(() => {
    return () => {
      routeAbortRef.current?.abort();
      routeAbortRef.current = null;
      routeSeqRef.current += 1;
    };
  }, []);

  let remainingKm: number | null = null;
  let remainingMin: number | null = null;
  let isEstimated = false;
  if (activeSpot && gps.location) {
    const metrics = estimateRemainingMetrics(
      gps.location,
      { lat: activeSpot.lat, lng: activeSpot.lng },
      route,
    );
    remainingKm = metrics.distanceKm;
    remainingMin = metrics.durationMin;
    isEstimated = metrics.isEstimated;
  }

  const googleMapsUrl = activeSpot ? buildLiveGoogleMapsUrl(gps.location, activeSpot) : null;
  const nextManeuver =
    state.status === 'active' && activeSpot
      ? resolveNextManeuver(gps.location, activeSpot, route)
      : null;
  const headingDeg =
    state.status === 'active' && activeSpot && gps.location
      ? resolveNavigationHeading(gps.location, activeSpot, route)
      : null;

  return {
    status: state.status,
    clusterKey,
    clusterName,
    clusterSpots,
    activeSpot,
    spotIndex,
    clusterSpotCount: orderedSpots.length,
    route,
    routeLoading,
    routeFailed,
    remainingKm,
    remainingMin,
    isEstimated,
    googleMapsUrl,
    completedCount,
    signalLost: gps.signalLost,
    gpsMode: gps.mode,
    navCameraMode,
    navOrientation,
    nextManeuver,
    headingDeg,
    startSpot,
    selectSpot,
    markArrived,
    stop,
    toggleCameraMode,
    toggleOrientation,
    recenter,
  };
}

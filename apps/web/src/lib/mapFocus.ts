import type { Cluster, Spot } from '@travel-planner/shared';

export interface MapFocusPadding {
  paddingTopLeft: [number, number];
  paddingBottomRight: [number, number];
}

export function computeClusterFocusPadding(
  mapHeight: number,
  mobileBottomInset: boolean,
  mobileSheetOpen: boolean,
  hasDayBar = false,
): MapFocusPadding {
  const safeHeight = Number.isFinite(mapHeight) && mapHeight > 0 ? mapHeight : 0;

  if (!mobileBottomInset) {
    const x = 40;
    const desiredTop = 96;
    const desiredBottom = 48;
    if (safeHeight === 0) {
      return { paddingTopLeft: [x, 0], paddingBottomRight: [x, 0] };
    }
    const top = Math.min(desiredTop, Math.floor(safeHeight * 0.25));
    const bottom = Math.min(desiredBottom, Math.floor(safeHeight * 0.2));
    return { paddingTopLeft: [x, top], paddingBottomRight: [x, bottom] };
  }

  const x = 24;
  const desiredTop = 96;
  const desiredBottom = mobileSheetOpen
    ? hasDayBar
      ? 310
      : 290
    : hasDayBar
      ? 224
      : 176;
  if (safeHeight === 0) {
    return { paddingTopLeft: [x, 0], paddingBottomRight: [x, 0] };
  }
  const top = Math.min(desiredTop, Math.floor(safeHeight * 0.22));
  const bottom = Math.min(desiredBottom, Math.floor(safeHeight * 0.48));
  return { paddingTopLeft: [x, top], paddingBottomRight: [x, bottom] };
}

export function clusterFocusPoints(
  cluster: Cluster,
  orderedSpots: readonly Spot[],
): [number, number][] {
  if (orderedSpots.length > 0) {
    return orderedSpots.map((spot) => [spot.lat, spot.lng]);
  }
  if (cluster.centroid) {
    return [[cluster.centroid.lat, cluster.centroid.lng]];
  }
  return [];
}

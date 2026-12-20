import type { Cluster, GeoPoint, RoutePlan, Spot } from '@travel-planner/shared';

export type LatLngTuple = [number, number];

export interface ClusterLegSegment {
  /** Zero-based index into transitions (`0..N-1` with base, `0..N-2` without base). */
  legIndex: number;
  /** Origin of this leg: `'base'` when starting from trip base, otherwise previous spot ID. */
  fromSpotId: string | 'base';
  /** Destination spot ID of this leg. */
  toSpotId: string;
  positions: LatLngTuple[];
}

export interface ActiveSpotFocus {
  spotId: string;
  clusterKey: string;
  /** Index of the highlighted leg inside the cluster (`null` when 1 spot & no base). */
  highlightedLegIndex: number | null;
  /** Spot IDs that stay vivid alongside the selected spot (selected + leg origin, or fallback next spot). */
  vividSpotIds: ReadonlySet<string>;
  /** True when the trip base pin is the origin of the highlighted leg (`Base -> spot[0]`). */
  highlightBase: boolean;
}

function getLegEndpoints(
  legIndex: number,
  base: GeoPoint | null,
  orderedSpots: readonly Spot[],
): { fromSpotId: string | 'base'; toSpotId: string } {
  if (base) {
    return {
      fromSpotId: legIndex === 0 ? 'base' : orderedSpots[legIndex - 1]!.id,
      toSpotId: orderedSpots[legIndex]!.id,
    };
  }

  return {
    fromSpotId: orderedSpots[legIndex]!.id,
    toSpotId: orderedSpots[legIndex + 1]!.id,
  };
}

function clonePositions(positions: ReadonlyArray<readonly [number, number]>): LatLngTuple[] {
  return positions.map((point) => [point[0], point[1]] as LatLngTuple);
}

export function buildClusterLegSegments(
  route: RoutePlan | null,
  base: GeoPoint | null,
  orderedSpots: readonly Spot[],
): ClusterLegSegment[] | null {
  const expected = base ? orderedSpots.length : Math.max(orderedSpots.length - 1, 0);

  if (expected === 0) {
    return [];
  }

  if (
    route?.legGeometries &&
    route.legGeometries.length === expected &&
    route.legGeometries.every((leg) => leg.length >= 2)
  ) {
    return route.legGeometries.map((leg, legIndex) => {
      const { fromSpotId, toSpotId } = getLegEndpoints(legIndex, base, orderedSpots);
      return {
        legIndex,
        fromSpotId,
        toSpotId,
        positions: clonePositions(leg),
      };
    });
  }

  if (route && route.source === 'osrm' && route.geometry.length >= 2) {
    return null;
  }

  const segments: ClusterLegSegment[] = [];
  for (let legIndex = 0; legIndex < expected; legIndex += 1) {
    const { fromSpotId, toSpotId } = getLegEndpoints(legIndex, base, orderedSpots);
    const fromPoint: LatLngTuple =
      base && legIndex === 0
        ? [base.lat, base.lng]
        : [orderedSpots[base ? legIndex - 1 : legIndex]!.lat, orderedSpots[base ? legIndex - 1 : legIndex]!.lng];
    const toPoint: LatLngTuple = base
      ? [orderedSpots[legIndex]!.lat, orderedSpots[legIndex]!.lng]
      : [orderedSpots[legIndex + 1]!.lat, orderedSpots[legIndex + 1]!.lng];

    segments.push({
      legIndex,
      fromSpotId,
      toSpotId,
      positions: [fromPoint, toPoint],
    });
  }

  return segments;
}

export function resolveSpotRouteFocus(
  selectedSpotId: string | null,
  clusters: readonly Cluster[],
  orderedByCluster: ReadonlyMap<string, readonly Spot[]>,
  base: GeoPoint | null,
): ActiveSpotFocus | null {
  if (!selectedSpotId) {
    return null;
  }

  for (const cluster of clusters) {
    const ordered = orderedByCluster.get(cluster.key);
    if (!ordered) {
      continue;
    }
    const idx = ordered.findIndex((spot) => spot.id === selectedSpotId);
    if (idx === -1) {
      continue;
    }

    if (base !== null) {
      const highlightedLegIndex = idx;
      const vividSpotIds =
        idx === 0
          ? new Set<string>([selectedSpotId])
          : new Set<string>([ordered[idx - 1]!.id, selectedSpotId]);
      return {
        spotId: selectedSpotId,
        clusterKey: cluster.key,
        highlightedLegIndex,
        vividSpotIds,
        highlightBase: idx === 0,
      };
    }

    if (idx > 0) {
      return {
        spotId: selectedSpotId,
        clusterKey: cluster.key,
        highlightedLegIndex: idx - 1,
        vividSpotIds: new Set<string>([ordered[idx - 1]!.id, selectedSpotId]),
        highlightBase: false,
      };
    }

    if (ordered.length >= 2) {
      return {
        spotId: selectedSpotId,
        clusterKey: cluster.key,
        highlightedLegIndex: 0,
        vividSpotIds: new Set<string>([ordered[0]!.id, ordered[1]!.id]),
        highlightBase: false,
      };
    }

    return {
      spotId: selectedSpotId,
      clusterKey: cluster.key,
      highlightedLegIndex: null,
      vividSpotIds: new Set<string>([ordered[0]!.id]),
      highlightBase: false,
    };
  }

  return null;
}

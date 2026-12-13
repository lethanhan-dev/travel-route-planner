import {
  OUTLIER_CLUSTER_KEY,
  haversineKm,
  type Cluster,
  type GeoPoint,
  type MapPoi,
  type Spot,
} from '@travel-planner/shared';

export interface PoiBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

/**
 * Shrinks a viewport bounding box symmetrically around its centre so neither
 * the latitude nor the longitude span exceeds `maxSpanDeg`. Wide desktop
 * monitors at zoom 14 otherwise produce a span larger than the backend limit.
 */
export function clampPoiBbox(bounds: PoiBounds, maxSpanDeg = 0.14): PoiBounds {
  const latSpan = bounds.north - bounds.south;
  const lngSpan = bounds.east - bounds.west;
  if (latSpan <= maxSpanDeg && lngSpan <= maxSpanDeg) {
    return bounds;
  }

  const latCenter = (bounds.south + bounds.north) / 2;
  const lngCenter = (bounds.west + bounds.east) / 2;

  const latHalf = Math.min(latSpan, maxSpanDeg) / 2;
  const lngHalf = Math.min(lngSpan, maxSpanDeg) / 2;

  return {
    south: latCenter - latHalf,
    west: lngCenter - lngHalf,
    north: latCenter + latHalf,
    east: lngCenter + lngHalf,
  };
}

/** Excludes POIs that sit within `thresholdKm` of any existing trip spot. */
export function filterExistingPois(
  pois: readonly MapPoi[],
  spots: readonly Spot[],
  thresholdKm = 0.03,
): MapPoi[] {
  if (spots.length === 0) {
    return [...pois];
  }
  return pois.filter((poi) => {
    const point: GeoPoint = { lat: poi.lat, lng: poi.lng };
    return !spots.some(
      (spot) => haversineKm(point, { lat: spot.lat, lng: spot.lng }) <= thresholdKm,
    );
  });
}

interface NearestCluster {
  cluster: Cluster;
  distanceKm: number;
}

/**
 * Finds the closest cluster to `point`, measuring the minimum Haversine
 * distance to each cluster's spots (falling back to its centroid). Non-outlier
 * clusters are preferred; only when none exist is the outlier cluster used.
 */
export function findNearestCluster(
  point: GeoPoint,
  clusters: readonly Cluster[],
  spotById: ReadonlyMap<string, Spot>,
): NearestCluster | null {
  let bestAny: NearestCluster | null = null;
  let bestNonOutlier: NearestCluster | null = null;

  for (const cluster of clusters) {
    const distance = clusterDistance(cluster, point, spotById);
    if (distance === null) {
      continue;
    }
    if (bestAny === null || distance < bestAny.distanceKm) {
      bestAny = { cluster, distanceKm: distance };
    }
    if (
      cluster.key !== OUTLIER_CLUSTER_KEY &&
      (bestNonOutlier === null || distance < bestNonOutlier.distanceKm)
    ) {
      bestNonOutlier = { cluster, distanceKm: distance };
    }
  }

  return bestNonOutlier ?? bestAny;
}

function clusterDistance(
  cluster: Cluster,
  point: GeoPoint,
  spotById: ReadonlyMap<string, Spot>,
): number | null {
  let min = Number.POSITIVE_INFINITY;
  for (const spotId of cluster.spotIds) {
    const spot = spotById.get(spotId);
    if (!spot) {
      continue;
    }
    const distance = haversineKm(point, { lat: spot.lat, lng: spot.lng });
    if (distance < min) {
      min = distance;
    }
  }
  if (Number.isFinite(min)) {
    return min;
  }
  return cluster.centroid ? haversineKm(point, cluster.centroid) : null;
}

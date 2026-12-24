import {
  angularDiffDeg,
  bearingDeg,
  centroidOf,
  clampNumber,
  haversineKm,
  meanBearingDeg,
  normalizeDeg,
} from './geo.js';
import {
  CORE_CLUSTER_KEY,
  CORE_CLUSTER_NAME,
  CLUSTER_KEY_PREFIX,
  OUTLIER_CLUSTER_KEY,
  OUTLIER_CLUSTER_NAME,
} from './types.js';
import { isDayClusterKey } from './itinerary.js';
import type {
  Cluster,
  ClusterMetaEntry,
  ClusteringAlgorithm,
  GeoPoint,
  Spot,
} from './types.js';

export const DEFAULT_EPS_KM = 2.5;
export const MIN_EPS_KM = 0.5;
export const MAX_EPS_KM = 10;
export const DEFAULT_SECTOR_DEG = 30;
export const DEFAULT_CORE_RADIUS_KM = 1.5;

export interface ClusteringOptions {
  algorithm?: ClusteringAlgorithm;
  epsKm?: number;
  sectorDeg?: number;
  coreRadiusKm?: number;
}

interface MutableCluster {
  key: string;
  name: string;
  spotIds: string[];
}

/** Clamps a requested `epsKm` into the supported `[0.5, 10]` band. */
export function normalizeEpsKm(epsKm?: number | null): number {
  if (typeof epsKm !== 'number' || !Number.isFinite(epsKm)) {
    return DEFAULT_EPS_KM;
  }
  return clampNumber(epsKm, MIN_EPS_KM, MAX_EPS_KM);
}

/** Clamps a requested corridor sector into a sane `[5, 180]` degree band. */
export function normalizeSectorDeg(sectorDeg?: number | null): number {
  if (typeof sectorDeg !== 'number' || !Number.isFinite(sectorDeg)) {
    return DEFAULT_SECTOR_DEG;
  }
  return clampNumber(sectorDeg, 5, 180);
}

export function clusterKeyFor(index: number): string {
  return `${CLUSTER_KEY_PREFIX}${index}`;
}

const COMPASS_DIRECTIONS = [
  'Bắc',
  'Đông Bắc',
  'Đông',
  'Đông Nam',
  'Nam',
  'Tây Nam',
  'Tây',
  'Tây Bắc',
] as const;

/** Maps any bearing into one of the 8 Vietnamese compass directions. */
export function compassDirectionLabel(bearingDeg: number): string {
  const bearing = normalizeDeg(Number.isFinite(bearingDeg) ? bearingDeg : 0);
  const index = Math.floor(((bearing + 22.5) % 360) / 45);
  return COMPASS_DIRECTIONS[index] ?? COMPASS_DIRECTIONS[0];
}

/** Deterministic Vietnamese fallback label for an auto-generated cluster key. */
export function defaultClusterName(clusterKey: string): string {
  if (clusterKey === OUTLIER_CLUSTER_KEY) {
    return OUTLIER_CLUSTER_NAME;
  }
  if (clusterKey === CORE_CLUSTER_KEY) {
    return CORE_CLUSTER_NAME;
  }
  const match = /^cluster-(\d+)$/.exec(clusterKey);
  return match ? `Cụm ${match[1]}` : clusterKey;
}

/**
 * DBSCAN over Haversine distance.
 * Unclustered points are never dropped — they end up in a single `outliers` cluster.
 */
export function clusterDbscan(
  spots: readonly Spot[],
  epsKm: number = DEFAULT_EPS_KM,
  minPts = 2,
): Cluster[] {
  const eps = normalizeEpsKm(epsKm);
  const minPoints = Math.max(2, Math.floor(minPts));
  const points = spots.map((spot) => ({ spot, point: toPoint(spot) }));

  const UNVISITED = -2;
  const NOISE = -1;
  const labels = new Array<number>(points.length).fill(UNVISITED);

  const neighborsOf = (index: number): number[] => {
    const origin = points[index];
    if (!origin) {
      return [];
    }
    const result: number[] = [];
    for (let i = 0; i < points.length; i += 1) {
      const candidate = points[i];
      if (!candidate) {
        continue;
      }
      if (haversineKm(origin.point, candidate.point) <= eps) {
        result.push(i);
      }
    }
    return result;
  };

  const assign = (seed: number): void => {
    const nextClusterIndex = maxClusterIndex(labels) + 1;
    const queue = neighborsOf(seed);
    labels[seed] = nextClusterIndex;

    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const current = queue[cursor];
      if (current === undefined) {
        continue;
      }
      if (labels[current] === NOISE) {
        labels[current] = nextClusterIndex;
      }
      if (labels[current] !== UNVISITED) {
        continue;
      }
      labels[current] = nextClusterIndex;
      const expansion = neighborsOf(current);
      if (expansion.length >= minPoints) {
        queue.push(...expansion);
      }
    }
  };

  for (let index = 0; index < points.length; index += 1) {
    if (labels[index] !== UNVISITED) {
      continue;
    }
    const neighbors = neighborsOf(index);
    if (neighbors.length < minPoints) {
      labels[index] = NOISE;
      continue;
    }
    assign(index);
  }

  const groups = new Map<number, string[]>();
  labels.forEach((label, index) => {
    const spot = points[index]?.spot;
    if (!spot) {
      return;
    }
    if (label === NOISE) {
      groups.set(NOISE, [...(groups.get(NOISE) ?? []), spot.id]);
      return;
    }
    groups.set(label, [...(groups.get(label) ?? []), spot.id]);
  });

  const clusters: MutableCluster[] = [];
  const orderedLabels = [...groups.keys()]
    .filter((label) => label !== NOISE)
    .sort((a, b) => a - b);
  orderedLabels.forEach((label, position) => {
    clusters.push({
      key: clusterKeyFor(position + 1),
      name: defaultClusterName(clusterKeyFor(position + 1)),
      spotIds: groups.get(label) ?? [],
    });
  });

  const outliers = groups.get(NOISE) ?? [];
  if (outliers.length > 0) {
    clusters.push({
      key: OUTLIER_CLUSTER_KEY,
      name: OUTLIER_CLUSTER_NAME,
      spotIds: outliers,
    });
  }

  return finalizeClusters(spots, clusters);
}

/**
 * Corridor clustering anchored at the trip base:
 * - spots within `coreRadiusKm` of the base form the `core` cluster;
 * - remaining spots are bucketed by bearing sector around the base.
 */
export function clusterByCorridor(
  spots: readonly Spot[],
  base: GeoPoint | null | undefined,
  sectorDeg: number = DEFAULT_SECTOR_DEG,
  coreRadiusKm: number = DEFAULT_CORE_RADIUS_KM,
): Cluster[] {
  if (spots.length === 0) {
    return [];
  }

  const sector = normalizeSectorDeg(sectorDeg);
  const coreRadius = clampNumber(
    typeof coreRadiusKm === 'number' && Number.isFinite(coreRadiusKm)
      ? coreRadiusKm
      : DEFAULT_CORE_RADIUS_KM,
    0.1,
    MAX_EPS_KM,
  );
  const anchor = base ?? centroidOf(spots.map(toPoint));
  if (!anchor) {
    return [];
  }

  const core: string[] = [];
  const outer: Array<{ spot: Spot; bearing: number; distanceKm: number }> = [];

  for (const spot of spots) {
    const point = toPoint(spot);
    const distanceKm = haversineKm(anchor, point);
    if (distanceKm <= coreRadius) {
      core.push(spot.id);
      continue;
    }
    outer.push({ spot, bearing: bearingDeg(anchor, point), distanceKm });
  }

  outer.sort(
    (a, b) => a.bearing - b.bearing || a.distanceKm - b.distanceKm,
  );

  const buckets: Array<{ bearings: number[]; spotIds: string[] }> = [];
  for (const entry of outer) {
    const target = buckets.find(
      (bucket) => angularDiffDeg(bucketMean(bucket.bearings), entry.bearing) <= sector / 2,
    );
    if (target) {
      target.bearings.push(entry.bearing);
      target.spotIds.push(entry.spot.id);
      continue;
    }
    buckets.push({ bearings: [entry.bearing], spotIds: [entry.spot.id] });
  }

  const clusters: MutableCluster[] = [];
  if (core.length > 0) {
    clusters.push({
      key: CORE_CLUSTER_KEY,
      name: CORE_CLUSTER_NAME,
      spotIds: core,
    });
  }
  const orderedBuckets = buckets
    .slice()
    .sort(
      (a, b) =>
        bucketMean(a.bearings) - bucketMean(b.bearings) ||
        b.spotIds.length - a.spotIds.length,
    );
  const compassLabels = orderedBuckets.map((bucket) =>
    compassDirectionLabel(bucketMean(bucket.bearings)),
  );
  const labelTotals = new Map<string, number>();
  for (const label of compassLabels) {
    labelTotals.set(label, (labelTotals.get(label) ?? 0) + 1);
  }
  const labelSeen = new Map<string, number>();
  orderedBuckets.forEach((bucket, position) => {
    const label = compassLabels[position] ?? 'Bắc';
    const total = labelTotals.get(label) ?? 1;
    const seen = (labelSeen.get(label) ?? 0) + 1;
    labelSeen.set(label, seen);
    const suffix = total > 1 ? ` ${seen}` : '';
    const key = clusterKeyFor(
      clusters.filter((c) => c.key !== CORE_CLUSTER_KEY).length + 1,
    );
    clusters.push({
      key,
      name: `Tuyến ${label}${suffix}`,
      spotIds: bucket.spotIds,
    });
  });

  return finalizeClusters(spots, clusters);
}

function bucketMean(bearings: number[]): number {
  if (bearings.length === 0) {
    return 0;
  }
  let mean = bearings[0] ?? 0;
  for (let index = 1; index < bearings.length; index += 1) {
    mean = meanBearingDeg(mean, bearings[index] ?? mean);
  }
  return normalizeDeg(mean);
}

function maxClusterIndex(labels: readonly number[]): number {
  let max = -1;
  for (const label of labels) {
    if (label > max) {
      max = label;
    }
  }
  return max;
}

function toPoint(spot: Spot): GeoPoint {
  return { lat: spot.lat, lng: spot.lng };
}

function finalizeClusters(
  spots: readonly Spot[],
  clusters: readonly MutableCluster[],
): Cluster[] {
  const byId = new Map(spots.map((spot) => [spot.id, spot]));
  return clusters.map((cluster) => {
    const points = cluster.spotIds
      .map((id) => byId.get(id))
      .filter((spot): spot is Spot => spot !== undefined)
      .map(toPoint);
    return {
      key: cluster.key,
      name: cluster.name,
      spotIds: [...cluster.spotIds],
      centroid: centroidOf(points),
    };
  });
}

/**
 * Applies `spot.manualClusterId` on top of auto-clustering.
 * Manually pinned spots leave their computed cluster; emptied clusters disappear.
 */
export function applyManualOverrides(
  spots: readonly Spot[],
  clusters: readonly Cluster[],
): Cluster[] {
  const manualAssignments = new Map<string, string>();
  for (const spot of spots) {
    const manual = spot.manualClusterId?.trim();
    if (manual && !isDayClusterKey(manual)) {
      manualAssignments.set(spot.id, manual);
    }
  }

  if (manualAssignments.size === 0) {
    return clusters.map((cluster) => ({ ...cluster, spotIds: [...cluster.spotIds] }));
  }

  const byKey = new Map<string, string[]>();
  for (const cluster of clusters) {
    byKey.set(cluster.key, []);
  }
  for (const cluster of clusters) {
    for (const spotId of cluster.spotIds) {
      if (manualAssignments.has(spotId)) {
        continue;
      }
      byKey.get(cluster.key)?.push(spotId);
    }
  }
  for (const [spotId, key] of manualAssignments) {
    byKey.set(key, [...(byKey.get(key) ?? []), spotId]);
  }

  const spotById = new Map(spots.map((spot) => [spot.id, spot]));
  const result: Cluster[] = [];
  const keys = [...byKey.keys()];
  const autoKeys = keys
    .filter((key) => key !== OUTLIER_CLUSTER_KEY && key !== CORE_CLUSTER_KEY)
    .sort();
  const orderedKeys = [
    ...keys.filter((key) => key === CORE_CLUSTER_KEY),
    ...autoKeys,
    ...keys.filter((key) => key === OUTLIER_CLUSTER_KEY),
  ];

  for (const key of orderedKeys) {
    const spotIds = byKey.get(key) ?? [];
    if (spotIds.length === 0) {
      continue;
    }
    const points = spotIds
      .map((id) => spotById.get(id))
      .filter((spot): spot is Spot => spot !== undefined)
      .map(toPoint);
    const existingName = clusters.find((cluster) => cluster.key === key)?.name;
    result.push({
      key,
      name: existingName ?? defaultClusterName(key),
      spotIds,
      centroid: centroidOf(points),
    });
  }

  return result;
}

/** Resolves `ClusterMeta` custom names over deterministic fallback labels. */
export function resolveClusterNames(
  clusters: readonly Cluster[],
  meta: readonly ClusterMetaEntry[],
): Cluster[] {
  if (meta.length === 0) {
    return clusters.map((cluster) => ({ ...cluster, spotIds: [...cluster.spotIds] }));
  }
  const customNames = new Map(
    meta
      .filter((entry) => entry.customName.trim().length > 0)
      .map((entry) => [entry.clusterKey, entry.customName.trim()]),
  );
  return clusters.map((cluster) => ({
    ...cluster,
    name: customNames.get(cluster.key) ?? cluster.name,
    spotIds: [...cluster.spotIds],
  }));
}

/** One-shot pipeline: auto-cluster → manual overrides → custom names. */
export function clusterSpots(
  spots: readonly Spot[],
  base: GeoPoint | null | undefined,
  options: ClusteringOptions = {},
  meta: readonly ClusterMetaEntry[] = [],
): Cluster[] {
  const algorithm = options.algorithm ?? ('dbscan' as ClusteringAlgorithm);
  const epsKm = normalizeEpsKm(options.epsKm);
  const auto =
    algorithm === 'corridor'
      ? clusterByCorridor(
          spots,
          base,
          normalizeSectorDeg(options.sectorDeg),
          options.coreRadiusKm ?? Math.min(epsKm, DEFAULT_CORE_RADIUS_KM),
        )
      : clusterDbscan(spots, epsKm);

  return resolveClusterNames(applyManualOverrides(spots, auto), meta);
}

/** Groups clusters by their key, preserving input order. */
export function groupSpotsByCluster(
  clusters: readonly Cluster[],
): Record<string, string[]> {
  const grouped: Record<string, string[]> = {};
  for (const cluster of clusters) {
    grouped[cluster.key] = [...cluster.spotIds];
  }
  return grouped;
}

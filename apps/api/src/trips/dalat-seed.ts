import { getSampleTripTemplate, SpotCategory } from '@travel-planner/shared';

export interface SeedSpot {
  name: string;
  lat: number;
  lng: number;
  category: SpotCategory;
  notes: string;
}

export interface SeedCluster {
  key: string;
  name: string;
}

const template = getSampleTripTemplate('dalat');

/** Real Da Lat base point (central hotel, next to Ho Xuan Huong lake). */
export const DALAT_BASE_NAME: string =
  template?.baseName ?? 'Khách sạn: Chợ Đà Lạt';
export const DALAT_BASE: { lat: number; lng: number } = template?.base ?? {
  lat: 11.9404,
  lng: 108.4419,
};

/** Cluster keys must match the deterministic auto-cluster keys (`cluster-N`). */
export const DALAT_CLUSTERS: readonly SeedCluster[] =
  template?.clusters.map((cluster) => ({ key: cluster.key, name: cluster.name })) ??
  [];

export const DALAT_SPOTS: readonly SeedSpot[] =
  template?.spots.map((spot) => ({
    name: spot.name,
    lat: spot.lat,
    lng: spot.lng,
    category: spot.category,
    notes: spot.notes,
  })) ?? [];

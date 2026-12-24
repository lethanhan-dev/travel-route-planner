import type {
  ClusterMeta as PrismaClusterMeta,
  Spot as PrismaSpot,
  Trip as PrismaTrip,
} from '../generated/prisma/client.js';
import type {
  ClusterMetaEntry,
  SharedSpot,
  SharedTrip,
  Spot,
  Trip,
} from '@travel-planner/shared';

export type TripWithRelations = PrismaTrip & {
  spots: PrismaSpot[];
  clusterMeta: PrismaClusterMeta[];
};

export type SharedTripWithRelations = TripWithRelations & {
  user: { displayName: string };
};

export const SHARED_TRIP_WITH_RELATIONS = {
  spots: true,
  clusterMeta: true,
  user: { select: { displayName: true } },
} as const;

export function mapSpot(spot: PrismaSpot): Spot {
  return {
    id: spot.id,
    tripId: spot.tripId,
    name: spot.name,
    address: spot.address ?? null,
    lat: spot.lat,
    lng: spot.lng,
    category: spot.category,
    notes: spot.notes,
    openingHours: spot.openingHours,
    isCustomName: spot.isCustomName,
    visited: spot.visited,
    sortOrder: spot.sortOrder,
    manualClusterId: spot.manualClusterId,
    dayNumber: spot.dayNumber ?? null,
  };
}

export function mapClusterMeta(meta: PrismaClusterMeta): ClusterMetaEntry {
  return {
    clusterKey: meta.clusterKey,
    customName: meta.customName,
    customOrder: [...(meta.customOrder ?? [])],
    dayNumber: meta.dayNumber ?? null,
    startTime: meta.startTime ?? null,
  };
}

export function mapTrip(trip: TripWithRelations): Trip {
  return {
    id: trip.id,
    userId: trip.userId,
    title: trip.title,
    description: trip.description,
    baseName: trip.baseName,
    baseLat: trip.baseLat,
    baseLng: trip.baseLng,
    startDate: trip.startDate ?? null,
    shareToken: trip.shareToken ?? null,
    sharedAt: trip.sharedAt ? trip.sharedAt.toISOString() : null,
    epsKm: trip.epsKm,
    sectorDeg: trip.sectorDeg,
    coreRadiusKm: trip.coreRadiusKm,
    algorithm: trip.algorithm as Trip['algorithm'],
    spots: [...trip.spots]
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
      .map(mapSpot),
    clusterMeta: [...trip.clusterMeta].map(mapClusterMeta),
    createdAt: trip.createdAt.toISOString(),
    updatedAt: trip.updatedAt.toISOString(),
  };
}

export function mapSharedSpot(spot: PrismaSpot): SharedSpot {
  return {
    id: spot.id,
    tripId: spot.tripId,
    name: spot.name,
    address: spot.address ?? null,
    lat: spot.lat,
    lng: spot.lng,
    category: spot.category,
    notes: spot.notes,
    openingHours: spot.openingHours,
    isCustomName: spot.isCustomName,
    sortOrder: spot.sortOrder,
    manualClusterId: spot.manualClusterId,
    dayNumber: spot.dayNumber ?? null,
  };
}

export function mapSharedTrip(trip: SharedTripWithRelations): SharedTrip {
  const displayName = trip.user.displayName.trim();
  return {
    shareToken: trip.shareToken ?? '',
    sharedAt: (trip.sharedAt ?? trip.updatedAt).toISOString(),
    ownerDisplayName: displayName.length > 0 ? displayName : null,
    title: trip.title,
    description: trip.description,
    baseName: trip.baseName,
    baseLat: trip.baseLat,
    baseLng: trip.baseLng,
    startDate: trip.startDate ?? null,
    epsKm: trip.epsKm,
    sectorDeg: trip.sectorDeg,
    coreRadiusKm: trip.coreRadiusKm,
    algorithm: trip.algorithm as SharedTrip['algorithm'],
    spots: [...trip.spots]
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
      .map(mapSharedSpot),
    clusterMeta: [...trip.clusterMeta].map(mapClusterMeta),
    updatedAt: trip.updatedAt.toISOString(),
  };
}

export const TRIP_WITH_RELATIONS = {
  spots: true,
  clusterMeta: true,
} as const;

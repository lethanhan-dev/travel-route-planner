import type {
  ClusterMeta as PrismaClusterMeta,
  Spot as PrismaSpot,
  Trip as PrismaTrip,
} from '../generated/prisma/client.js';
import type { ClusterMetaEntry, Spot, Trip } from '@travel-planner/shared';

export type TripWithRelations = PrismaTrip & {
  spots: PrismaSpot[];
  clusterMeta: PrismaClusterMeta[];
};

export function mapSpot(spot: PrismaSpot): Spot {
  return {
    id: spot.id,
    tripId: spot.tripId,
    name: spot.name,
    lat: spot.lat,
    lng: spot.lng,
    category: spot.category,
    notes: spot.notes,
    openingHours: spot.openingHours,
    visited: spot.visited,
    sortOrder: spot.sortOrder,
    manualClusterId: spot.manualClusterId,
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

export const TRIP_WITH_RELATIONS = {
  spots: true,
  clusterMeta: true,
} as const;

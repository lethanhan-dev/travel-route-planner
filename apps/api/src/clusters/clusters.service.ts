import { Injectable, NotFoundException } from '@nestjs/common';
import {
  buildGoogleMapsUrl,
  clusterSpots,
  ClusteringAlgorithm,
  isClusterMetaEmpty,
  MessageCode,
  messageRef,
  orderRouteNearestNeighbor,
  type ClusterMetaEntry,
  type ComputeResult,
  type GeoPoint,
  type MessageRef,
  type Spot,
} from '@travel-planner/shared';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { mapClusterMeta, mapSpot } from '../trips/trip.mapper.js';
import { RoutingService } from '../geo/routing.service.js';
import type {
  ComputeClustersDto,
  RenameClusterDto,
  ReorderClusterDto,
  UpdateClusterScheduleDto,
} from './dto/cluster.dto.js';

@Injectable()
export class ClustersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly routingService: RoutingService,
  ) {}

  /** Upserts the custom display name for one cluster key. */
  async rename(
    user: AuthenticatedUser,
    tripId: string,
    clusterKey: string,
    dto: RenameClusterDto,
  ): Promise<ClusterMetaEntry> {
    await this.requireTrip(user, tripId);

    const saved = await this.prisma.clusterMeta.upsert({
      where: { tripId_clusterKey: { tripId, clusterKey } },
      create: { tripId, clusterKey, customName: dto.customName.trim() },
      update: { customName: dto.customName.trim() },
    });
    return mapClusterMeta(saved);
  }

  /** Saves (or clears) the manual visit order for one cluster key. */
  async reorder(
    user: AuthenticatedUser,
    tripId: string,
    clusterKey: string,
    dto: ReorderClusterDto,
  ): Promise<ClusterMetaEntry> {
    const trip = await this.requireTrip(user, tripId);
    const uniqueIds = uniqueInOrder(dto.spotIds);

    const tripSpotIds = new Set(trip.spots.map((spot) => spot.id));
    for (const id of uniqueIds) {
      if (!tripSpotIds.has(id)) {
        throw new NotFoundException(MessageCode.SPOT_NOT_FOUND);
      }
    }

    if (uniqueIds.length === 0) {
      const existing = await this.prisma.clusterMeta.findUnique({
        where: { tripId_clusterKey: { tripId, clusterKey } },
      });
      if (!existing) {
        return { clusterKey, customName: '', customOrder: [], dayNumber: null, startTime: null };
      }
      if (
        isClusterMetaEmpty({
          customName: existing.customName,
          customOrder: [],
          dayNumber: existing.dayNumber,
          startTime: existing.startTime,
        })
      ) {
        await this.prisma.clusterMeta.delete({
          where: { tripId_clusterKey: { tripId, clusterKey } },
        });
        return { clusterKey, customName: '', customOrder: [], dayNumber: null, startTime: null };
      }
      const updated = await this.prisma.clusterMeta.update({
        where: { tripId_clusterKey: { tripId, clusterKey } },
        data: { customOrder: [] },
      });
      return mapClusterMeta(updated);
    }

    const saved = await this.prisma.clusterMeta.upsert({
      where: { tripId_clusterKey: { tripId, clusterKey } },
      create: { tripId, clusterKey, customName: '', customOrder: uniqueIds },
      update: { customOrder: uniqueIds },
    });
    return mapClusterMeta(saved);
  }

  /** Saves (or clears) the itinerary day and start time for one cluster key. */
  async updateSchedule(
    user: AuthenticatedUser,
    tripId: string,
    clusterKey: string,
    dto: UpdateClusterScheduleDto,
  ): Promise<ClusterMetaEntry> {
    await this.requireTrip(user, tripId);

    const existing = await this.prisma.clusterMeta.findUnique({
      where: { tripId_clusterKey: { tripId, clusterKey } },
    });
    const nextDayNumber =
      dto.dayNumber !== undefined ? dto.dayNumber : (existing?.dayNumber ?? null);
    const nextStartTime =
      dto.startTime !== undefined ? dto.startTime : (existing?.startTime ?? null);

    if (
      isClusterMetaEmpty({
        customName: existing?.customName ?? '',
        customOrder: existing?.customOrder ?? [],
        dayNumber: nextDayNumber,
        startTime: nextStartTime,
      })
    ) {
      if (existing) {
        await this.prisma.clusterMeta.delete({
          where: { tripId_clusterKey: { tripId, clusterKey } },
        });
      }
      return { clusterKey, customName: '', customOrder: [], dayNumber: null, startTime: null };
    }

    const saved = await this.prisma.clusterMeta.upsert({
      where: { tripId_clusterKey: { tripId, clusterKey } },
      create: {
        tripId,
        clusterKey,
        customName: '',
        customOrder: [],
        dayNumber: nextDayNumber,
        startTime: nextStartTime,
      },
      update: { dayNumber: nextDayNumber, startTime: nextStartTime },
    });
    return mapClusterMeta(saved);
  }

  async compute(
    user: AuthenticatedUser,
    tripId: string,
    dto: ComputeClustersDto = {},
  ): Promise<ComputeResult> {
    const trip = await this.requireTrip(user, tripId);
    const spots = trip.spots
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
      .map(mapSpot);
    const meta = trip.clusterMeta.map(mapClusterMeta);
    const base: GeoPoint | null =
      trip.baseLat !== null && trip.baseLng !== null
        ? { lat: trip.baseLat, lng: trip.baseLng }
        : null;

    const algorithm = (dto.algorithm ??
      (trip.algorithm as ClusteringAlgorithm)) as ClusteringAlgorithm;
    const epsKm = dto.epsKm ?? trip.epsKm;
    const sectorDeg = dto.sectorDeg ?? trip.sectorDeg;
    const coreRadiusKm = dto.coreRadiusKm ?? trip.coreRadiusKm;

    const clusters = clusterSpots(
      spots,
      base,
      { algorithm, epsKm, sectorDeg, coreRadiusKm },
      meta,
    );

    const warnings: MessageRef[] = [];
    if (spots.length === 0) {
      warnings.push(messageRef(MessageCode.CLUSTER_EMPTY_TRIP));
    }

    const google = buildGoogleMapsUrl(
      orderRouteSpots(spots, base, dto.limit),
      base,
    );
    warnings.push(...google.warnings);

    const routeStops = buildRouteStops(spots, base, dto.limit);
    const route =
      routeStops.length > 0
        ? await this.routingService.route({
            stops: routeStops,
            profile: dto.profile ?? 'driving',
          })
        : {
            profile: dto.profile ?? ('driving' as const),
            source: 'haversine' as const,
            totalDistanceKm: 0,
            totalDurationMin: 0,
            geometry: [] as Array<[number, number]>,
            steps: [],
          };

    return {
      algorithm,
      clusters,
      route,
      googleMapsUrl: google.url,
      warnings,
    };
  }

  private async requireTrip(user: AuthenticatedUser, tripId: string) {
    const trip = await this.prisma.trip.findFirst({
      where: { id: tripId, userId: user.id },
      include: { spots: true, clusterMeta: true },
    });
    if (!trip) {
      throw new NotFoundException(MessageCode.TRIP_NOT_FOUND);
    }
    return trip;
  }
}

function buildRouteStops(
  spots: readonly Spot[],
  base: GeoPoint | null,
  limit?: number,
): Array<{ lat: number; lng: number; name: string }> {
  const ordered = orderRouteSpots(spots, base, limit);
  const stops = ordered.map((spot) => ({
    lat: spot.lat,
    lng: spot.lng,
    name: spot.name,
  }));
  return base ? [{ lat: base.lat, lng: base.lng, name: 'Khách sạn' }, ...stops] : stops;
}

function orderRouteSpots(
  spots: readonly Spot[],
  base: GeoPoint | null,
  limit?: number,
): Spot[] {
  const ordered = orderRouteNearestNeighbor(spots, base).spots;
  return typeof limit === 'number' ? ordered.slice(0, limit) : ordered;
}

function uniqueInOrder(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (seen.has(value)) {
      continue;
    }
    seen.add(value);
    result.push(value);
  }
  return result;
}

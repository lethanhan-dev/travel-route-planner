import { Injectable, NotFoundException } from '@nestjs/common';
import {
  buildGoogleMapsUrl,
  clusterSpots,
  ClusteringAlgorithm,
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
import type { ComputeClustersDto, RenameClusterDto } from './dto/cluster.dto.js';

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

import { NotFoundException } from '@nestjs/common';
import { ClusteringAlgorithm } from '@travel-planner/shared';
import { describe, expect, it, vi } from 'vitest';
import type { RoutingService } from '../geo/routing.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ClustersService } from './clusters.service.js';

const USER = { id: 'user-1', email: 'a@example.com' };

function createClustersService() {
  const prisma = {
    trip: { findFirst: vi.fn() },
    clusterMeta: { upsert: vi.fn() },
  };
  const routingService = {
    route: vi.fn().mockResolvedValue({
      profile: 'driving',
      source: 'haversine',
      totalDistanceKm: 2.5,
      totalDurationMin: 5,
      geometry: [[11.94, 108.44]],
      steps: [],
    }),
  };

  return {
    service: new ClustersService(
      prisma as unknown as PrismaService,
      routingService as unknown as RoutingService,
    ),
    prisma,
    routingService,
  };
}

describe('ClustersService', () => {
  it('throws 404 when trip is not owned by user', async () => {
    const { service, prisma } = createClustersService();
    prisma.trip.findFirst.mockResolvedValue(null);

    await expect(
      service.rename(USER, 'trip-other', 'c1', { customName: 'Ngày 1' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('upserts cluster custom name', async () => {
    const { service, prisma } = createClustersService();
    prisma.trip.findFirst.mockResolvedValue({ id: 'trip-1', spots: [], clusterMeta: [] });
    prisma.clusterMeta.upsert.mockResolvedValue({
      clusterKey: 'c1',
      customName: 'Trung tâm',
    });

    const result = await service.rename(USER, 'trip-1', 'c1', {
      customName: '  Trung tâm  ',
    });

    expect(result).toEqual({ clusterKey: 'c1', customName: 'Trung tâm' });
    expect(prisma.clusterMeta.upsert).toHaveBeenCalledWith({
      where: { tripId_clusterKey: { tripId: 'trip-1', clusterKey: 'c1' } },
      create: { tripId: 'trip-1', clusterKey: 'c1', customName: 'Trung tâm' },
      update: { customName: 'Trung tâm' },
    });
  });

  it('warns on empty trip and skips routing call when no stops exist', async () => {
    const { service, prisma, routingService } = createClustersService();
    prisma.trip.findFirst.mockResolvedValue({
      id: 'trip-1',
      userId: USER.id,
      baseLat: null,
      baseLng: null,
      epsKm: 2.5,
      sectorDeg: 30,
      coreRadiusKm: 1.5,
      algorithm: ClusteringAlgorithm.DBSCAN,
      spots: [],
      clusterMeta: [],
    });

    const result = await service.compute(USER, 'trip-1', { profile: 'walking' });

    expect(result.clusters).toEqual([]);
    expect(result.route.profile).toBe('walking');
    expect(result.warnings.length).toBeGreaterThan(0);
    expect(routingService.route).not.toHaveBeenCalled();
  });
});

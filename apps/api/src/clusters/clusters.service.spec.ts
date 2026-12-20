import { NotFoundException } from '@nestjs/common';
import { ClusteringAlgorithm, MessageCode } from '@travel-planner/shared';
import { describe, expect, it, vi } from 'vitest';
import type { RoutingService } from '../geo/routing.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ClustersService } from './clusters.service.js';

const USER = { id: 'user-1', email: 'a@example.com' };

function createClustersService() {
  const prisma = {
    trip: { findFirst: vi.fn() },
    clusterMeta: {
      upsert: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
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
      customOrder: [],
      dayNumber: null,
      startTime: null,
    });

    const result = await service.rename(USER, 'trip-1', 'c1', {
      customName: '  Trung tâm  ',
    });

    expect(result).toEqual({
      clusterKey: 'c1',
      customName: 'Trung tâm',
      customOrder: [],
      dayNumber: null,
      startTime: null,
    });
    expect(prisma.clusterMeta.upsert).toHaveBeenCalledWith({
      where: { tripId_clusterKey: { tripId: 'trip-1', clusterKey: 'c1' } },
      create: { tripId: 'trip-1', clusterKey: 'c1', customName: 'Trung tâm' },
      update: { customName: 'Trung tâm' },
    });
  });

  it('rename never overwrites customOrder', async () => {
    const { service, prisma } = createClustersService();
    prisma.trip.findFirst.mockResolvedValue({ id: 'trip-1', spots: [], clusterMeta: [] });
    prisma.clusterMeta.upsert.mockResolvedValue({
      clusterKey: 'c1',
      customName: 'Ngày 1',
      customOrder: ['s1', 's2'],
      dayNumber: null,
      startTime: null,
    });

    const result = await service.rename(USER, 'trip-1', 'c1', { customName: 'Ngày 1' });

    expect(result).toEqual({
      clusterKey: 'c1',
      customName: 'Ngày 1',
      customOrder: ['s1', 's2'],
      dayNumber: null,
      startTime: null,
    });
    expect(prisma.clusterMeta.upsert).toHaveBeenCalledWith({
      where: { tripId_clusterKey: { tripId: 'trip-1', clusterKey: 'c1' } },
      create: { tripId: 'trip-1', clusterKey: 'c1', customName: 'Ngày 1' },
      update: { customName: 'Ngày 1' },
    });
  });

  it('reorder saves a deduplicated custom order', async () => {
    const { service, prisma } = createClustersService();
    prisma.trip.findFirst.mockResolvedValue({
      id: 'trip-1',
      spots: [{ id: 's1' }, { id: 's2' }, { id: 's3' }],
      clusterMeta: [],
    });
    prisma.clusterMeta.upsert.mockResolvedValue({
      clusterKey: 'c1',
      customName: '',
      customOrder: ['s2', 's3', 's1'],
    });

    const result = await service.reorder(USER, 'trip-1', 'c1', {
      spotIds: ['s2', 's2', 's3', 's1', 's2'],
    });

    expect(result.customOrder).toEqual(['s2', 's3', 's1']);
    expect(prisma.clusterMeta.upsert).toHaveBeenCalledWith({
      where: { tripId_clusterKey: { tripId: 'trip-1', clusterKey: 'c1' } },
      create: { tripId: 'trip-1', clusterKey: 'c1', customName: '', customOrder: ['s2', 's3', 's1'] },
      update: { customOrder: ['s2', 's3', 's1'] },
    });
  });

  it('reorder with empty ids deletes a nameless meta row', async () => {
    const { service, prisma } = createClustersService();
    prisma.trip.findFirst.mockResolvedValue({ id: 'trip-1', spots: [], clusterMeta: [] });
    prisma.clusterMeta.findUnique.mockResolvedValue({
      clusterKey: 'c1',
      customName: '',
      customOrder: ['s1'],
    });

    const result = await service.reorder(USER, 'trip-1', 'c1', { spotIds: [] });

    expect(result).toEqual({
      clusterKey: 'c1',
      customName: '',
      customOrder: [],
      dayNumber: null,
      startTime: null,
    });
    expect(prisma.clusterMeta.delete).toHaveBeenCalledWith({
      where: { tripId_clusterKey: { tripId: 'trip-1', clusterKey: 'c1' } },
    });
  });

  it('reorder with empty ids preserves a custom name and clears the order', async () => {
    const { service, prisma } = createClustersService();
    prisma.trip.findFirst.mockResolvedValue({ id: 'trip-1', spots: [], clusterMeta: [] });
    prisma.clusterMeta.findUnique.mockResolvedValue({
      clusterKey: 'c1',
      customName: 'Ngày 1',
      customOrder: ['s1'],
      dayNumber: null,
      startTime: null,
    });
    prisma.clusterMeta.update.mockResolvedValue({
      clusterKey: 'c1',
      customName: 'Ngày 1',
      customOrder: [],
      dayNumber: null,
      startTime: null,
    });

    const result = await service.reorder(USER, 'trip-1', 'c1', { spotIds: [] });

    expect(result).toEqual({
      clusterKey: 'c1',
      customName: 'Ngày 1',
      customOrder: [],
      dayNumber: null,
      startTime: null,
    });
    expect(prisma.clusterMeta.update).toHaveBeenCalledWith({
      where: { tripId_clusterKey: { tripId: 'trip-1', clusterKey: 'c1' } },
      data: { customOrder: [] },
    });
  });

  it('reorder with empty ids returns an empty entry when no meta row exists', async () => {
    const { service, prisma } = createClustersService();
    prisma.trip.findFirst.mockResolvedValue({ id: 'trip-1', spots: [], clusterMeta: [] });
    prisma.clusterMeta.findUnique.mockResolvedValue(null);

    const result = await service.reorder(USER, 'trip-1', 'c1', { spotIds: [] });

    expect(result).toEqual({
      clusterKey: 'c1',
      customName: '',
      customOrder: [],
      dayNumber: null,
      startTime: null,
    });
  });

  it('reorder with empty ids preserves dayNumber and startTime when customName is empty', async () => {
    const { service, prisma } = createClustersService();
    prisma.trip.findFirst.mockResolvedValue({ id: 'trip-1', spots: [], clusterMeta: [] });
    prisma.clusterMeta.findUnique.mockResolvedValue({
      clusterKey: 'c1',
      customName: '',
      customOrder: ['s1'],
      dayNumber: 2,
      startTime: '08:30',
    });
    prisma.clusterMeta.update.mockResolvedValue({
      clusterKey: 'c1',
      customName: '',
      customOrder: [],
      dayNumber: 2,
      startTime: '08:30',
    });

    const result = await service.reorder(USER, 'trip-1', 'c1', { spotIds: [] });

    expect(result).toEqual({
      clusterKey: 'c1',
      customName: '',
      customOrder: [],
      dayNumber: 2,
      startTime: '08:30',
    });
    expect(prisma.clusterMeta.update).toHaveBeenCalledWith({
      where: { tripId_clusterKey: { tripId: 'trip-1', clusterKey: 'c1' } },
      data: { customOrder: [] },
    });
    expect(prisma.clusterMeta.delete).not.toHaveBeenCalled();
  });

  it('updateSchedule creates a schedule on a new row', async () => {
    const { service, prisma } = createClustersService();
    prisma.trip.findFirst.mockResolvedValue({ id: 'trip-1', spots: [], clusterMeta: [] });
    prisma.clusterMeta.findUnique.mockResolvedValue(null);
    prisma.clusterMeta.upsert.mockResolvedValue({
      clusterKey: 'c1',
      customName: '',
      customOrder: [],
      dayNumber: 2,
      startTime: '08:30',
    });

    const result = await service.updateSchedule(USER, 'trip-1', 'c1', {
      dayNumber: 2,
      startTime: '08:30',
    });

    expect(result).toEqual({
      clusterKey: 'c1',
      customName: '',
      customOrder: [],
      dayNumber: 2,
      startTime: '08:30',
    });
    expect(prisma.clusterMeta.upsert).toHaveBeenCalledWith({
      where: { tripId_clusterKey: { tripId: 'trip-1', clusterKey: 'c1' } },
      create: {
        tripId: 'trip-1',
        clusterKey: 'c1',
        customName: '',
        customOrder: [],
        dayNumber: 2,
        startTime: '08:30',
      },
      update: { dayNumber: 2, startTime: '08:30' },
    });
  });

  it('updateSchedule preserves existing customName and customOrder', async () => {
    const { service, prisma } = createClustersService();
    prisma.trip.findFirst.mockResolvedValue({ id: 'trip-1', spots: [], clusterMeta: [] });
    prisma.clusterMeta.findUnique.mockResolvedValue({
      clusterKey: 'c1',
      customName: 'Ngày 1',
      customOrder: ['s1'],
      dayNumber: 1,
      startTime: '08:00',
    });
    prisma.clusterMeta.upsert.mockResolvedValue({
      clusterKey: 'c1',
      customName: 'Ngày 1',
      customOrder: ['s1'],
      dayNumber: 2,
      startTime: '09:15',
    });

    const result = await service.updateSchedule(USER, 'trip-1', 'c1', {
      dayNumber: 2,
      startTime: '09:15',
    });

    expect(result).toEqual({
      clusterKey: 'c1',
      customName: 'Ngày 1',
      customOrder: ['s1'],
      dayNumber: 2,
      startTime: '09:15',
    });
    expect(prisma.clusterMeta.upsert).toHaveBeenCalledWith({
      where: { tripId_clusterKey: { tripId: 'trip-1', clusterKey: 'c1' } },
      create: {
        tripId: 'trip-1',
        clusterKey: 'c1',
        customName: '',
        customOrder: [],
        dayNumber: 2,
        startTime: '09:15',
      },
      update: { dayNumber: 2, startTime: '09:15' },
    });
  });

  it('updateSchedule keeps existing dayNumber when only startTime changes', async () => {
    const { service, prisma } = createClustersService();
    prisma.trip.findFirst.mockResolvedValue({ id: 'trip-1', spots: [], clusterMeta: [] });
    prisma.clusterMeta.findUnique.mockResolvedValue({
      clusterKey: 'c1',
      customName: '',
      customOrder: [],
      dayNumber: 2,
      startTime: '08:30',
    });
    prisma.clusterMeta.upsert.mockResolvedValue({
      clusterKey: 'c1',
      customName: '',
      customOrder: [],
      dayNumber: 2,
      startTime: '09:15',
    });

    const result = await service.updateSchedule(USER, 'trip-1', 'c1', {
      startTime: '09:15',
    });

    expect(result).toEqual({
      clusterKey: 'c1',
      customName: '',
      customOrder: [],
      dayNumber: 2,
      startTime: '09:15',
    });
    expect(prisma.clusterMeta.upsert).toHaveBeenCalledWith({
      where: { tripId_clusterKey: { tripId: 'trip-1', clusterKey: 'c1' } },
      create: {
        tripId: 'trip-1',
        clusterKey: 'c1',
        customName: '',
        customOrder: [],
        dayNumber: 2,
        startTime: '09:15',
      },
      update: { dayNumber: 2, startTime: '09:15' },
    });
  });

  it('updateSchedule keeps existing dayNumber when startTime is cleared', async () => {
    const { service, prisma } = createClustersService();
    prisma.trip.findFirst.mockResolvedValue({ id: 'trip-1', spots: [], clusterMeta: [] });
    prisma.clusterMeta.findUnique.mockResolvedValue({
      clusterKey: 'c1',
      customName: '',
      customOrder: [],
      dayNumber: 2,
      startTime: '08:30',
    });
    prisma.clusterMeta.upsert.mockResolvedValue({
      clusterKey: 'c1',
      customName: '',
      customOrder: [],
      dayNumber: 2,
      startTime: null,
    });

    const result = await service.updateSchedule(USER, 'trip-1', 'c1', {
      startTime: null,
    });

    expect(result).toEqual({
      clusterKey: 'c1',
      customName: '',
      customOrder: [],
      dayNumber: 2,
      startTime: null,
    });
    expect(prisma.clusterMeta.upsert).toHaveBeenCalledWith({
      where: { tripId_clusterKey: { tripId: 'trip-1', clusterKey: 'c1' } },
      create: {
        tripId: 'trip-1',
        clusterKey: 'c1',
        customName: '',
        customOrder: [],
        dayNumber: 2,
        startTime: null,
      },
      update: { dayNumber: 2, startTime: null },
    });
  });

  it('updateSchedule deletes an otherwise empty row when clearing dayNumber and startTime', async () => {
    const { service, prisma } = createClustersService();
    prisma.trip.findFirst.mockResolvedValue({ id: 'trip-1', spots: [], clusterMeta: [] });
    prisma.clusterMeta.findUnique.mockResolvedValue({
      clusterKey: 'c1',
      customName: '',
      customOrder: [],
      dayNumber: 2,
      startTime: '08:30',
    });

    const result = await service.updateSchedule(USER, 'trip-1', 'c1', {
      dayNumber: null,
      startTime: null,
    });

    expect(result).toEqual({
      clusterKey: 'c1',
      customName: '',
      customOrder: [],
      dayNumber: null,
      startTime: null,
    });
    expect(prisma.clusterMeta.delete).toHaveBeenCalledWith({
      where: { tripId_clusterKey: { tripId: 'trip-1', clusterKey: 'c1' } },
    });
    expect(prisma.clusterMeta.upsert).not.toHaveBeenCalled();
  });

  it('updateSchedule rejects cross-user access with NotFoundException', async () => {
    const { service, prisma } = createClustersService();
    prisma.trip.findFirst.mockResolvedValue(null);

    await expect(
      service.updateSchedule(USER, 'trip-other', 'c1', { dayNumber: 1 }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.clusterMeta.findUnique).not.toHaveBeenCalled();
  });

  it('reorder rejects a foreign spot id with SPOT_NOT_FOUND', async () => {
    const { service, prisma } = createClustersService();
    prisma.trip.findFirst.mockResolvedValue({
      id: 'trip-1',
      spots: [{ id: 's1' }],
      clusterMeta: [],
    });

    await expect(
      service.reorder(USER, 'trip-1', 'c1', { spotIds: ['s1', 'ghost'] }),
    ).rejects.toMatchObject({ message: MessageCode.SPOT_NOT_FOUND });
  });

  it('reorder rejects cross-user access with TRIP_NOT_FOUND', async () => {
    const { service, prisma } = createClustersService();
    prisma.trip.findFirst.mockResolvedValue(null);

    await expect(
      service.reorder(USER, 'trip-other', 'c1', { spotIds: ['s1'] }),
    ).rejects.toBeInstanceOf(NotFoundException);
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

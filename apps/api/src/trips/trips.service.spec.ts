import { NotFoundException } from '@nestjs/common';
import { ClusteringAlgorithm, ExportFormat } from '@travel-planner/shared';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { UTF8_BOM } from './trip-export.js';
import { slugify, TripsService } from './trips.service.js';

const USER = { id: 'user-1', email: 'a@example.com' };
const NOW = new Date('2026-01-01T00:00:00.000Z');

function sampleTrip(overrides?: Record<string, unknown>) {
  return {
    id: 'trip-1',
    userId: USER.id,
    title: 'Đà Lạt 2N1Đ',
    description: 'Trip note',
    baseName: 'Khách sạn: Chợ Đà Lạt',
    baseLat: 11.9404,
    baseLng: 108.4419,
    epsKm: 2.5,
    sectorDeg: 30,
    coreRadiusKm: 1.5,
    algorithm: 'dbscan',
    spots: [
      {
        id: 'spot-1',
        tripId: 'trip-1',
        name: 'Chợ Đà Lạt',
        lat: 11.9428,
        lng: 108.4374,
        category: 'shopping',
        notes: 'Ăn sáng, mua đặc sản',
        visited: true,
        sortOrder: 0,
        manualClusterId: 'trung-tam',
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
    clusterMeta: [{ clusterKey: 'trung-tam', customName: 'Trung tâm' }],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function createTripsService() {
  const tx = {
    trip: {
      create: vi.fn().mockResolvedValue({ id: 'trip-new' }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(sampleTrip({ id: 'trip-new' })),
    },
    spot: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
    clusterMeta: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
  const prisma = {
    trip: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
  };

  return {
    service: new TripsService(prisma as unknown as PrismaService),
    prisma,
    tx,
  };
}

describe('TripsService', () => {
  it('slugifies Vietnamese titles safely', () => {
    expect(slugify('Đà Lạt 3N2Đ!')).toBe('da-lat-3n2d');
    expect(slugify('   ')).toBe('trip');
  });

  it('throws 404 when accessing another user trip', async () => {
    const { service, prisma } = createTripsService();
    prisma.trip.findFirst.mockResolvedValue(null);

    await expect(service.get(USER, 'trip-other')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('exports CSV with UTF-8 BOM and visited column', async () => {
    const { service, prisma } = createTripsService();
    prisma.trip.findFirst.mockResolvedValue(sampleTrip());

    const exported = await service.export(USER, 'trip-1', ExportFormat.CSV);

    expect(exported.contentType).toBe('text/csv; charset=utf-8');
    expect(exported.filename).toBe('da-lat-2n1d.csv');
    expect(exported.body.startsWith(UTF8_BOM)).toBe(true);
    expect(exported.body).toContain('spotId,name,category,lat,lng,manualClusterId,visited,sortOrder,notes');
    expect(exported.body).toContain('trung-tam,true,0,"Ăn sáng, mua đặc sản"');
  });

  it('exports JSON including baseName and visited and imports flat fields', async () => {
    const { service, prisma, tx } = createTripsService();
    prisma.trip.findFirst.mockResolvedValue(sampleTrip());

    const exported = await service.export(USER, 'trip-1', ExportFormat.JSON);
    const parsed = JSON.parse(exported.body) as {
      version: number;
      trip: Record<string, unknown>;
    };
    expect(parsed.version).toBe(1);
    expect(parsed.trip.baseName).toBe('Khách sạn: Chợ Đà Lạt');
    expect(parsed.trip.baseLat).toBe(11.9404);

    await service.import(USER, {
      version: 1,
      trip: {
        title: 'Imported',
        baseName: 'Base A',
        baseLat: 11.95,
        baseLng: 108.45,
        epsKm: 3.5,
        sectorDeg: 45,
        coreRadiusKm: 1.2,
        algorithm: ClusteringAlgorithm.CORRIDOR,
        spots: [
          {
            name: 'Spot A',
            lat: 11.96,
            lng: 108.46,
            visited: true,
          },
        ],
        clusterMeta: [{ clusterKey: 'c1', customName: 'Cụm 1' }],
      },
    });

    expect(tx.trip.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        baseName: 'Base A',
        baseLat: 11.95,
        baseLng: 108.45,
        epsKm: 3.5,
        sectorDeg: 45,
        coreRadiusKm: 1.2,
        algorithm: ClusteringAlgorithm.CORRIDOR,
      }),
    });
    expect(tx.spot.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          name: 'Spot A',
          visited: true,
        }),
      ],
    });
  });

  it('seeds Da Lat demo trip with 8 spots and 3 clusters in a transaction', async () => {
    const { service, tx } = createTripsService();
    await service.seedDalat(USER, {});

    expect(tx.trip.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: USER.id,
        baseName: 'Khách sạn: Chợ Đà Lạt',
      }),
    });
    const spotCall = tx.spot.createMany.mock.calls[0]?.[0] as { data: unknown[] };
    const metaCall = tx.clusterMeta.createMany.mock.calls[0]?.[0] as { data: unknown[] };
    expect(spotCall.data).toHaveLength(8);
    expect(metaCall.data).toHaveLength(3);
  });
});

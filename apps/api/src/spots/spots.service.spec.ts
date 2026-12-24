import { BadRequestException } from '@nestjs/common';
import { MessageCode } from '@travel-planner/shared';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SpotsService } from './spots.service.js';

const USER = { id: 'user-1', email: 'a@example.com' };
const NOW = new Date('2026-01-01T00:00:00.000Z');

function sampleSpot(overrides?: Record<string, unknown>) {
  return {
    id: 'spot-1',
    tripId: 'trip-1',
    name: 'Chợ Đà Lạt',
    address: null,
    lat: 11.9428,
    lng: 108.4374,
    category: 'shopping',
    notes: null,
    openingHours: null,
    isCustomName: false,
    visited: false,
    sortOrder: 0,
    manualClusterId: null,
    dayNumber: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function createSpotsService() {
  const prisma = {
    trip: {
      findFirst: vi.fn().mockResolvedValue({ id: 'trip-1' }),
    },
    spot: {
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue(sampleSpot()),
      findFirst: vi.fn(),
      update: vi.fn().mockResolvedValue(sampleSpot()),
      delete: vi.fn().mockResolvedValue(sampleSpot()),
    },
  };

  return {
    service: new SpotsService(prisma as unknown as PrismaService),
    prisma,
  };
}

describe('SpotsService', () => {
  it('create defaults isCustomName to false and honors true', async () => {
    const { service, prisma } = createSpotsService();
    prisma.spot.create
      .mockResolvedValueOnce(sampleSpot({ isCustomName: false }))
      .mockResolvedValueOnce(sampleSpot({ isCustomName: true, name: 'Điểm tự đặt' }));

    await service.create(USER, 'trip-1', {
      name: 'Chợ Đà Lạt',
      lat: 11.9428,
      lng: 108.4374,
    });

    expect(prisma.spot.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        data: expect.objectContaining({ isCustomName: false }),
      }),
    );

    await service.create(USER, 'trip-1', {
      name: 'Điểm tự đặt',
      lat: 11.95,
      lng: 108.45,
      isCustomName: true,
    });

    expect(prisma.spot.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        data: expect.objectContaining({ isCustomName: true }),
      }),
    );
  });

  it('create rejects reserved day cluster keys as manualClusterId', async () => {
    const { service, prisma } = createSpotsService();

    await expect(
      service.create(USER, 'trip-1', {
        name: 'Chợ Đà Lạt',
        lat: 11.9428,
        lng: 108.4374,
        manualClusterId: 'day-1',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.create(USER, 'trip-1', {
        name: 'Chợ Đà Lạt',
        lat: 11.9428,
        lng: 108.4374,
        manualClusterId: '  day-1  ',
      }),
    ).rejects.toThrow(MessageCode.VALIDATION_INVALID_INPUT);
    expect(prisma.spot.create).not.toHaveBeenCalled();
  });

  it('create persists a valid dayNumber and falls back to null when omitted or invalid', async () => {
    const { service, prisma } = createSpotsService();
    prisma.spot.create
      .mockResolvedValueOnce(sampleSpot({ dayNumber: 2 }))
      .mockResolvedValueOnce(sampleSpot({ dayNumber: null }))
      .mockResolvedValueOnce(sampleSpot({ dayNumber: null }));

    const created = await service.create(USER, 'trip-1', {
      name: 'Chợ Đà Lạt',
      lat: 11.9428,
      lng: 108.4374,
      dayNumber: 2,
    });
    expect(created.dayNumber).toBe(2);
    expect(prisma.spot.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        data: expect.objectContaining({ dayNumber: 2 }),
      }),
    );

    await service.create(USER, 'trip-1', {
      name: 'Chợ Đà Lạt',
      lat: 11.9428,
      lng: 108.4374,
    });
    expect(prisma.spot.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        data: expect.objectContaining({ dayNumber: null }),
      }),
    );

    await service.create(USER, 'trip-1', {
      name: 'Chợ Đà Lạt',
      lat: 11.9428,
      lng: 108.4374,
      dayNumber: 31,
    });
    expect(prisma.spot.create).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        data: expect.objectContaining({ dayNumber: null }),
      }),
    );
  });

  it('update persists dayNumber and clears it to null', async () => {
    const { service, prisma } = createSpotsService();
    prisma.spot.findFirst
      .mockResolvedValueOnce({
        id: 'spot-1',
        name: 'Chợ Đà Lạt',
        lat: 11.9428,
        lng: 108.4374,
        isCustomName: false,
      })
      .mockResolvedValueOnce({
        id: 'spot-1',
        name: 'Chợ Đà Lạt',
        lat: 11.9428,
        lng: 108.4374,
        isCustomName: false,
      });
    prisma.spot.update
      .mockResolvedValueOnce(sampleSpot({ dayNumber: 3 }))
      .mockResolvedValueOnce(sampleSpot({ dayNumber: null }));

    const assigned = await service.update(USER, 'trip-1', 'spot-1', { dayNumber: 3 });
    expect(assigned.dayNumber).toBe(3);
    expect(prisma.spot.update).toHaveBeenNthCalledWith(1, {
      where: { id: 'spot-1' },
      data: { dayNumber: 3 },
    });

    const cleared = await service.update(USER, 'trip-1', 'spot-1', { dayNumber: null });
    expect(cleared.dayNumber).toBeNull();
    expect(prisma.spot.update).toHaveBeenNthCalledWith(2, {
      where: { id: 'spot-1' },
      data: { dayNumber: null },
    });
  });

  it('update rejects reserved day cluster keys as manualClusterId', async () => {
    const { service, prisma } = createSpotsService();
    prisma.spot.findFirst.mockResolvedValue({
      id: 'spot-1',
      name: 'Chợ Đà Lạt',
      lat: 11.9428,
      lng: 108.4374,
      isCustomName: false,
    });

    await expect(
      service.update(USER, 'trip-1', 'spot-1', { manualClusterId: 'day-2' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.update(USER, 'trip-1', 'spot-1', { manualClusterId: 'day-2' }),
    ).rejects.toThrow(MessageCode.VALIDATION_INVALID_INPUT);
    expect(prisma.spot.update).not.toHaveBeenCalled();
  });

  it('update rejects renaming a locked spot when coordinates are unchanged', async () => {
    const { service, prisma } = createSpotsService();
    prisma.spot.findFirst.mockResolvedValue({
      id: 'spot-1',
      name: 'Chợ Đà Lạt',
      lat: 11.9428,
      lng: 108.4374,
      isCustomName: false,
    });

    await expect(
      service.update(USER, 'trip-1', 'spot-1', { name: 'Tên mới' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.update(USER, 'trip-1', 'spot-1', { name: 'Tên mới' }),
    ).rejects.toThrow(MessageCode.VALIDATION_INVALID_INPUT);

    expect(prisma.spot.update).not.toHaveBeenCalled();
  });

  it('update allows category/notes or identical name on a locked spot', async () => {
    const { service, prisma } = createSpotsService();
    prisma.spot.findFirst.mockResolvedValue({
      id: 'spot-1',
      name: 'Chợ Đà Lạt',
      lat: 11.9428,
      lng: 108.4374,
      isCustomName: false,
    });
    prisma.spot.update.mockResolvedValue(
      sampleSpot({ category: 'food', notes: 'Ghi chú', isCustomName: false }),
    );

    const updated = await service.update(USER, 'trip-1', 'spot-1', {
      category: 'food',
      notes: 'Ghi chú',
      name: 'Chợ Đà Lạt',
    });

    expect(prisma.spot.update).toHaveBeenCalledWith({
      where: { id: 'spot-1' },
      data: {
        name: 'Chợ Đà Lạt',
        category: 'food',
        notes: 'Ghi chú',
      },
    });
    expect(updated.category).toBe('food');
  });

  it('update allows renaming when custom, when location changes, or when unlocking', async () => {
    const { service, prisma } = createSpotsService();

    // Existing custom spot can be renamed
    prisma.spot.findFirst.mockResolvedValueOnce({
      id: 'spot-1',
      name: 'Điểm tự đặt',
      lat: 11.9,
      lng: 108.4,
      isCustomName: true,
    });
    prisma.spot.update.mockResolvedValueOnce(sampleSpot({ name: 'Tên mới', isCustomName: true }));
    await service.update(USER, 'trip-1', 'spot-1', { name: 'Tên mới' });
    expect(prisma.spot.update).toHaveBeenLastCalledWith({
      where: { id: 'spot-1' },
      data: { name: 'Tên mới' },
    });

    // Locked spot can change name when location changes (new map place)
    prisma.spot.findFirst.mockResolvedValueOnce({
      id: 'spot-1',
      name: 'Chợ Đà Lạt',
      lat: 11.9428,
      lng: 108.4374,
      isCustomName: false,
    });
    prisma.spot.update.mockResolvedValueOnce(
      sampleSpot({ name: 'Hồ Xuân Hương', lat: 11.94, lng: 108.44, isCustomName: false }),
    );
    await service.update(USER, 'trip-1', 'spot-1', {
      name: 'Hồ Xuân Hương',
      lat: 11.94,
      lng: 108.44,
    });
    expect(prisma.spot.update).toHaveBeenLastCalledWith({
      where: { id: 'spot-1' },
      data: { name: 'Hồ Xuân Hương', lat: 11.94, lng: 108.44 },
    });

    // Locked spot can be unlocked to custom name (and renamed)
    prisma.spot.findFirst.mockResolvedValueOnce({
      id: 'spot-1',
      name: 'Chợ Đà Lạt',
      lat: 11.9428,
      lng: 108.4374,
      isCustomName: false,
    });
    prisma.spot.update.mockResolvedValueOnce(
      sampleSpot({ name: 'Tên tự đặt', isCustomName: true }),
    );
    await service.update(USER, 'trip-1', 'spot-1', {
      name: 'Tên tự đặt',
      isCustomName: true,
    });
    expect(prisma.spot.update).toHaveBeenLastCalledWith({
      where: { id: 'spot-1' },
      data: { name: 'Tên tự đặt', isCustomName: true },
    });
  });
});

import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { HttpClient } from '../src/geo/http-client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { UTF8_BOM } from '../src/trips/trip-export.js';

describe('Travel Route Planner API (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const fetchMock = vi.fn<typeof fetch>();

  const userA = {
    email: `e2e-a-${Date.now()}@example.com`,
    displayName: 'User A',
    password: 'password123',
  };
  const userB = {
    email: `e2e-b-${Date.now()}@example.com`,
    displayName: 'User B',
    password: 'password123',
  };
  let tokenA = '';
  let tokenB = '';

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(HttpClient)
      .useValue({ fetch: fetchMock })
      .compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: false,
      }),
    );
    await app.init();
    prisma = app.get(PrismaService);

    const resA = await request(app.getHttpServer())
      .post('/auth/register')
      .send(userA)
      .expect(201);
    tokenA = (resA.body as { accessToken: string }).accessToken;

    const resB = await request(app.getHttpServer())
      .post('/auth/register')
      .send(userB)
      .expect(201);
    tokenB = (resB.body as { accessToken: string }).accessToken;
  });

  beforeEach(() => {
    fetchMock.mockReset();
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: { email: { in: [userA.email, userB.email] } },
    });
    await app.close();
  });

  it('GET /health is public and reports db connected', async () => {
    const res = await request(app.getHttpServer()).get('/health').expect(200);
    expect(res.body).toMatchObject({ status: 'ok', database: 'connected' });
  });

  it('enforces auth on protected routes and supports login + /auth/me', async () => {
    await request(app.getHttpServer()).get('/trips').expect(401);

    const loginRes = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: userA.email, password: userA.password })
      .expect(200);
    expect((loginRes.body as { accessToken: string }).accessToken).toBeTruthy();

    const meRes = await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(meRes.body).toMatchObject({ email: userA.email, displayName: userA.displayName });
  });

  it('seeds Da Lat, isolates users with 404, computes clusters, and round-trips export/import', async () => {
    const seedRes = await request(app.getHttpServer())
      .post('/trips/seed/dalat')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ title: 'Đà Lạt 3N2Đ' })
      .expect(201);

    const trip = seedRes.body as {
      id: string;
      baseName: string | null;
      spots: Array<{ id: string; visited: boolean }>;
    };
    expect(trip.baseName).toBe('Khách sạn: Chợ Đà Lạt');
    expect(trip.spots).toHaveLength(8);
    expect(trip.spots[0]?.visited).toBe(false);

    // Cross-user isolation returns 404
    await request(app.getHttpServer())
      .get(`/trips/${trip.id}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);

    // Update visited status on a spot
    const spotId = trip.spots[0]!.id;
    const patchSpotRes = await request(app.getHttpServer())
      .patch(`/trips/${trip.id}/spots/${spotId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ visited: true })
      .expect(200);
    expect((patchSpotRes.body as { visited: boolean }).visited).toBe(true);

    // Rename cluster
    const renameRes = await request(app.getHttpServer())
      .put(`/trips/${trip.id}/clusters/trung-tam`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ customName: 'Trung tâm (Ngày 1)' })
      .expect(200);
    expect(renameRes.body).toEqual({
      clusterKey: 'trung-tam',
      customName: 'Trung tâm (Ngày 1)',
    });

    // Compute clusters with OSRM fallback to Haversine
    fetchMock.mockRejectedValueOnce(new Error('osrm timeout'));
    const computeRes = await request(app.getHttpServer())
      .post(`/trips/${trip.id}/compute`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ algorithm: 'dbscan', profile: 'driving' })
      .expect(200);
    expect(computeRes.body).toMatchObject({
      algorithm: 'dbscan',
      route: { source: 'haversine', profile: 'driving' },
    });

    // Export CSV with UTF-8 BOM
    const csvRes = await request(app.getHttpServer())
      .get(`/trips/${trip.id}/export?format=csv`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(csvRes.text.startsWith(UTF8_BOM)).toBe(true);
    expect(csvRes.text).toContain('visited');

    // Export JSON and re-import as a new trip
    const jsonRes = await request(app.getHttpServer())
      .get(`/trips/${trip.id}/export?format=json`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    const exportedPayload = JSON.parse(jsonRes.text) as {
      version: number;
      trip: Record<string, unknown>;
    };
    const importRes = await request(app.getHttpServer())
      .post('/trips/import')
      .set('Authorization', `Bearer ${tokenA}`)
      .send(exportedPayload)
      .expect(201);
    const imported = importRes.body as {
      id: string;
      baseName: string | null;
      baseLat: number | null;
      spots: Array<{ visited: boolean }>;
    };
    expect(imported.id).not.toBe(trip.id);
    expect(imported.baseName).toBe('Khách sạn: Chợ Đà Lạt');
    expect(imported.baseLat).toBe(11.9404);
    expect(imported.spots.some((spot) => spot.visited)).toBe(true);
  });

  it('blocks SSRF URLs on POST /geo/resolve-link', async () => {
    await request(app.getHttpServer())
      .post('/geo/resolve-link')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ url: 'https://127.0.0.1:4001/health' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/geo/resolve-link')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ url: 'https://evil.example.com/map' })
      .expect(400);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns Haversine fallback on POST /geo/route when OSRM fails', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network error'));
    const res = await request(app.getHttpServer())
      .post('/geo/route')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        profile: 'walking',
        stops: [
          { lat: 11.9404, lng: 108.4419, name: 'Base' },
          { lat: 11.9428, lng: 108.4374, name: 'Chợ Đà Lạt' },
        ],
      })
      .expect(201);

    expect(res.body).toMatchObject({
      source: 'haversine',
      profile: 'walking',
    });
  });
});

import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { MessageCode } from '@travel-planner/shared';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AuthRateLimitGuard } from '../src/auth/auth-rate-limit.guard.js';
import { OAUTH_STATE_COOKIE_NAME, REFRESH_COOKIE_NAME } from '../src/auth/auth.cookies.js';
import { MailerService } from '../src/auth/mailer.service.js';
import { HttpClient } from '../src/geo/http-client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { DALAT_BASE } from '../src/trips/dalat-seed.js';
import { ShareRateLimitGuard } from '../src/trips/share-rate-limit.guard.js';
import { UTF8_BOM } from '../src/trips/trip-export.js';

describe('Travel Route Planner API (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let rateLimitGuard: AuthRateLimitGuard;
  let shareRateLimitGuard: ShareRateLimitGuard;
  let configService: ConfigService;
  const fetchMock = vi.fn<typeof fetch>();
  const sentResetEmails: Array<{ to: string; resetUrl: string; locale: 'vi' | 'en' }> = [];
  const sentVerificationEmails: Array<{ to: string; verifyUrl: string; locale: 'vi' | 'en' }> = [];
  const mailerMock = {
    buildFrontendActionUrl: (path: '/reset-password' | '/verify-email', rawToken: string) =>
      `http://localhost:5173${path}?token=${encodeURIComponent(rawToken)}`,
    sendPasswordResetEmail: vi.fn(async (params: { to: string; resetUrl: string; locale: 'vi' | 'en' }) => {
      sentResetEmails.push({ to: params.to, resetUrl: params.resetUrl, locale: params.locale });
      return { delivered: false, mode: 'console' as const };
    }),
    sendEmailVerificationEmail: vi.fn(
      async (params: { to: string; verifyUrl: string; locale: 'vi' | 'en' }) => {
        sentVerificationEmails.push({
          to: params.to,
          verifyUrl: params.verifyUrl,
          locale: params.locale,
        });
        return { delivered: false, mode: 'console' as const };
      },
    ),
  };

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

  /** Reads the `trp_refresh` value from a supertest response's Set-Cookie list. */
  function refreshCookieOf(response: request.Response): string | undefined {
    const cookies = response.get('Set-Cookie') ?? [];
    const match = cookies
      .map((cookie) => cookie.split(';')[0] ?? '')
      .find((pair) => pair.startsWith(`${REFRESH_COOKIE_NAME}=`));
    return match?.slice(REFRESH_COOKIE_NAME.length + 1);
  }

  function tokenFromActionUrl(url: string): string {
    const parsed = new URL(url);
    const token = parsed.searchParams.get('token');
    if (!token) {
      throw new Error(`Missing token in action URL: ${url}`);
    }
    return token;
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(HttpClient)
      .useValue({ fetch: fetchMock })
      .overrideProvider(MailerService)
      .useValue(mailerMock)
      .compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: false,
      }),
    );
    await app.init();
    prisma = app.get(PrismaService);
    configService = app.get(ConfigService);
    // The suite performs far more than 10 auth calls; the limiter has its own unit tests.
    rateLimitGuard = app.get(AuthRateLimitGuard);
    rateLimitGuard.disable();
    shareRateLimitGuard = app.get(ShareRateLimitGuard);
    shareRateLimitGuard.disable();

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
    rateLimitGuard.enable();
    shareRateLimitGuard.enable();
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
    expect(meRes.body).toMatchObject({
      email: userA.email,
      displayName: userA.displayName,
      emailVerified: false,
      hasPassword: true,
    });
  });

  it('POST /auth/login rejects wrong credentials with a message code', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: userA.email, password: 'definitely-wrong' })
      .expect(401);
    expect((res.body as { message: string }).message).toBe(
      MessageCode.AUTH_WRONG_CREDENTIALS,
    );

    const unknown = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: `ghost-${Date.now()}@example.com`, password: 'password123' })
      .expect(401);
    expect((unknown.body as { message: string }).message).toBe(
      MessageCode.AUTH_WRONG_CREDENTIALS,
    );
  });

  it('POST /auth/register rejects duplicate emails with a message code', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ ...userA, displayName: 'Trùng email' })
      .expect(409);
    expect((res.body as { message: string }).message).toBe(
      MessageCode.AUTH_DUPLICATE_EMAIL,
    );
  });

  it('sets a session refresh cookie and rotates it on /auth/refresh', async () => {
    const loginRes = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: userA.email, password: userA.password })
      .expect(200);

    const firstCookie = refreshCookieOf(loginRes);
    expect(firstCookie).toBeTruthy();
    const cookieHeader = loginRes.get('Set-Cookie') ?? [];
    expect(cookieHeader.join(';')).toContain(`${REFRESH_COOKIE_NAME}=`);
    expect(cookieHeader.join(';')).toContain('HttpOnly');
    expect(cookieHeader.join(';')).toContain('Path=/');
    // No rememberMe -> session cookie, so no Max-Age/Expires attribute.
    expect(cookieHeader.join(';').toLowerCase()).not.toContain('max-age');

    const rotated = await request(app.getHttpServer())
      .post('/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${firstCookie}`)
      .expect(200);

    const nextCookie = refreshCookieOf(rotated);
    expect(nextCookie).toBeTruthy();
    expect(nextCookie).not.toBe(firstCookie);
    expect((rotated.body as { accessToken: string }).accessToken).toBeTruthy();

    const meRes = await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${(rotated.body as { accessToken: string }).accessToken}`)
      .expect(200);
    expect(meRes.body).toMatchObject({ email: userA.email });

    // The consumed token can never be replayed.
    await request(app.getHttpServer())
      .post('/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${firstCookie}`)
      .expect(401);
  });

  it('sets a persistent cookie when rememberMe is true', async () => {
    const loginRes = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: userA.email, password: userA.password, rememberMe: true })
      .expect(200);

    const cookieHeader = (loginRes.get('Set-Cookie') ?? []).join(';');
    expect(cookieHeader.toLowerCase()).toContain('max-age');
  });

  it('POST /auth/refresh rejects a missing cookie', async () => {
    await request(app.getHttpServer()).post('/auth/refresh').expect(401);
  });

  it('POST /auth/logout revokes the cookie and clears it', async () => {
    const loginRes = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: userA.email, password: userA.password })
      .expect(200);
    const cookie = refreshCookieOf(loginRes);

    const logoutRes = await request(app.getHttpServer())
      .post('/auth/logout')
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${cookie}`)
      .expect(204);
    const cleared = (logoutRes.get('Set-Cookie') ?? []).join(';');
    expect(cleared).toContain(`${REFRESH_COOKIE_NAME}=;`);

    await request(app.getHttpServer())
      .post('/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${cookie}`)
      .expect(401);
  });

  it('PATCH /auth/me updates the display name and validates its length', async () => {
    const updated = await request(app.getHttpServer())
      .patch('/auth/me')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ displayName: '  Nguyễn Văn A  ' })
      .expect(200);
    expect(updated.body).toMatchObject({ displayName: 'Nguyễn Văn A' });

    await request(app.getHttpServer())
      .patch('/auth/me')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ displayName: '' })
      .expect(400);

    await request(app.getHttpServer())
      .patch('/auth/me')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ displayName: 'x'.repeat(81) })
      .expect(400);

    await request(app.getHttpServer())
      .patch('/auth/me')
      .send({ displayName: 'Không có token' })
      .expect(401);
  });

  it('POST /auth/change-password validates the current password and revokes other sessions', async () => {
    const other = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: userB.email, password: userB.password })
      .expect(200);
    const otherCookie = refreshCookieOf(other);

    // Wrong current password is rejected and keeps the sessions alive.
    await request(app.getHttpServer())
      .post('/auth/change-password')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ currentPassword: 'wrong-password', newPassword: 'new-password-123' })
      .expect(401);

    await request(app.getHttpServer())
      .post('/auth/change-password')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ currentPassword: userB.password, newPassword: 'short' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/auth/change-password')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ currentPassword: userB.password, newPassword: 'new-password-123' })
      .expect(204);

    const loginWithNewPassword = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: userB.email, password: 'new-password-123' })
      .expect(200);
    tokenB = (loginWithNewPassword.body as { accessToken: string }).accessToken;

    // The session created before the change is now revoked.
    await request(app.getHttpServer())
      .post('/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${otherCookie}`)
      .expect(401);

    // Restore the original password so later tests keep working.
    await request(app.getHttpServer())
      .post('/auth/change-password')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ currentPassword: 'new-password-123', newPassword: userB.password })
      .expect(204);
  });

  it('POST /auth/logout-all revokes every session for the current user', async () => {
    const first = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: userA.email, password: userA.password })
      .expect(200);
    const second = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: userA.email, password: userA.password })
      .expect(200);

    const accessToken = (first.body as { accessToken: string }).accessToken;
    await request(app.getHttpServer())
      .post('/auth/logout-all')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(204);

    for (const response of [first, second]) {
      const cookie = refreshCookieOf(response);
      await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', `${REFRESH_COOKIE_NAME}=${cookie}`)
        .expect(401);
    }

    // The suite's shared token still authenticates (stateless JWT) but its
    // refresh cookie family is gone, so re-login restores a usable session.
    const again = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: userA.email, password: userA.password })
      .expect(200);
    tokenA = (again.body as { accessToken: string }).accessToken;
  });

  it('rate limits /auth/login after 10 attempts from the same IP', async () => {
    rateLimitGuard.enable();
    try {
      for (let attempt = 0; attempt < 10; attempt += 1) {
        await request(app.getHttpServer()).post('/auth/login').send({ email: 'x@example.com' });
      }
      const limited = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: userA.email, password: userA.password })
        .expect(429);
      expect((limited.body as { message: string }).message).toBe(
        MessageCode.AUTH_RATE_LIMITED,
      );
    } finally {
      rateLimitGuard.disable();
    }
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
      .put(`/trips/${trip.id}/clusters/cluster-1`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ customName: 'Trung tâm (Ngày 1)' })
      .expect(200);
    expect(renameRes.body).toEqual({
      clusterKey: 'cluster-1',
      customName: 'Trung tâm (Ngày 1)',
      customOrder: [],
      dayNumber: null,
      startTime: null,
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
      title: string;
      baseName: string | null;
      baseLat: number | null;
      spots: Array<{ visited: boolean }>;
    };
    expect(imported.id).not.toBe(trip.id);
    expect(imported.title).toBe('Đà Lạt 3N2Đ (2)');
    expect(imported.baseName).toBe('Khách sạn: Chợ Đà Lạt');
    expect(imported.baseLat).toBe(DALAT_BASE.lat);
    expect(imported.spots.some((spot) => spot.visited)).toBe(true);
  });

  it('creates a trip with spots atomically and rejects duplicate titles', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/trips')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        title: 'Trip có sẵn điểm',
        base: { lat: 11.9404, lng: 108.4419 },
        baseName: 'Khách sạn trung tâm',
        spots: [
          { name: 'Quán cà phê A', lat: 11.9428, lng: 108.4374, category: 'cafe' },
          { name: 'Điểm ngắm cảnh B', lat: 11.95, lng: 108.45, category: 'landmark' },
        ],
      })
      .expect(201);

    const created = createRes.body as {
      id: string;
      title: string;
      baseName: string | null;
      spots: Array<{ name: string; sortOrder: number; category: string }>;
    };
    expect(created.title).toBe('Trip có sẵn điểm');
    expect(created.baseName).toBe('Khách sạn trung tâm');
    expect(created.spots).toHaveLength(2);
    expect(created.spots.map((spot) => spot.sortOrder)).toEqual([0, 1]);
    expect(created.spots[0]?.name).toBe('Quán cà phê A');
    expect(created.spots[0]?.category).toBe('cafe');

    const duplicateRes = await request(app.getHttpServer())
      .post('/trips')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ title: 'trip có sẵn điểm' })
      .expect(409);
    expect((duplicateRes.body as { message: string }).message).toBe(
      MessageCode.TRIP_DUPLICATE_TITLE,
    );

    const renameRes = await request(app.getHttpServer())
      .patch(`/trips/${created.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ title: 'Đà Lạt 3N2Đ' })
      .expect(409);
    expect((renameRes.body as { message: string }).message).toBe(
      MessageCode.TRIP_DUPLICATE_TITLE,
    );
  });

  it('reorders cluster spots, reloads, resets, and preserves order on rename', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/trips')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        title: 'Trip đổi thứ tự',
        spots: [
          { name: 'A', lat: 11.94, lng: 108.44 },
          { name: 'B', lat: 11.95, lng: 108.45 },
          { name: 'C', lat: 11.96, lng: 108.46 },
        ],
      })
      .expect(201);
    const trip = createRes.body as { id: string; spots: Array<{ id: string }> };
    const [s1, s2, s3] = trip.spots.map((spot) => spot.id);

    const orderRes = await request(app.getHttpServer())
      .put(`/trips/${trip.id}/clusters/cluster-1/order`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ spotIds: [s3, s1, s2, s3] })
      .expect(200);
    expect(orderRes.body).toEqual({
      clusterKey: 'cluster-1',
      customName: '',
      customOrder: [s3, s1, s2],
      dayNumber: null,
      startTime: null,
    });

    const reload = await request(app.getHttpServer())
      .get(`/trips/${trip.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    const meta = (reload.body as {
      clusterMeta: Array<{ clusterKey: string; customOrder: string[] }>;
    }).clusterMeta;
    expect(meta.find((entry) => entry.clusterKey === 'cluster-1')?.customOrder).toEqual([
      s3,
      s1,
      s2,
    ]);

    const renameRes = await request(app.getHttpServer())
      .put(`/trips/${trip.id}/clusters/cluster-1`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ customName: 'Ngày 1' })
      .expect(200);
    expect(renameRes.body).toEqual({
      clusterKey: 'cluster-1',
      customName: 'Ngày 1',
      customOrder: [s3, s1, s2],
      dayNumber: null,
      startTime: null,
    });

    const resetRes = await request(app.getHttpServer())
      .put(`/trips/${trip.id}/clusters/cluster-1/order`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ spotIds: [] })
      .expect(200);
    expect(resetRes.body).toEqual({
      clusterKey: 'cluster-1',
      customName: 'Ngày 1',
      customOrder: [],
      dayNumber: null,
      startTime: null,
    });

    await request(app.getHttpServer())
      .put(`/trips/${trip.id}/clusters/cluster-1/order`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ spotIds: [s1, s2] })
      .expect(404);

    await request(app.getHttpServer())
      .put(`/trips/${trip.id}/clusters/cluster-1/order`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ spotIds: [s1, '00000000-0000-0000-0000-000000000000'] })
      .expect(404);
  });

  it('sets and clears startDate via PATCH /trips/:id and rejects invalid calendar dates', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/trips')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ title: 'Trip có ngày khởi hành' })
      .expect(201);
    const trip = createRes.body as { id: string; startDate: string | null };
    expect(trip.startDate).toBeNull();

    const setRes = await request(app.getHttpServer())
      .patch(`/trips/${trip.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ startDate: '2026-12-20' })
      .expect(200);
    expect((setRes.body as { startDate: string | null }).startDate).toBe('2026-12-20');

    const reload = await request(app.getHttpServer())
      .get(`/trips/${trip.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect((reload.body as { startDate: string | null }).startDate).toBe('2026-12-20');

    const clearRes = await request(app.getHttpServer())
      .patch(`/trips/${trip.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ startDate: null })
      .expect(200);
    expect((clearRes.body as { startDate: string | null }).startDate).toBeNull();

    const invalidRes = await request(app.getHttpServer())
      .patch(`/trips/${trip.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ startDate: '2026-02-30' })
      .expect(400);
    expect((invalidRes.body as { message: string }).message).toBe(
      MessageCode.VALIDATION_INVALID_INPUT,
    );
  });

  it('schedules clusters and validates dayNumber/startTime, including cross-user 404', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/trips')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ title: 'Trip lịch trình' })
      .expect(201);
    const trip = createRes.body as { id: string };

    const scheduleRes = await request(app.getHttpServer())
      .put(`/trips/${trip.id}/clusters/cluster-1/schedule`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ dayNumber: 2, startTime: '08:30' })
      .expect(200);
    expect(scheduleRes.body).toEqual({
      clusterKey: 'cluster-1',
      customName: '',
      customOrder: [],
      dayNumber: 2,
      startTime: '08:30',
    });

    for (const payload of [
      { dayNumber: 0 },
      { dayNumber: 31 },
      { startTime: '25:00' },
    ]) {
      await request(app.getHttpServer())
        .put(`/trips/${trip.id}/clusters/cluster-1/schedule`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send(payload)
        .expect(400);
    }

    await request(app.getHttpServer())
      .put(`/trips/${trip.id}/clusters/cluster-1/schedule`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ dayNumber: 1, startTime: '09:00' })
      .expect(404);
  });

  it('assigns spot days in batch and deletes a day via itinerary endpoints', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/trips')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        title: 'Trip gán ngày',
        spots: [
          { name: 'Điểm A', lat: 11.94, lng: 108.44 },
          { name: 'Điểm B', lat: 11.95, lng: 108.45 },
        ],
      })
      .expect(201);
    const trip = createRes.body as {
      id: string;
      spots: Array<{ id: string; dayNumber: number | null }>;
    };
    const spotA = trip.spots[0]!.id;
    const spotB = trip.spots[1]!.id;
    expect(trip.spots.every((spot) => spot.dayNumber === null)).toBe(true);

    const assignRes = await request(app.getHttpServer())
      .put(`/trips/${trip.id}/spots/days`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        assignments: [
          { spotId: spotA, dayNumber: 1 },
          { spotId: spotB, dayNumber: 3 },
        ],
        dayStartTimes: [{ dayNumber: 1, startTime: '08:30' }],
      })
      .expect(200);
    const assigned = assignRes.body as {
      spots: Array<{ id: string; dayNumber: number | null }>;
      clusterMeta: Array<{ clusterKey: string; startTime: string | null }>;
    };
    expect(assigned.spots.find((spot) => spot.id === spotA)?.dayNumber).toBe(1);
    expect(assigned.spots.find((spot) => spot.id === spotB)?.dayNumber).toBe(3);
    expect(
      assigned.clusterMeta.find((meta) => meta.clusterKey === 'day-1'),
    ).toMatchObject({ startTime: '08:30' });

    const deleteRes = await request(app.getHttpServer())
      .delete(`/trips/${trip.id}/days/1`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    const afterDelete = deleteRes.body as {
      spots: Array<{ id: string; dayNumber: number | null }>;
      clusterMeta: Array<{ clusterKey: string }>;
    };
    expect(afterDelete.spots.find((spot) => spot.id === spotA)?.dayNumber).toBeNull();
    expect(afterDelete.spots.find((spot) => spot.id === spotB)?.dayNumber).toBe(2);
    expect(afterDelete.clusterMeta.some((meta) => meta.clusterKey === 'day-1')).toBe(false);

    await request(app.getHttpServer())
      .delete(`/trips/${trip.id}/days/abc`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(400);

    await request(app.getHttpServer())
      .put(`/trips/${trip.id}/spots/days`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ assignments: [{ spotId: spotA, dayNumber: 1 }] })
      .expect(404);
  });

  it('preserves cluster schedule when resetting the custom order', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/trips')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        title: 'Trip giữ lịch trình',
        spots: [{ name: 'Điểm A', lat: 11.94, lng: 108.44 }],
      })
      .expect(201);
    const trip = createRes.body as { id: string; spots: Array<{ id: string }> };
    const spotId = trip.spots[0]!.id;

    await request(app.getHttpServer())
      .put(`/trips/${trip.id}/clusters/cluster-1/schedule`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ dayNumber: 1, startTime: '07:45' })
      .expect(200);

    const orderRes = await request(app.getHttpServer())
      .put(`/trips/${trip.id}/clusters/cluster-1/order`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ spotIds: [spotId] })
      .expect(200);
    expect(orderRes.body).toEqual({
      clusterKey: 'cluster-1',
      customName: '',
      customOrder: [spotId],
      dayNumber: 1,
      startTime: '07:45',
    });

    const resetRes = await request(app.getHttpServer())
      .put(`/trips/${trip.id}/clusters/cluster-1/order`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ spotIds: [] })
      .expect(200);
    expect(resetRes.body).toEqual({
      clusterKey: 'cluster-1',
      customName: '',
      customOrder: [],
      dayNumber: 1,
      startTime: '07:45',
    });

    const reload = await request(app.getHttpServer())
      .get(`/trips/${trip.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    const meta = (reload.body as {
      clusterMeta: Array<{
        clusterKey: string;
        dayNumber: number | null;
        startTime: string | null;
      }>;
    }).clusterMeta.find((entry) => entry.clusterKey === 'cluster-1');
    expect(meta).toMatchObject({ dayNumber: 1, startTime: '07:45' });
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

  describe('Trip Sharing (/trips/:id/share & /shared/:token)', () => {
    it('shares live, regenerates, clones safely, revokes, and rate-limits anonymous reads', async () => {
      // 1. User A creates a trip with a visited spot and cluster meta.
      const createRes = await request(app.getHttpServer())
        .post('/trips')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          title: 'Shared Trip',
          spots: [
            {
              name: 'Quán cà phê chia sẻ',
              lat: 11.94,
              lng: 108.44,
              category: 'cafe',
              notes: 'Ghi chú',
              openingHours: '07:00 – 22:00',
            },
          ],
        })
        .expect(201);
      const trip = createRes.body as {
        id: string;
        spots: Array<{ id: string; visited: boolean }>;
      };
      const sourceSpotId = trip.spots[0]!.id;

      await request(app.getHttpServer())
        .patch(`/trips/${trip.id}/spots/${sourceSpotId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ visited: true })
        .expect(200);

      await request(app.getHttpServer())
        .put(`/trips/${trip.id}/clusters/cluster-1`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ customName: 'Cụm chia sẻ' })
        .expect(200);
      await request(app.getHttpServer())
        .put(`/trips/${trip.id}/clusters/cluster-1/order`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ spotIds: [sourceSpotId] })
        .expect(200);
      await request(app.getHttpServer())
        .put(`/trips/${trip.id}/clusters/cluster-1/schedule`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ dayNumber: 2, startTime: '08:30' })
        .expect(200);

      // 2. User B cannot change sharing settings on User A's trip.
      const crossRes = await request(app.getHttpServer())
        .post(`/trips/${trip.id}/share`)
        .set('Authorization', `Bearer ${tokenB}`)
        .send({ enabled: true })
        .expect(404);
      expect((crossRes.body as { message: string }).message).toBe(
        MessageCode.TRIP_NOT_FOUND,
      );

      // 3. User A enables sharing.
      const enableRes = await request(app.getHttpServer())
        .post(`/trips/${trip.id}/share`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ enabled: true })
        .expect(200);
      const enabled = enableRes.body as {
        enabled: boolean;
        shareToken: string | null;
        sharedAt: string | null;
      };
      expect(enabled.enabled).toBe(true);
      expect(enabled.shareToken).toMatch(/^[A-Za-z0-9_-]{16}$/);
      expect(enabled.sharedAt).toBeTruthy();
      const firstToken = enabled.shareToken!;

      // 4. Anonymous read returns a sanitized, uncached payload.
      const meA = await request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);
      const ownerDisplayName = (meA.body as { displayName: string }).displayName;

      const sharedRes = await request(app.getHttpServer())
        .get(`/shared/${firstToken}`)
        .expect(200);
      expect(sharedRes.headers['cache-control']).toBe('no-store');
      const sharedBody = sharedRes.body as Record<string, unknown> & {
        title: string;
        ownerDisplayName: string | null;
        spots: Array<Record<string, unknown>>;
        clusterMeta: Array<Record<string, unknown>>;
      };
      expect(sharedBody.ownerDisplayName).toBe(ownerDisplayName);
      expect(sharedBody.title).toBe('Shared Trip');
      expect(sharedBody).not.toHaveProperty('id');
      expect(sharedBody).not.toHaveProperty('userId');
      expect(sharedBody).not.toHaveProperty('email');
      expect(sharedBody.spots[0]).not.toHaveProperty('visited');
      expect(JSON.stringify(sharedBody)).not.toContain(userA.email);
      expect(sharedBody.clusterMeta[0]).toMatchObject({
        clusterKey: 'cluster-1',
        customName: 'Cụm chia sẻ',
        customOrder: [sourceSpotId],
        dayNumber: 2,
        startTime: '08:30',
      });

      // 5. Live updates are reflected immediately.
      const updatedTitle = 'Shared Trip Live Updated';
      await request(app.getHttpServer())
        .patch(`/trips/${trip.id}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ title: updatedTitle })
        .expect(200);
      const liveRes = await request(app.getHttpServer())
        .get(`/shared/${firstToken}`)
        .expect(200);
      expect((liveRes.body as { title: string }).title).toBe(updatedTitle);

      // 6. Regenerating invalidates the old token and activates the new one.
      const regenRes = await request(app.getHttpServer())
        .post(`/trips/${trip.id}/share`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ enabled: true, regenerate: true })
        .expect(200);
      const regenerated = regenRes.body as {
        enabled: boolean;
        shareToken: string | null;
        sharedAt: string | null;
      };
      expect(regenerated.enabled).toBe(true);
      expect(regenerated.shareToken).toBeTruthy();
      expect(regenerated.shareToken).not.toBe(firstToken);
      const newToken = regenerated.shareToken!;

      await request(app.getHttpServer()).get(`/shared/${firstToken}`).expect(404);
      await request(app.getHttpServer()).get(`/shared/${newToken}`).expect(200);

      // 7. Cloning requires auth and creates an independent copy for User B.
      await request(app.getHttpServer())
        .post(`/shared/${newToken}/clone`)
        .expect(401);

      const meB = await request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(200);
      const userBId = (meB.body as { id: string }).id;

      const cloneRes = await request(app.getHttpServer())
        .post(`/shared/${newToken}/clone`)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(201);
      const cloned = cloneRes.body as {
        id: string;
        userId: string;
        title: string;
        shareToken: string | null;
        sharedAt: string | null;
        spots: Array<{
          id: string;
          visited: boolean;
          openingHours: string | null;
          notes: string | null;
        }>;
        clusterMeta: Array<{
          clusterKey: string;
          customName: string;
          customOrder: string[];
          dayNumber: number | null;
          startTime: string | null;
        }>;
      };
      expect(cloned.id).not.toBe(trip.id);
      expect(cloned.userId).toBe(userBId);
      expect(cloned.shareToken).toBeNull();
      expect(cloned.sharedAt).toBeNull();
      expect(cloned.title).toBe(updatedTitle);
      expect(cloned.spots).toHaveLength(1);
      expect(cloned.spots[0]?.visited).toBe(false);
      expect(cloned.spots[0]?.notes).toBe('Ghi chú');
      expect(cloned.spots[0]?.openingHours).toBe('07:00 – 22:00');
      expect(cloned.spots[0]?.id).not.toBe(sourceSpotId);
      const clonedSpotId = cloned.spots[0]!.id;
      const clonedMeta = cloned.clusterMeta.find(
        (entry) => entry.clusterKey === 'cluster-1',
      );
      expect(clonedMeta).toMatchObject({
        customName: 'Cụm chia sẻ',
        customOrder: [clonedSpotId],
        dayNumber: 2,
        startTime: '08:30',
      });
      expect(clonedMeta?.customOrder).not.toContain(sourceSpotId);

      // 8. Cloning again suffixes the duplicate title.
      const secondCloneRes = await request(app.getHttpServer())
        .post(`/shared/${newToken}/clone`)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(201);
      expect((secondCloneRes.body as { title: string }).title).toBe(
        `${updatedTitle} (2)`,
      );

      // 9. Disabling sharing revokes both read and clone endpoints.
      const disableRes = await request(app.getHttpServer())
        .post(`/trips/${trip.id}/share`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ enabled: false })
        .expect(200);
      expect(disableRes.body).toEqual({
        enabled: false,
        shareToken: null,
        sharedAt: null,
      });
      await request(app.getHttpServer()).get(`/shared/${newToken}`).expect(404);
      const cloneAfterDisable = await request(app.getHttpServer())
        .post(`/shared/${newToken}/clone`)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(404);
      expect((cloneAfterDisable.body as { message: string }).message).toBe(
        MessageCode.SHARE_NOT_FOUND,
      );

      // 10. Anonymous reads are rate limited after 60 requests per minute.
      shareRateLimitGuard.enable();
      shareRateLimitGuard.reset();
      try {
        for (let attempt = 0; attempt < 60; attempt += 1) {
          const res = await request(app.getHttpServer()).get(`/shared/${newToken}`);
          expect(res.status).not.toBe(429);
        }
        const limited = await request(app.getHttpServer())
          .get(`/shared/${newToken}`)
          .expect(429);
        expect((limited.body as { message: string }).message).toBe(
          MessageCode.SHARE_RATE_LIMITED,
        );
      } finally {
        shareRateLimitGuard.disable();
      }
    });
  });

  describe('Password reset & email verification', () => {
    it('verifies email, blocks resend after verification, and supports password reset', async () => {
      const email = `e2e-verify-${Date.now()}@example.com`;
      const password = 'password123';
      const newPassword = 'new-password-456';

      const registerRes = await request(app.getHttpServer())
        .post('/auth/register')
        .send({ email, displayName: 'Verify User', password, locale: 'en' })
        .expect(201);

      const accessToken = (registerRes.body as { accessToken: string }).accessToken;
      const refreshCookie = refreshCookieOf(registerRes);
      expect(refreshCookie).toBeTruthy();

      const verificationMail = [...sentVerificationEmails]
        .reverse()
        .find((entry) => entry.to === email);
      expect(verificationMail).toBeDefined();
      expect(verificationMail?.locale).toBe('en');

      await request(app.getHttpServer())
        .post('/auth/verify-email')
        .send({ token: tokenFromActionUrl(verificationMail!.verifyUrl) })
        .expect(204);

      const meRes = await request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(meRes.body).toMatchObject({
        email,
        emailVerified: true,
        hasPassword: true,
      });

      const resendRes = await request(app.getHttpServer())
        .post('/auth/resend-verification')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ locale: 'vi' })
        .expect(400);
      expect((resendRes.body as { message: string }).message).toBe(
        MessageCode.AUTH_EMAIL_ALREADY_VERIFIED,
      );

      await request(app.getHttpServer())
        .post('/auth/forgot-password')
        .send({ email: `missing-${Date.now()}@example.com`, locale: 'en' })
        .expect(204);

      const resetCountBefore = sentResetEmails.length;
      await request(app.getHttpServer())
        .post('/auth/forgot-password')
        .send({ email, locale: 'vi' })
        .expect(204);
      expect(sentResetEmails.length).toBe(resetCountBefore + 1);
      const resetMail = sentResetEmails[sentResetEmails.length - 1];
      expect(resetMail?.to).toBe(email);
      expect(resetMail?.locale).toBe('vi');
      const resetToken = tokenFromActionUrl(resetMail!.resetUrl);

      await request(app.getHttpServer())
        .post('/auth/reset-password')
        .send({ token: resetToken, newPassword })
        .expect(204);

      await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', `${REFRESH_COOKIE_NAME}=${refreshCookie}`)
        .expect(401);

      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email, password })
        .expect(401);

      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email, password: newPassword })
        .expect(200);

      const replayRes = await request(app.getHttpServer())
        .post('/auth/reset-password')
        .send({ token: resetToken, newPassword: 'another-password-789' })
        .expect(400);
      expect((replayRes.body as { message: string }).message).toBe(
        MessageCode.AUTH_TOKEN_INVALID_OR_EXPIRED,
      );

      await prisma.user.deleteMany({ where: { email } });
    });
  });

  describe('Google OAuth', () => {
    beforeEach(() => {
      configService.set('GOOGLE_CLIENT_ID', '');
      configService.set('GOOGLE_CLIENT_SECRET', '');
      configService.set('GOOGLE_CALLBACK_URL', '');
    });

    afterEach(() => {
      configService.set('GOOGLE_CLIENT_ID', '');
      configService.set('GOOGLE_CLIENT_SECRET', '');
      configService.set('GOOGLE_CALLBACK_URL', '');
    });

    it('GET /auth/providers reports google disabled when unconfigured', async () => {
      const res = await request(app.getHttpServer()).get('/auth/providers').expect(200);
      expect(res.body).toEqual({ google: false });
    });

    it('GET /auth/google redirects with AUTH_GOOGLE_NOT_CONFIGURED when unconfigured', async () => {
      const res = await request(app.getHttpServer()).get('/auth/google').expect(302);
      expect(res.headers.location).toContain('oauth_error=AUTH_GOOGLE_NOT_CONFIGURED');
    });

    it('GET /auth/google/callback?error=access_denied redirects and clears the oauth state cookie', async () => {
      configService.set('GOOGLE_CLIENT_ID', 'e2e-client-id');
      configService.set('GOOGLE_CLIENT_SECRET', 'e2e-client-secret');
      configService.set('GOOGLE_CALLBACK_URL', 'http://localhost:4001/auth/google/callback');

      const res = await request(app.getHttpServer())
        .get('/auth/google/callback?error=access_denied')
        .expect(302);

      expect(res.headers.location).toContain('oauth_error=AUTH_GOOGLE_CANCELLED');
      const cookies = (res.get('Set-Cookie') ?? []).join(';');
      expect(cookies).toContain(`${OAUTH_STATE_COOKIE_NAME}=;`);
    });

    it('GET /auth/google/callback without code or state redirects with AUTH_GOOGLE_INVALID_STATE', async () => {
      configService.set('GOOGLE_CLIENT_ID', 'e2e-client-id');
      configService.set('GOOGLE_CLIENT_SECRET', 'e2e-client-secret');
      configService.set('GOOGLE_CALLBACK_URL', 'http://localhost:4001/auth/google/callback');

      const res = await request(app.getHttpServer()).get('/auth/google/callback').expect(302);

      expect(res.headers.location).toContain('oauth_error=AUTH_GOOGLE_INVALID_STATE');
    });
  });
});

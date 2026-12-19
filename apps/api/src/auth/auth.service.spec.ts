import { ConflictException, UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import { MessageCode } from '@travel-planner/shared';
import bcrypt from 'bcryptjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuthRateLimitGuard, RATE_LIMIT_MAX_ATTEMPTS } from './auth-rate-limit.guard.js';
import {
  AuthService,
  REMEMBER_ME_TTL_MS,
  SESSION_TTL_MS,
  hashToken,
  normalizeEmail,
  parseExpiresInSeconds,
} from './auth.service.js';
import type { UserRecord } from './auth.types.js';

interface FakeRefreshTokenRow {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  userAgent: string | null;
  createdAt: Date;
}

function makeUser(overrides: Partial<UserRecord> = {}): UserRecord {
  return {
    id: 'user-1',
    email: 'a@example.com',
    displayName: 'An',
    passwordHash: null,
    emailVerifiedAt: null,
    googleId: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

/**
 * Builds an `AuthService` backed by in-memory delegates. The refresh-token
 * delegate behaves like the real table: `findUnique` by hash, `updateMany`
 * honoring the `revokedAt: null` guard, and `create` appending a new row.
 */
function createAuthService(overrides?: { expiresIn?: string }) {
  const rows: FakeRefreshTokenRow[] = [];
  let rowId = 0;

  const userDelegate = {
    create: vi.fn(),
    findUnique: vi.fn(),
    update: vi.fn(),
  };

  const refreshTokenDelegate = {
    create: vi.fn(
      (args: { data: Omit<FakeRefreshTokenRow, 'id' | 'revokedAt' | 'createdAt'> }) => {
        rowId += 1;
        const row: FakeRefreshTokenRow = {
          id: `rt-${rowId}`,
          revokedAt: null,
          createdAt: new Date(),
          ...args.data,
        };
        rows.push(row);
        return Promise.resolve(row);
      },
    ),
    findUnique: vi.fn((args: { where: { tokenHash: string } }) => {
      const found = rows.find((row) => row.tokenHash === args.where.tokenHash);
      return Promise.resolve(found ?? null);
    }),
    updateMany: vi.fn(
      (args: {
        where: {
          id?: string;
          userId?: string;
          tokenHash?: string | { not: string };
          revokedAt?: null;
        };
        data: { revokedAt: Date };
      }) => {
        const { id, tokenHash, userId, revokedAt } = args.where;
        const matches = rows.filter((row) => {
          if (revokedAt === null && row.revokedAt !== null) {
            return false;
          }
          if (id !== undefined && row.id !== id) {
            return false;
          }
          if (userId !== undefined && row.userId !== userId) {
            return false;
          }
          if (typeof tokenHash === 'string' && row.tokenHash !== tokenHash) {
            return false;
          }
          if (typeof tokenHash === 'object' && row.tokenHash === tokenHash.not) {
            return false;
          }
          return true;
        });
        matches.forEach((row) => {
          row.revokedAt = args.data.revokedAt;
        });
        return Promise.resolve({ count: matches.length });
      },
    ),
  };

  const prisma = {
    user: userDelegate,
    refreshToken: refreshTokenDelegate,
  } as unknown as PrismaService;

  const jwt = {
    sign: vi.fn().mockReturnValue('mock-jwt-token'),
    verifyAsync: vi.fn(),
  } as unknown as JwtService;

  const config = {
    get: vi.fn().mockReturnValue(overrides?.expiresIn ?? '15m'),
  } as unknown as ConfigService;

  return {
    service: new AuthService(prisma, jwt, config),
    rows,
    userDelegate,
    refreshTokenDelegate,
    jwt,
  };
}

describe('AuthService helpers', () => {
  it('normalizes emails and parses expiresIn durations', () => {
    expect(normalizeEmail('  User@Example.COM ')).toBe('user@example.com');
    expect(parseExpiresInSeconds('7d')).toBe(7 * 86_400);
    expect(parseExpiresInSeconds('2h')).toBe(7_200);
    expect(parseExpiresInSeconds('30m')).toBe(1_800);
    expect(parseExpiresInSeconds('90s')).toBe(90);
    expect(parseExpiresInSeconds('15m')).toBe(900);
  });

  it('falls back to 15 minutes for an unparsable duration', () => {
    expect(parseExpiresInSeconds('invalid')).toBe(900);
  });

  it('hashes tokens with sha-256 so the raw value is never stored', () => {
    expect(hashToken('raw-token')).toBe(hashToken('raw-token'));
    expect(hashToken('raw-token')).not.toBe(hashToken('other-token'));
    expect(hashToken('raw-token')).toHaveLength(64);
  });
});

describe('AuthService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('registers a user, issues a 15m access token and a hashed refresh row', async () => {
    const { service, userDelegate, refreshTokenDelegate } = createAuthService();
    const created = makeUser({ passwordHash: 'hash' });
    userDelegate.create.mockResolvedValue(created);

    const result = await service.register({
      email: ' A@Example.com ',
      displayName: ' An ',
      password: 'password123',
    });

    expect(userDelegate.create).toHaveBeenCalledTimes(1);
    expect(result.accessToken).toBe('mock-jwt-token');
    expect(result.expiresIn).toBe(900);
    expect(result.user).toEqual({
      id: 'user-1',
      email: 'a@example.com',
      displayName: 'An',
      createdAt: created.createdAt.toISOString(),
      emailVerified: false,
      hasPassword: true,
      googleLinked: false,
    });
    expect(result.refreshToken).toHaveLength(43);
    expect(result.rememberMe).toBe(false);

    const stored = refreshTokenDelegate.create.mock.calls[0]?.[0].data;
    expect(stored.tokenHash).toBe(hashToken(result.refreshToken));
    expect(stored.tokenHash).not.toBe(result.refreshToken);
    const ttl = stored.expiresAt.getTime() - Date.now();
    expect(ttl).toBeGreaterThan(SESSION_TTL_MS - 5_000);
    expect(ttl).toBeLessThanOrEqual(SESSION_TTL_MS);
  });

  it('gives remember-me sessions a 30 day refresh expiry', async () => {
    const { service, userDelegate, refreshTokenDelegate } = createAuthService();
    userDelegate.create.mockResolvedValue(makeUser({ passwordHash: 'hash' }));

    const result = await service.register(
      { email: 'a@example.com', displayName: 'An', password: 'password123' },
      { rememberMe: true },
    );

    expect(result.rememberMe).toBe(true);
    const stored = refreshTokenDelegate.create.mock.calls[0]?.[0].data;
    const ttl = stored.expiresAt.getTime() - Date.now();
    expect(ttl).toBeGreaterThan(REMEMBER_ME_TTL_MS - 5_000);
    expect(ttl).toBeLessThanOrEqual(REMEMBER_ME_TTL_MS);
  });

  it('maps Prisma unique violation P2002 to ConflictException', async () => {
    const { service, userDelegate } = createAuthService();
    userDelegate.create.mockRejectedValue({ code: 'P2002' });

    await expect(
      service.register({
        email: 'dup@example.com',
        displayName: 'Dup',
        password: 'password123',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects login when the password does not match', async () => {
    const { service, userDelegate } = createAuthService();
    userDelegate.findUnique.mockResolvedValue(
      makeUser({ passwordHash: await bcrypt.hash('correct-password', 4) }),
    );

    await expect(
      service.login({ email: 'a@example.com', password: 'wrong-password' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects login for accounts without a password', async () => {
    const { service, userDelegate } = createAuthService();
    userDelegate.findUnique.mockResolvedValue(makeUser({ passwordHash: null }));

    await expect(
      service.login({ email: 'a@example.com', password: 'password123' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects unknown emails without leaking which field failed', async () => {
    const { service, userDelegate } = createAuthService();
    userDelegate.findUnique.mockResolvedValue(null);

    const error = await service
      .login({ email: 'ghost@example.com', password: 'password123' })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(UnauthorizedException);
    expect((error as UnauthorizedException).message).toBe(
      MessageCode.AUTH_WRONG_CREDENTIALS,
    );
  });

  it('rotates a refresh token: the old row is revoked and a new one is issued', async () => {
    const { service, userDelegate, refreshTokenDelegate, rows } = createAuthService();
    userDelegate.create.mockResolvedValue(makeUser({ passwordHash: 'hash' }));
    const first = await service.register({
      email: 'a@example.com',
      displayName: 'An',
      password: 'password123',
    });

    userDelegate.findUnique.mockResolvedValue(makeUser({ passwordHash: 'hash' }));
    const rotated = await service.refresh(first.refreshToken);

    expect(rotated.refreshToken).not.toBe(first.refreshToken);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.revokedAt).toBeInstanceOf(Date);
    expect(rows[1]?.revokedAt).toBeNull();
    expect(rows[1]?.tokenHash).toBe(hashToken(rotated.refreshToken));
    expect(refreshTokenDelegate.create).toHaveBeenCalledTimes(2);
  });

  it('rejects a refresh token that was already used', async () => {
    const { service, userDelegate } = createAuthService();
    userDelegate.create.mockResolvedValue(makeUser({ passwordHash: 'hash' }));
    const first = await service.register({
      email: 'a@example.com',
      displayName: 'An',
      password: 'password123',
    });
    userDelegate.findUnique.mockResolvedValue(makeUser({ passwordHash: 'hash' }));

    await service.refresh(first.refreshToken);

    await expect(service.refresh(first.refreshToken)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects unknown, revoked and expired refresh tokens', async () => {
    const { service, userDelegate, rows } = createAuthService();
    userDelegate.create.mockResolvedValue(makeUser({ passwordHash: 'hash' }));
    const session = await service.register({
      email: 'a@example.com',
      displayName: 'An',
      password: 'password123',
    });
    userDelegate.findUnique.mockResolvedValue(makeUser({ passwordHash: 'hash' }));

    await expect(service.refresh(undefined)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(service.refresh('never-issued')).rejects.toBeInstanceOf(UnauthorizedException);

    rows[0]!.revokedAt = new Date();
    await expect(service.refresh(session.refreshToken)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    rows[0]!.revokedAt = null;
    rows[0]!.expiresAt = new Date(Date.now() - 1_000);
    await expect(service.refresh(session.refreshToken)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('surfaces the invalid-session message on rejected refresh tokens', async () => {
    const { service } = createAuthService();

    const error = await service.refresh('bogus').catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(UnauthorizedException);
    expect((error as UnauthorizedException).message).toBe(
      MessageCode.AUTH_INVALID_SESSION,
    );
  });

  it('preserves the remember-me TTL when rotating', async () => {
    const { service, userDelegate, rows } = createAuthService();
    userDelegate.create.mockResolvedValue(makeUser({ passwordHash: 'hash' }));
    const session = await service.register(
      { email: 'a@example.com', displayName: 'An', password: 'password123' },
      { rememberMe: true },
    );
    userDelegate.findUnique.mockResolvedValue(makeUser({ passwordHash: 'hash' }));

    const rotated = await service.refresh(session.refreshToken);

    expect(rotated.rememberMe).toBe(true);
    const created = rows[1]!;
    expect(created.expiresAt.getTime() - created.createdAt.getTime()).toBeGreaterThan(
      SESSION_TTL_MS,
    );
  });

  it('logout revokes only the presented refresh token', async () => {
    const { service, userDelegate, rows } = createAuthService();
    userDelegate.create.mockResolvedValue(makeUser({ passwordHash: 'hash' }));
    const first = await service.register({
      email: 'a@example.com',
      displayName: 'An',
      password: 'password123',
    });
    const second = await service.register({
      email: 'a@example.com',
      displayName: 'An',
      password: 'password123',
    });

    await service.logout(first.refreshToken);

    expect(rows[0]?.revokedAt).toBeInstanceOf(Date);
    expect(rows[1]?.revokedAt).toBeNull();
    expect(second.refreshToken).not.toBe(first.refreshToken);

    userDelegate.findUnique.mockResolvedValue(makeUser({ passwordHash: 'hash' }));
    await expect(service.refresh(first.refreshToken)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('logout without a cookie is a no-op', async () => {
    const { service, refreshTokenDelegate } = createAuthService();

    await expect(service.logout(undefined)).resolves.toBeUndefined();
    expect(refreshTokenDelegate.updateMany).not.toHaveBeenCalled();
  });

  it('logoutAll revokes every active token for the user', async () => {
    const { service, refreshTokenDelegate, rows } = createAuthService();
    const future = new Date(Date.now() + 60_000);
    rows.push(
      {
        id: 'rt-a',
        userId: 'user-1',
        tokenHash: hashToken('token-a'),
        expiresAt: future,
        revokedAt: null,
        userAgent: null,
        createdAt: new Date(),
      },
      {
        id: 'rt-b',
        userId: 'user-1',
        tokenHash: hashToken('token-b'),
        expiresAt: future,
        revokedAt: null,
        userAgent: null,
        createdAt: new Date(),
      },
      {
        id: 'rt-c',
        userId: 'user-2',
        tokenHash: hashToken('token-c'),
        expiresAt: future,
        revokedAt: null,
        userAgent: null,
        createdAt: new Date(),
      },
    );

    await service.logoutAll({ id: 'user-1', email: 'a@example.com' });

    expect(rows[0]?.revokedAt).toBeInstanceOf(Date);
    expect(rows[1]?.revokedAt).toBeInstanceOf(Date);
    expect(rows[2]?.revokedAt).toBeNull();
    expect(refreshTokenDelegate.updateMany).toHaveBeenCalledTimes(1);
  });

  it('updateProfile returns the sanitized profile', async () => {
    const { service, userDelegate } = createAuthService();
    userDelegate.update.mockResolvedValue(
      makeUser({
        displayName: 'An Nguyễn',
        emailVerifiedAt: new Date('2026-02-01T00:00:00.000Z'),
      }),
    );

    const profile = await service.updateProfile(
      { id: 'user-1', email: 'a@example.com' },
      { displayName: '  An Nguyễn  ' },
    );

    expect(userDelegate.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { displayName: 'An Nguyễn' },
    });
    expect(profile).toMatchObject({
      displayName: 'An Nguyễn',
      emailVerified: true,
      hasPassword: false,
    });
  });

  it('changePassword rejects a wrong current password and keeps tokens intact', async () => {
    const { service, userDelegate, refreshTokenDelegate } = createAuthService();
    userDelegate.findUnique.mockResolvedValue(
      makeUser({ passwordHash: await bcrypt.hash('current-password', 4) }),
    );

    await expect(
      service.changePassword(
        { id: 'user-1', email: 'a@example.com' },
        { currentPassword: 'nope', newPassword: 'brand-new-password' },
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(userDelegate.update).not.toHaveBeenCalled();
    expect(refreshTokenDelegate.updateMany).not.toHaveBeenCalled();
  });

  it('changePassword requires a current password only when one exists', async () => {
    const { service, userDelegate } = createAuthService();
    userDelegate.findUnique.mockResolvedValue(makeUser({ passwordHash: null }));
    userDelegate.update.mockResolvedValue(makeUser({ passwordHash: 'new-hash' }));

    await expect(
      service.changePassword(
        { id: 'user-1', email: 'a@example.com' },
        { newPassword: 'brand-new-password' },
      ),
    ).resolves.toBeUndefined();

    expect(userDelegate.update).toHaveBeenCalledTimes(1);
  });

  it('changePassword hashes the new password and revokes the other sessions', async () => {
    const { service, userDelegate, rows } = createAuthService();
    const currentHash = await bcrypt.hash('current-password', 4);
    userDelegate.findUnique.mockResolvedValue(makeUser({ passwordHash: currentHash }));
    userDelegate.update.mockResolvedValue(makeUser({ passwordHash: 'new-hash' }));
    const future = new Date(Date.now() + 60_000);
    rows.push(
      {
        id: 'rt-keep',
        userId: 'user-1',
        tokenHash: hashToken('keep-me'),
        expiresAt: future,
        revokedAt: null,
        userAgent: null,
        createdAt: new Date(),
      },
      {
        id: 'rt-other',
        userId: 'user-1',
        tokenHash: hashToken('revoke-me'),
        expiresAt: future,
        revokedAt: null,
        userAgent: null,
        createdAt: new Date(),
      },
    );

    await service.changePassword(
      { id: 'user-1', email: 'a@example.com' },
      { currentPassword: 'current-password', newPassword: 'brand-new-password' },
      'keep-me',
    );

    const updated = userDelegate.update.mock.calls[0]?.[0].data as { passwordHash: string };
    expect(await bcrypt.compare('brand-new-password', updated.passwordHash)).toBe(true);
    expect(rows[0]?.revokedAt).toBeNull();
    expect(rows[1]?.revokedAt).toBeInstanceOf(Date);
  });

  it('verifies access tokens and rejects a missing user', async () => {
    const { service, userDelegate, jwt } = createAuthService();
    (jwt.verifyAsync as ReturnType<typeof vi.fn>).mockResolvedValue({
      sub: 'user-1',
      email: 'a@example.com',
    });
    userDelegate.findUnique.mockResolvedValue(null);

    await expect(service.verifyAccessToken('token')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    userDelegate.findUnique.mockResolvedValue(makeUser());
    await expect(service.verifyAccessToken('token')).resolves.toEqual({
      id: 'user-1',
      email: 'a@example.com',
    });
  });

  describe('loginWithGoogle', () => {
    it('signs a remember-me session and backfills emailVerifiedAt for a google-linked user', async () => {
      const { service, userDelegate, refreshTokenDelegate } = createAuthService();
      const existing = makeUser({ googleId: 'google-sub-1', emailVerifiedAt: null });
      userDelegate.findUnique.mockResolvedValue(existing);
      userDelegate.update.mockResolvedValue({
        ...existing,
        emailVerifiedAt: new Date('2026-03-01T00:00:00.000Z'),
      });

      const result = await service.loginWithGoogle(
        { sub: 'google-sub-1', email: 'a@example.com', emailVerified: true },
        'ua-google',
      );

      expect(userDelegate.findUnique).toHaveBeenCalledWith({ where: { googleId: 'google-sub-1' } });
      expect(userDelegate.update).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        data: { emailVerifiedAt: expect.any(Date) },
      });
      expect(result.rememberMe).toBe(true);
      expect(result.user.googleLinked).toBe(true);
      expect(result.user.emailVerified).toBe(true);

      const stored = refreshTokenDelegate.create.mock.calls[0]?.[0].data;
      const ttl = stored.expiresAt.getTime() - Date.now();
      expect(ttl).toBeGreaterThan(REMEMBER_ME_TTL_MS - 5_000);
      expect(ttl).toBeLessThanOrEqual(REMEMBER_ME_TTL_MS);
      expect(stored.userAgent).toBe('ua-google');
    });

    it('links an existing email/password account and marks the email verified', async () => {
      const { service, userDelegate } = createAuthService();
      const existing = makeUser({ googleId: null, emailVerifiedAt: null, passwordHash: 'hash' });
      userDelegate.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(existing);
      userDelegate.update.mockResolvedValue({
        ...existing,
        googleId: 'google-sub-1',
        emailVerifiedAt: new Date('2026-03-01T00:00:00.000Z'),
      });

      const result = await service.loginWithGoogle({
        sub: 'google-sub-1',
        email: 'a@example.com',
        emailVerified: true,
      });

      expect(userDelegate.update).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        data: { googleId: 'google-sub-1', emailVerifiedAt: expect.any(Date) },
      });
      expect(result.user).toMatchObject({
        googleLinked: true,
        hasPassword: true,
        emailVerified: true,
      });
      expect(result.rememberMe).toBe(true);
    });

    it('rejects linking to an email already bound to a different google identity', async () => {
      const { service, userDelegate } = createAuthService();
      userDelegate.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(makeUser({ googleId: 'google-sub-OTHER' }));

      const error = await service
        .loginWithGoogle({ sub: 'google-sub-1', email: 'a@example.com', emailVerified: true })
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).message).toBe(MessageCode.AUTH_GOOGLE_ACCOUNT_CONFLICT);
    });

    it('creates a passwordless user from a Google profile with a sanitized name', async () => {
      const { service, userDelegate } = createAuthService();
      userDelegate.findUnique.mockResolvedValue(null);
      const created = makeUser({
        email: 'g.user@example.com',
        displayName: 'G User',
        passwordHash: null,
        googleId: 'google-sub-1',
        emailVerifiedAt: new Date('2026-03-01T00:00:00.000Z'),
      });
      userDelegate.create.mockResolvedValue(created);

      const result = await service.loginWithGoogle({
        sub: 'google-sub-1',
        email: 'G.User@Example.com',
        name: '  G User  ',
        emailVerified: true,
      });

      expect(userDelegate.create).toHaveBeenCalledWith({
        data: {
          email: 'g.user@example.com',
          displayName: 'G User',
          passwordHash: null,
          googleId: 'google-sub-1',
          emailVerifiedAt: expect.any(Date),
        },
      });
      expect(result.user).toMatchObject({
        googleLinked: true,
        hasPassword: false,
        emailVerified: true,
      });
      expect(result.rememberMe).toBe(true);
    });

    it('falls back to the email local part and truncates long display names', async () => {
      const { service, userDelegate } = createAuthService();
      userDelegate.findUnique.mockResolvedValue(null);
      userDelegate.create.mockResolvedValue(makeUser({ displayName: 'x'.repeat(80) }));

      await service.loginWithGoogle({
        sub: 's',
        email: `${'a'.repeat(90)}@example.com`,
        emailVerified: true,
      });
      expect(userDelegate.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ displayName: 'a'.repeat(80) }),
        }),
      );

      userDelegate.create.mockClear();
      await service.loginWithGoogle({
        sub: 's2',
        email: 'blank.user@example.com',
        name: '   ',
        emailVerified: true,
      });
      expect(userDelegate.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ displayName: 'blank.user' }),
        }),
      );
    });

    it('recovers from a P2002 race by re-fetching the google-linked winner', async () => {
      const { service, userDelegate } = createAuthService();
      userDelegate.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
      userDelegate.create.mockRejectedValue({ code: 'P2002' });
      const winner = makeUser({
        googleId: 'google-sub-1',
        emailVerifiedAt: new Date('2026-03-01T00:00:00.000Z'),
      });
      userDelegate.findUnique.mockResolvedValueOnce(winner);

      const result = await service.loginWithGoogle({
        sub: 'google-sub-1',
        email: 'a@example.com',
        emailVerified: true,
      });

      expect(result.user.googleLinked).toBe(true);
      expect(result.rememberMe).toBe(true);
      expect(userDelegate.findUnique).toHaveBeenCalledTimes(3);
    });

    it('recovers from a P2002 race by linking the email row', async () => {
      const { service, userDelegate } = createAuthService();
      userDelegate.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
      userDelegate.create.mockRejectedValue({ code: 'P2002' });
      userDelegate.findUnique.mockResolvedValueOnce(null);
      userDelegate.findUnique.mockResolvedValueOnce(
        makeUser({ googleId: null, emailVerifiedAt: null }),
      );
      userDelegate.update.mockResolvedValue(makeUser({ googleId: 'google-sub-1' }));

      const result = await service.loginWithGoogle({
        sub: 'google-sub-1',
        email: 'a@example.com',
        emailVerified: true,
      });

      expect(userDelegate.update).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        data: { googleId: 'google-sub-1', emailVerifiedAt: expect.any(Date) },
      });
      expect(result.user.googleLinked).toBe(true);
    });

    it('conflicts when the raced email row belongs to a different google identity', async () => {
      const { service, userDelegate } = createAuthService();
      userDelegate.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
      userDelegate.create.mockRejectedValue({ code: 'P2002' });
      userDelegate.findUnique.mockResolvedValueOnce(null);
      userDelegate.findUnique.mockResolvedValueOnce(makeUser({ googleId: 'google-sub-OTHER' }));

      const error = await service
        .loginWithGoogle({ sub: 'google-sub-1', email: 'a@example.com', emailVerified: true })
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).message).toBe(MessageCode.AUTH_GOOGLE_ACCOUNT_CONFLICT);
    });
  });
});

describe('AuthRateLimitGuard', () => {
  function contextFor(ip: string, path: string) {
    const request = { ip, method: 'POST', path };
    return {
      switchToHttp: () => ({ getRequest: <T,>() => request as T }),
    } as unknown as Parameters<AuthRateLimitGuard['canActivate']>[0];
  }

  it('allows up to 10 attempts per IP + route, then throws 429', () => {
    const guard = new AuthRateLimitGuard();
    const context = contextFor('10.0.0.1', '/auth/login');

    for (let attempt = 0; attempt < RATE_LIMIT_MAX_ATTEMPTS; attempt += 1) {
      expect(guard.canActivate(context)).toBe(true);
    }

    const error = (() => {
      try {
        guard.canActivate(context);
        return null;
      } catch (caught: unknown) {
        return caught;
      }
    })();

    expect(error).toBeInstanceOf(Error);
    expect((error as { getStatus: () => number }).getStatus()).toBe(429);
    expect((error as { message: string }).message).toBe(MessageCode.AUTH_RATE_LIMITED);
  });

  it('uses a separate bucket per route and per IP', () => {
    const guard = new AuthRateLimitGuard();
    const login = contextFor('10.0.0.1', '/auth/login');
    const register = contextFor('10.0.0.1', '/auth/register');
    const otherIp = contextFor('10.0.0.2', '/auth/login');

    for (let attempt = 0; attempt < RATE_LIMIT_MAX_ATTEMPTS; attempt += 1) {
      guard.canActivate(login);
    }

    expect(guard.canActivate(register)).toBe(true);
    expect(guard.canActivate(otherIp)).toBe(true);
  });

  it('reset, disable and enable control the limiter', () => {
    const guard = new AuthRateLimitGuard();
    const context = contextFor('10.0.0.1', '/auth/login');

    const attempt = (): 'allowed' | 'blocked' => {
      try {
        guard.canActivate(context);
        return 'allowed';
      } catch {
        return 'blocked';
      }
    };
    const exhaustWindow = (): void => {
      for (let index = 0; index < RATE_LIMIT_MAX_ATTEMPTS; index += 1) {
        attempt();
      }
    };

    exhaustWindow();
    expect(attempt()).toBe('blocked');

    guard.reset();
    expect(attempt()).toBe('allowed');

    exhaustWindow();
    expect(attempt()).toBe('blocked');

    guard.disable();
    expect(attempt()).toBe('allowed');

    guard.enable();
    expect(attempt()).toBe('allowed');
  });
});

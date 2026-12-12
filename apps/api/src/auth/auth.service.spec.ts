import { ConflictException, UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import bcrypt from 'bcryptjs';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  AuthService,
  normalizeEmail,
  parseExpiresInSeconds,
} from './auth.service.js';

function createAuthService(overrides?: {
  prisma?: Partial<PrismaService>;
  jwt?: Partial<JwtService>;
  expiresIn?: string;
}) {
  const userDelegate = {
    create: vi.fn(),
    findUnique: vi.fn(),
  };
  const prisma = {
    user: userDelegate,
    ...overrides?.prisma,
  } as unknown as PrismaService;
  const jwt = {
    sign: vi.fn().mockReturnValue('mock-jwt-token'),
    verifyAsync: vi.fn(),
    ...overrides?.jwt,
  } as unknown as JwtService;
  const config = {
    get: vi.fn().mockReturnValue(overrides?.expiresIn ?? '7d'),
  } as unknown as ConfigService;

  return {
    service: new AuthService(prisma, jwt, config),
    prisma: { user: userDelegate },
    jwt,
    config,
  };
}

describe('AuthService', () => {
  it('normalizes emails and parses expiresIn durations', () => {
    expect(normalizeEmail('  User@Example.COM ')).toBe('user@example.com');
    expect(parseExpiresInSeconds('7d')).toBe(7 * 86_400);
    expect(parseExpiresInSeconds('2h')).toBe(7_200);
    expect(parseExpiresInSeconds('30m')).toBe(1_800);
    expect(parseExpiresInSeconds('90s')).toBe(90);
    expect(parseExpiresInSeconds('invalid')).toBe(7 * 86_400);
  });

  it('registers a user and returns token + public profile', async () => {
    const { service, prisma } = createAuthService();
    const now = new Date('2026-01-01T00:00:00.000Z');
    prisma.user.create.mockResolvedValue({
      id: 'user-1',
      email: 'a@example.com',
      displayName: 'An',
      createdAt: now,
    });

    const result = await service.register({
      email: ' A@Example.com ',
      displayName: ' An ',
      password: 'password123',
    });

    expect(result.accessToken).toBe('mock-jwt-token');
    expect(result.expiresIn).toBe(7 * 86_400);
    expect(result.user).toEqual({
      id: 'user-1',
      email: 'a@example.com',
      displayName: 'An',
      createdAt: now.toISOString(),
    });
  });

  it('maps Prisma unique violation P2002 to ConflictException', async () => {
    const { service, prisma } = createAuthService();
    prisma.user.create.mockRejectedValue({ code: 'P2002' });

    await expect(
      service.register({
        email: 'dup@example.com',
        displayName: 'Dup',
        password: 'password123',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects login when password does not match', async () => {
    const { service, prisma } = createAuthService();
    const hash = await bcrypt.hash('correct-password', 4);
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'a@example.com',
      displayName: 'An',
      passwordHash: hash,
      createdAt: new Date(),
    });

    await expect(
      service.login({ email: 'a@example.com', password: 'wrong-password' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('verifies access token and rejects missing user', async () => {
    const { service, prisma, jwt } = createAuthService();
    (jwt.verifyAsync as ReturnType<typeof vi.fn>).mockResolvedValue({
      sub: 'user-1',
      email: 'a@example.com',
    });
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(service.verifyAccessToken('token')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'a@example.com',
    });
    await expect(service.verifyAccessToken('token')).resolves.toEqual({
      id: 'user-1',
      email: 'a@example.com',
    });
  });
});

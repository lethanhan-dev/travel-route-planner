import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { AuthResponse, UserProfile } from '@travel-planner/shared';
import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import { toUserProfile } from './auth.types.js';
import type {
  AuthSession,
  AuthenticatedUser,
  JwtPayload,
  UserRecord,
} from './auth.types.js';
import type { ChangePasswordDto } from './dto/change-password.dto.js';
import type { LoginDto } from './dto/login.dto.js';
import type { RegisterDto } from './dto/register.dto.js';
import type { UpdateProfileDto } from './dto/update-profile.dto.js';

const BCRYPT_ROUNDS = 10;
const DEFAULT_EXPIRES_IN = '15m';
const UNIQUE_VIOLATION = 'P2002';

/** Remember-me refresh sessions live 30 days; plain sessions live 24 hours. */
export const REMEMBER_ME_TTL_MS = 30 * 24 * 60 * 60 * 1_000;
export const SESSION_TTL_MS = 24 * 60 * 60 * 1_000;

export const WRONG_CREDENTIALS_MESSAGE =
  'Email hoặc mật khẩu không chính xác. Vui lòng kiểm tra lại.';
export const DUPLICATE_EMAIL_MESSAGE =
  'Email này đã được đăng ký. Vui lòng đăng nhập hoặc dùng Quên mật khẩu.';
export const INVALID_SESSION_MESSAGE =
  'Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.';
export const INVALID_CURRENT_PASSWORD_MESSAGE = 'Mật khẩu hiện tại không chính xác.';

type JwtSignOptions = NonNullable<Parameters<JwtService['sign']>[1]>;

export interface SessionContext {
  rememberMe: boolean;
  userAgent?: string | null;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  async register(
    dto: RegisterDto,
    context: SessionContext = { rememberMe: false },
  ): Promise<AuthSession> {
    const email = normalizeEmail(dto.email);
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);

    let created: UserRecord;
    try {
      created = await this.prisma.user.create({
        data: { email, displayName: dto.displayName.trim(), passwordHash },
      });
    } catch (error: unknown) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(DUPLICATE_EMAIL_MESSAGE);
      }
      throw error;
    }

    return this.createSession(created, context);
  }

  async login(dto: LoginDto, context: SessionContext = { rememberMe: false }): Promise<AuthSession> {
    const email = normalizeEmail(dto.email);
    const user = await this.prisma.user.findUnique({ where: { email } });

    if (
      !user ||
      !user.passwordHash ||
      !(await bcrypt.compare(dto.password, user.passwordHash))
    ) {
      throw new UnauthorizedException(WRONG_CREDENTIALS_MESSAGE);
    }

    return this.createSession(user, context);
  }

  /** Rotates a refresh token: the old row is revoked and a new one is issued. */
  async refresh(rawToken: string | undefined, userAgent?: string | null): Promise<AuthSession> {
    if (!rawToken) {
      throw new UnauthorizedException(INVALID_SESSION_MESSAGE);
    }

    const tokenHash = hashToken(rawToken);
    const stored = await this.prisma.refreshToken.findUnique({ where: { tokenHash } });
    const now = new Date();

    if (!stored || stored.revokedAt !== null || stored.expiresAt.getTime() <= now.getTime()) {
      throw new UnauthorizedException(INVALID_SESSION_MESSAGE);
    }

    // Atomic compare-and-set: only the first concurrent refresh wins.
    const revoked = await this.prisma.refreshToken.updateMany({
      where: { id: stored.id, revokedAt: null },
      data: { revokedAt: now },
    });
    if (revoked.count !== 1) {
      throw new UnauthorizedException(INVALID_SESSION_MESSAGE);
    }

    const user = await this.prisma.user.findUnique({ where: { id: stored.userId } });
    if (!user) {
      throw new UnauthorizedException(INVALID_SESSION_MESSAGE);
    }

    const rememberMe =
      stored.expiresAt.getTime() - stored.createdAt.getTime() > SESSION_TTL_MS;
    return this.createSession(user, {
      rememberMe,
      userAgent: userAgent ?? stored.userAgent,
    });
  }

  /** Revokes the presented refresh token, if it is still active. */
  async logout(rawToken: string | undefined): Promise<void> {
    if (!rawToken) {
      return;
    }
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: hashToken(rawToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** Revokes every active refresh token owned by the user. */
  async logoutAll(user: AuthenticatedUser): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async me(user: AuthenticatedUser): Promise<UserProfile> {
    const found = await this.prisma.user.findUnique({ where: { id: user.id } });
    if (!found) {
      throw new UnauthorizedException(INVALID_SESSION_MESSAGE);
    }
    return toUserProfile(found);
  }

  async updateProfile(user: AuthenticatedUser, dto: UpdateProfileDto): Promise<UserProfile> {
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { displayName: dto.displayName.trim() },
    });
    return toUserProfile(updated);
  }

  /**
   * Replaces the password hash and revokes every other refresh token so other
   * devices are signed out. `currentRefreshToken` keeps the active session.
   */
  async changePassword(
    user: AuthenticatedUser,
    dto: ChangePasswordDto,
    currentRefreshToken?: string,
  ): Promise<void> {
    const found = await this.prisma.user.findUnique({ where: { id: user.id } });
    if (!found) {
      throw new UnauthorizedException(INVALID_SESSION_MESSAGE);
    }

    if (found.passwordHash !== null) {
      if (
        !dto.currentPassword ||
        !(await bcrypt.compare(dto.currentPassword, found.passwordHash))
      ) {
        throw new UnauthorizedException(INVALID_CURRENT_PASSWORD_MESSAGE);
      }
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, BCRYPT_ROUNDS);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash },
    });

    const keepHash = currentRefreshToken ? hashToken(currentRefreshToken) : null;
    await this.prisma.refreshToken.updateMany({
      where: {
        userId: user.id,
        revokedAt: null,
        ...(keepHash ? { tokenHash: { not: keepHash } } : {}),
      },
      data: { revokedAt: new Date() },
    });
  }

  /** Verifies a Bearer token and resolves the owning user. */
  async verifyAccessToken(token: string): Promise<AuthenticatedUser> {
    let payload: JwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(token);
    } catch {
      throw new UnauthorizedException('Token không hợp lệ hoặc đã hết hạn.');
    }

    const user = payload.sub
      ? await this.prisma.user.findUnique({ where: { id: payload.sub } })
      : null;
    if (!user) {
      throw new UnauthorizedException(INVALID_SESSION_MESSAGE);
    }
    return { id: user.id, email: user.email };
  }

  private async createSession(user: UserRecord, context: SessionContext): Promise<AuthSession> {
    const access = this.signAccessToken({ id: user.id, email: user.email });
    const { token, expiresAt } = buildRefreshToken(context.rememberMe);

    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt,
        userAgent: context.userAgent ?? null,
      },
    });

    const response: AuthResponse = {
      ...access,
      user: toUserProfile(user),
    };
    return {
      ...response,
      refreshToken: token,
      refreshExpiresAt: expiresAt,
      rememberMe: context.rememberMe,
    };
  }

  private signAccessToken(user: AuthenticatedUser): { accessToken: string; expiresIn: number } {
    const payload: JwtPayload = { sub: user.id, email: user.email };
    const expiresIn = this.configService.get<string>('JWT_EXPIRES_IN', DEFAULT_EXPIRES_IN);
    const options: JwtSignOptions = {
      expiresIn: expiresIn as JwtSignOptions['expiresIn'],
    };
    return {
      accessToken: this.jwtService.sign(payload, options),
      expiresIn: parseExpiresInSeconds(expiresIn),
    };
  }
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function buildRefreshToken(rememberMe: boolean): { token: string; expiresAt: Date } {
  const ttl = rememberMe ? REMEMBER_ME_TTL_MS : SESSION_TTL_MS;
  return {
    token: randomBytes(32).toString('base64url'),
    expiresAt: new Date(Date.now() + ttl),
  };
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function parseExpiresInSeconds(expiresIn: string): number {
  const match = /^(\d+)([smhd])?$/.exec(expiresIn.trim());
  if (!match) {
    return 15 * 60;
  }
  const amount = Number(match[1]);
  const unit = match[2] ?? 's';
  const multiplier =
    unit === 'd' ? 86_400 : unit === 'h' ? 3_600 : unit === 'm' ? 60 : 1;
  return amount * multiplier;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === UNIQUE_VIOLATION
  );
}

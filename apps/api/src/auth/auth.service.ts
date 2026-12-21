import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { AuthResponse, UserProfile } from '@travel-planner/shared';
import { MessageCode } from '@travel-planner/shared';
import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import type { GoogleUserProfile } from './google-oauth.service.js';
import { toUserProfile } from './auth.types.js';
import type {
  AuthSession,
  AuthenticatedUser,
  JwtPayload,
  UserRecord,
} from './auth.types.js';
import type { ChangePasswordDto } from './dto/change-password.dto.js';
import type { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import type { LoginDto } from './dto/login.dto.js';
import type { RegisterDto } from './dto/register.dto.js';
import type { ResetPasswordDto } from './dto/reset-password.dto.js';
import type { UpdateProfileDto } from './dto/update-profile.dto.js';
import type { ResendVerificationDto, VerifyEmailDto } from './dto/verify-email.dto.js';
import { MailerService } from './mailer.service.js';

const BCRYPT_ROUNDS = 10;
const DEFAULT_EXPIRES_IN = '15m';
const UNIQUE_VIOLATION = 'P2002';

const AUTH_TOKEN_TYPE_PASSWORD_RESET = 'password_reset';
const AUTH_TOKEN_TYPE_EMAIL_VERIFY = 'email_verify';
const PASSWORD_RESET_TTL_MS = 30 * 60 * 1_000;
const EMAIL_VERIFY_TTL_MS = 24 * 60 * 60 * 1_000;
const EMAIL_RESEND_COOLDOWN_MS = 60 * 1_000;

/** Remember-me refresh sessions live 30 days; plain sessions live 24 hours. */
export const REMEMBER_ME_TTL_MS = 30 * 24 * 60 * 60 * 1_000;
export const SESSION_TTL_MS = 24 * 60 * 60 * 1_000;

type JwtSignOptions = NonNullable<Parameters<JwtService['sign']>[1]>;

export interface SessionContext {
  rememberMe: boolean;
  userAgent?: string | null;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly mailerService: MailerService,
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
        throw new ConflictException(MessageCode.AUTH_DUPLICATE_EMAIL);
      }
      throw error;
    }

    await this.issueEmailVerification(created, dto.locale ?? 'vi');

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
      throw new UnauthorizedException(MessageCode.AUTH_WRONG_CREDENTIALS);
    }

    return this.createSession(user, context);
  }

  /** Signs in (or links) an account using a verified Google profile. */
  async loginWithGoogle(
    profile: GoogleUserProfile,
    userAgent?: string | null,
  ): Promise<AuthSession> {
    const email = normalizeEmail(profile.email);
    const sessionContext: SessionContext = { rememberMe: true, userAgent: userAgent ?? null };

    const byGoogleId = await this.prisma.user.findUnique({
      where: { googleId: profile.sub },
    });
    if (byGoogleId) {
      let user = byGoogleId;
      if (user.emailVerifiedAt === null) {
        user = await this.prisma.user.update({
          where: { id: user.id },
          data: { emailVerifiedAt: new Date() },
        });
      }
      return this.createSession(user, sessionContext);
    }

    const byEmail = await this.prisma.user.findUnique({ where: { email } });
    if (byEmail) {
      if (byEmail.googleId !== null && byEmail.googleId !== profile.sub) {
        throw new ConflictException(MessageCode.AUTH_GOOGLE_ACCOUNT_CONFLICT);
      }
      const updated = await this.prisma.user.update({
        where: { id: byEmail.id },
        data: {
          googleId: profile.sub,
          emailVerifiedAt: byEmail.emailVerifiedAt ?? new Date(),
        },
      });
      return this.createSession(updated, sessionContext);
    }

    const displayName = sanitizeGoogleDisplayName(profile.name, email);
    try {
      const created = await this.prisma.user.create({
        data: {
          email,
          displayName,
          passwordHash: null,
          googleId: profile.sub,
          emailVerifiedAt: new Date(),
        },
      });
      return this.createSession(created, sessionContext);
    } catch (error: unknown) {
      if (!isUniqueViolation(error)) {
        throw error;
      }
      const byGoogleIdAgain = await this.prisma.user.findUnique({
        where: { googleId: profile.sub },
      });
      if (byGoogleIdAgain) {
        return this.createSession(byGoogleIdAgain, sessionContext);
      }
      const byEmailAgain = await this.prisma.user.findUnique({ where: { email } });
      if (byEmailAgain) {
        if (byEmailAgain.googleId !== null && byEmailAgain.googleId !== profile.sub) {
          throw new ConflictException(MessageCode.AUTH_GOOGLE_ACCOUNT_CONFLICT);
        }
        const updated = await this.prisma.user.update({
          where: { id: byEmailAgain.id },
          data: {
            googleId: profile.sub,
            emailVerifiedAt: byEmailAgain.emailVerifiedAt ?? new Date(),
          },
        });
        return this.createSession(updated, sessionContext);
      }
      throw error;
    }
  }

  /** Rotates a refresh token: the old row is revoked and a new one is issued. */
  async refresh(rawToken: string | undefined, userAgent?: string | null): Promise<AuthSession> {
    if (!rawToken) {
      throw new UnauthorizedException(MessageCode.AUTH_INVALID_SESSION);
    }

    const tokenHash = hashToken(rawToken);
    const stored = await this.prisma.refreshToken.findUnique({ where: { tokenHash } });
    const now = new Date();

    if (!stored || stored.revokedAt !== null || stored.expiresAt.getTime() <= now.getTime()) {
      throw new UnauthorizedException(MessageCode.AUTH_INVALID_SESSION);
    }

    // Atomic compare-and-set: only the first concurrent refresh wins.
    const revoked = await this.prisma.refreshToken.updateMany({
      where: { id: stored.id, revokedAt: null },
      data: { revokedAt: now },
    });
    if (revoked.count !== 1) {
      throw new UnauthorizedException(MessageCode.AUTH_INVALID_SESSION);
    }

    const user = await this.prisma.user.findUnique({ where: { id: stored.userId } });
    if (!user) {
      throw new UnauthorizedException(MessageCode.AUTH_INVALID_SESSION);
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
      throw new UnauthorizedException(MessageCode.AUTH_INVALID_SESSION);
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
      throw new UnauthorizedException(MessageCode.AUTH_INVALID_SESSION);
    }

    if (found.passwordHash !== null) {
      if (
        !dto.currentPassword ||
        !(await bcrypt.compare(dto.currentPassword, found.passwordHash))
      ) {
        throw new UnauthorizedException(MessageCode.AUTH_INVALID_CURRENT_PASSWORD);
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

  async forgotPassword(dto: ForgotPasswordDto): Promise<void> {
    const email = normalizeEmail(dto.email);
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) {
      return;
    }

    const now = new Date();
    const rawToken = generateActionToken();
    await this.prisma.$transaction([
      this.prisma.authToken.updateMany({
        where: {
          userId: user.id,
          type: AUTH_TOKEN_TYPE_PASSWORD_RESET,
          usedAt: null,
        },
        data: { usedAt: now },
      }),
      this.prisma.authToken.create({
        data: {
          userId: user.id,
          type: AUTH_TOKEN_TYPE_PASSWORD_RESET,
          tokenHash: hashToken(rawToken),
          expiresAt: new Date(now.getTime() + PASSWORD_RESET_TTL_MS),
        },
      }),
    ]);

    try {
      await this.mailerService.sendPasswordResetEmail({
        to: user.email,
        displayName: user.displayName,
        resetUrl: this.mailerService.buildFrontendActionUrl('/reset-password', rawToken),
        locale: dto.locale ?? 'vi',
      });
    } catch (error: unknown) {
      this.logger.warn(
        `Failed to send password reset email for user ${user.id}: ${errorMessage(error)}`,
      );
    }
  }

  async resetPassword(dto: ResetPasswordDto): Promise<void> {
    const stored = await this.prisma.authToken.findUnique({
      where: { tokenHash: hashToken(dto.token) },
    });
    const now = new Date();
    if (
      !stored ||
      stored.type !== AUTH_TOKEN_TYPE_PASSWORD_RESET ||
      stored.usedAt !== null ||
      stored.expiresAt.getTime() <= now.getTime()
    ) {
      throw new BadRequestException(MessageCode.AUTH_TOKEN_INVALID_OR_EXPIRED);
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, BCRYPT_ROUNDS);
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.authToken.updateMany({
        where: {
          id: stored.id,
          usedAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });
      if (claimed.count !== 1) {
        throw new BadRequestException(MessageCode.AUTH_TOKEN_INVALID_OR_EXPIRED);
      }

      await tx.user.update({
        where: { id: stored.userId },
        data: { passwordHash },
      });

      await tx.refreshToken.updateMany({
        where: { userId: stored.userId, revokedAt: null },
        data: { revokedAt: now },
      });
    });
  }

  async verifyEmail(dto: VerifyEmailDto): Promise<void> {
    const stored = await this.prisma.authToken.findUnique({
      where: { tokenHash: hashToken(dto.token) },
    });
    const now = new Date();
    if (
      !stored ||
      stored.type !== AUTH_TOKEN_TYPE_EMAIL_VERIFY ||
      stored.usedAt !== null ||
      stored.expiresAt.getTime() <= now.getTime()
    ) {
      throw new BadRequestException(MessageCode.AUTH_TOKEN_INVALID_OR_EXPIRED);
    }

    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.authToken.updateMany({
        where: {
          id: stored.id,
          usedAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });
      if (claimed.count !== 1) {
        throw new BadRequestException(MessageCode.AUTH_TOKEN_INVALID_OR_EXPIRED);
      }

      await tx.user.updateMany({
        where: { id: stored.userId, emailVerifiedAt: null },
        data: { emailVerifiedAt: now },
      });
    });
  }

  async resendVerification(user: AuthenticatedUser, dto: ResendVerificationDto): Promise<void> {
    const found = await this.prisma.user.findUnique({ where: { id: user.id } });
    if (!found) {
      throw new UnauthorizedException(MessageCode.AUTH_INVALID_SESSION);
    }
    if (found.emailVerifiedAt !== null) {
      throw new BadRequestException(MessageCode.AUTH_EMAIL_ALREADY_VERIFIED);
    }

    const now = new Date();
    const latest = await this.prisma.authToken.findFirst({
      where: { userId: found.id, type: AUTH_TOKEN_TYPE_EMAIL_VERIFY },
      orderBy: { createdAt: 'desc' },
    });
    if (
      latest &&
      now.getTime() - latest.createdAt.getTime() < EMAIL_RESEND_COOLDOWN_MS
    ) {
      throw new HttpException(
        MessageCode.AUTH_EMAIL_SEND_COOLDOWN,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const rawToken = generateActionToken();
    await this.prisma.$transaction([
      this.prisma.authToken.updateMany({
        where: {
          userId: found.id,
          type: AUTH_TOKEN_TYPE_EMAIL_VERIFY,
          usedAt: null,
        },
        data: { usedAt: now },
      }),
      this.prisma.authToken.create({
        data: {
          userId: found.id,
          type: AUTH_TOKEN_TYPE_EMAIL_VERIFY,
          tokenHash: hashToken(rawToken),
          expiresAt: new Date(now.getTime() + EMAIL_VERIFY_TTL_MS),
        },
      }),
    ]);

    await this.mailerService.sendEmailVerificationEmail({
      to: found.email,
      displayName: found.displayName,
      verifyUrl: this.mailerService.buildFrontendActionUrl('/verify-email', rawToken),
      locale: dto.locale ?? 'vi',
    });
  }

  /** Verifies a Bearer token and resolves the owning user. */
  async verifyAccessToken(token: string): Promise<AuthenticatedUser> {
    let payload: JwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(token);
    } catch {
      throw new UnauthorizedException(MessageCode.AUTH_INVALID_TOKEN);
    }

    const user = payload.sub
      ? await this.prisma.user.findUnique({ where: { id: payload.sub } })
      : null;
    if (!user) {
      throw new UnauthorizedException(MessageCode.AUTH_INVALID_SESSION);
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

  private async issueEmailVerification(user: UserRecord, locale: 'vi' | 'en'): Promise<void> {
    const now = new Date();
    const rawToken = generateActionToken();
    await this.prisma.$transaction([
      this.prisma.authToken.updateMany({
        where: {
          userId: user.id,
          type: AUTH_TOKEN_TYPE_EMAIL_VERIFY,
          usedAt: null,
        },
        data: { usedAt: now },
      }),
      this.prisma.authToken.create({
        data: {
          userId: user.id,
          type: AUTH_TOKEN_TYPE_EMAIL_VERIFY,
          tokenHash: hashToken(rawToken),
          expiresAt: new Date(now.getTime() + EMAIL_VERIFY_TTL_MS),
        },
      }),
    ]);

    try {
      await this.mailerService.sendEmailVerificationEmail({
        to: user.email,
        displayName: user.displayName,
        verifyUrl: this.mailerService.buildFrontendActionUrl('/verify-email', rawToken),
        locale,
      });
    } catch (error: unknown) {
      this.logger.warn(
        `Failed to send verification email for user ${user.id}: ${errorMessage(error)}`,
      );
    }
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

function generateActionToken(): string {
  return randomBytes(32).toString('base64url');
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function sanitizeGoogleDisplayName(
  name: string | undefined,
  email: string,
): string {
  const fromName = typeof name === 'string' ? name.trim() : '';
  const localPart = email.split('@')[0]?.trim() ?? '';
  const base =
    fromName.length > 0
      ? fromName
      : localPart.length > 0
        ? localPart
        : 'Traveler';
  return base.slice(0, 80);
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

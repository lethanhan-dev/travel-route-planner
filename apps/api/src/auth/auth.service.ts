import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type {
  AuthResponse,
  AuthTokens,
  UserProfile,
} from '@travel-planner/shared';
import bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service.js';
import { toUserProfile } from './auth.types.js';
import type { AuthenticatedUser, JwtPayload } from './auth.types.js';
import type { LoginDto } from './dto/login.dto.js';
import type { RegisterDto } from './dto/register.dto.js';

const BCRYPT_ROUNDS = 10;
const DEFAULT_EXPIRES_IN = '7d';
const UNIQUE_VIOLATION = 'P2002';

type JwtSignOptions = NonNullable<Parameters<JwtService['sign']>[1]>;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  async register(dto: RegisterDto): Promise<AuthResponse> {
    const email = normalizeEmail(dto.email);
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);

    let created: {
      id: string;
      email: string;
      displayName: string;
      createdAt: Date;
    };
    try {
      created = await this.prisma.user.create({
        data: { email, displayName: dto.displayName.trim(), passwordHash },
      });
    } catch (error: unknown) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('Email đã được sử dụng');
      }
      throw error;
    }

    return {
      ...this.signTokens({ id: created.id, email: created.email }),
      user: toUserProfile(created),
    };
  }

  async login(dto: LoginDto): Promise<AuthResponse> {
    const email = normalizeEmail(dto.email);
    const user = await this.prisma.user.findUnique({ where: { email } });

    if (!user || !(await bcrypt.compare(dto.password, user.passwordHash))) {
      throw new UnauthorizedException('Email hoặc mật khẩu không đúng');
    }

    return {
      ...this.signTokens({ id: user.id, email: user.email }),
      user: toUserProfile(user),
    };
  }

  async me(user: AuthenticatedUser): Promise<UserProfile> {
    const found = await this.prisma.user.findUnique({ where: { id: user.id } });
    if (!found) {
      throw new UnauthorizedException('Phiên đăng nhập không hợp lệ');
    }
    return toUserProfile(found);
  }

  /** Verifies a Bearer token and resolves the owning user. */
  async verifyAccessToken(token: string): Promise<AuthenticatedUser> {
    let payload: JwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(token);
    } catch {
      throw new UnauthorizedException('Token không hợp lệ hoặc đã hết hạn');
    }

    const user = payload.sub
      ? await this.prisma.user.findUnique({ where: { id: payload.sub } })
      : null;
    if (!user) {
      throw new UnauthorizedException('Phiên đăng nhập không hợp lệ');
    }
    return { id: user.id, email: user.email };
  }

  private signTokens(user: AuthenticatedUser): AuthTokens {
    const payload: JwtPayload = { sub: user.id, email: user.email };
    const expiresIn = this.configService.get<string>(
      'JWT_EXPIRES_IN',
      DEFAULT_EXPIRES_IN,
    );
    const options: JwtSignOptions = { expiresIn: expiresIn as JwtSignOptions['expiresIn'] };
    return {
      accessToken: this.jwtService.sign(payload, options),
      expiresIn: parseExpiresInSeconds(expiresIn),
    };
  }
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function parseExpiresInSeconds(expiresIn: string): number {
  const match = /^(\d+)([smhd])?$/.exec(expiresIn.trim());
  if (!match) {
    return 7 * 24 * 60 * 60;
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

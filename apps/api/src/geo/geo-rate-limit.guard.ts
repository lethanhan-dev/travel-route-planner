import {
  HttpException,
  HttpStatus,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { MessageCode } from '@travel-planner/shared';
import type { Request } from 'express';
import { extractBearerToken } from '../auth/jwt-auth.guard.js';
import { AuthService } from '../auth/auth.service.js';

export const GEO_RATE_LIMIT_WINDOW_MS = 60 * 1_000;
export const GEO_ANON_MAX_REQUESTS = 60;
export const GEO_AUTH_MAX_REQUESTS = 180;

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

/**
 * Guest-safe in-memory rate limiter for `/geo/*` endpoints.
 *
 * Anonymous callers share an `anon:<ip>:<method>:<path>` bucket (60 req/min);
 * callers with a valid Bearer JWT get a per-user bucket (180 req/min). Invalid
 * or expired tokens silently fall back to the anonymous bucket so guest calls
 * never break with a `401`.
 */
@Injectable()
export class GeoRateLimitGuard implements CanActivate {
  private readonly buckets = new Map<string, RateLimitBucket>();

  private enabled = true;

  constructor(private readonly authService: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!this.enabled) {
      return true;
    }
    const request = context.switchToHttp().getRequest<Request>();
    const token = extractBearerToken(request.headers.authorization);

    let authenticatedUserId: string | null = null;
    if (token) {
      try {
        const user = await this.authService.verifyAccessToken(token);
        authenticatedUserId = user.id;
      } catch {
        authenticatedUserId = null;
      }
    }

    const key = authenticatedUserId
      ? `auth:${authenticatedUserId}:${request.method}:${request.path}`
      : `anon:${clientIp(request)}:${request.method}:${request.path}`;
    const limit = authenticatedUserId ? GEO_AUTH_MAX_REQUESTS : GEO_ANON_MAX_REQUESTS;

    const now = Date.now();
    const existing = this.buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + GEO_RATE_LIMIT_WINDOW_MS });
      this.prune(now);
      return true;
    }

    existing.count += 1;
    if (existing.count > limit) {
      throw new HttpException(MessageCode.GEO_RATE_LIMITED, HttpStatus.TOO_MANY_REQUESTS);
    }
    return true;
  }

  /** Drops every bucket; used by E2E tests between cases. */
  reset(): void {
    this.buckets.clear();
  }

  /** Disables the limiter entirely (E2E) until `reset()`/`enable()` is called. */
  disable(): void {
    this.enabled = false;
    this.buckets.clear();
  }

  enable(): void {
    this.enabled = true;
    this.buckets.clear();
  }

  private prune(now: number): void {
    if (this.buckets.size < 500) {
      return;
    }
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) {
        this.buckets.delete(key);
      }
    }
  }
}

function clientIp(request: Request): string {
  return request.ip ?? request.socket.remoteAddress ?? 'unknown';
}

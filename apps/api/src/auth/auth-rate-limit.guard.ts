import {
  HttpException,
  HttpStatus,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Request } from 'express';

export const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1_000;
export const RATE_LIMIT_MAX_ATTEMPTS = 10;
export const RATE_LIMIT_MESSAGE =
  'Bạn thao tác quá nhiều lần. Vui lòng thử lại sau vài phút.';

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

/**
 * In-memory sliding-window limiter keyed by `ip + route`.
 *
 * A single API instance is enough for Increment 1; multi-instance deployments
 * would move this to Redis.
 */
@Injectable()
export class AuthRateLimitGuard implements CanActivate {
  private readonly buckets = new Map<string, RateLimitBucket>();

  private enabled = true;

  canActivate(context: ExecutionContext): boolean {
    if (!this.enabled) {
      return true;
    }
    const request = context.switchToHttp().getRequest<Request>();
    const key = `${clientIp(request)}:${request.method}:${request.path}`;
    const now = Date.now();
    const existing = this.buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
      this.prune(now);
      return true;
    }

    existing.count += 1;
    if (existing.count > RATE_LIMIT_MAX_ATTEMPTS) {
      throw new HttpException(RATE_LIMIT_MESSAGE, HttpStatus.TOO_MANY_REQUESTS);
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

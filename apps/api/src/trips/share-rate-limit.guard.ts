import {
  HttpException,
  HttpStatus,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { MessageCode } from '@travel-planner/shared';
import type { Request } from 'express';

export const SHARE_RATE_LIMIT_WINDOW_MS = 60 * 1_000;
export const SHARE_RATE_LIMIT_MAX_REQUESTS = 60;

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

/**
 * In-memory sliding-window limiter keyed by `ip + method + path` for the
 * anonymous `/shared/:token` read endpoint.
 */
@Injectable()
export class ShareRateLimitGuard implements CanActivate {
  private readonly buckets = new Map<string, RateLimitBucket>();

  private enabled = true;

  canActivate(context: ExecutionContext): boolean {
    if (!this.enabled) {
      return true;
    }
    const request = context.switchToHttp().getRequest<Request>();
    const key = `share:${clientIp(request)}:${request.method}:${request.path}`;
    const now = Date.now();
    const existing = this.buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + SHARE_RATE_LIMIT_WINDOW_MS });
      this.prune(now);
      return true;
    }

    existing.count += 1;
    if (existing.count > SHARE_RATE_LIMIT_MAX_REQUESTS) {
      throw new HttpException(MessageCode.SHARE_RATE_LIMITED, HttpStatus.TOO_MANY_REQUESTS);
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

import { HttpStatus } from '@nestjs/common';
import { MessageCode } from '@travel-planner/shared';
import { describe, expect, it, vi } from 'vitest';
import type { AuthService } from '../auth/auth.service.js';
import {
  GEO_ANON_MAX_REQUESTS,
  GEO_AUTH_MAX_REQUESTS,
  GeoRateLimitGuard,
} from './geo-rate-limit.guard.js';

function contextFor(request: Record<string, unknown>) {
  return {
    switchToHttp: () => ({ getRequest: <T,>() => request as T }),
  } as unknown as Parameters<GeoRateLimitGuard['canActivate']>[0];
}

function anonRequest(ip = '10.0.0.1', path = '/geo/search') {
  return { ip, socket: { remoteAddress: ip }, method: 'GET', path, headers: {} };
}

function authedRequest(token: string, ip = '10.0.0.1', path = '/geo/search') {
  return {
    ip,
    socket: { remoteAddress: ip },
    method: 'GET',
    path,
    headers: { authorization: `Bearer ${token}` },
  };
}

function createGuard(verifyAccessToken: AuthService['verifyAccessToken']) {
  const authService = { verifyAccessToken } as unknown as AuthService;
  return new GeoRateLimitGuard(authService);
}

describe('GeoRateLimitGuard', () => {
  it('allows anonymous callers up to the anon limit, then throws 429', async () => {
    const guard = createGuard(vi.fn().mockRejectedValue(new Error('unused')));
    const context = contextFor(anonRequest());

    for (let attempt = 0; attempt < GEO_ANON_MAX_REQUESTS; attempt += 1) {
      await expect(guard.canActivate(context)).resolves.toBe(true);
    }

    const error = await guard.canActivate(context).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as { getStatus: () => number }).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect((error as { message: string }).message).toBe(MessageCode.GEO_RATE_LIMITED);
  });

  it('gives authenticated callers a higher limit keyed by user id', async () => {
    const verify = vi.fn().mockResolvedValue({ id: 'user-1', email: 'a@example.com' });
    const guard = createGuard(verify);
    const context = contextFor(authedRequest('valid-token'));

    for (let attempt = 0; attempt < GEO_ANON_MAX_REQUESTS; attempt += 1) {
      await expect(guard.canActivate(context)).resolves.toBe(true);
    }
    // Still allowed past the anonymous ceiling.
    await expect(guard.canActivate(context)).resolves.toBe(true);

    // A different user has an independent bucket.
    const otherVerify = vi.fn().mockResolvedValue({ id: 'user-2', email: 'b@example.com' });
    const otherGuard = createGuard(otherVerify);
    const otherContext = contextFor(authedRequest('other-token'));
    for (let attempt = 0; attempt < GEO_AUTH_MAX_REQUESTS; attempt += 1) {
      await expect(otherGuard.canActivate(otherContext)).resolves.toBe(true);
    }
    const error = await otherGuard.canActivate(otherContext).catch((caught: unknown) => caught);
    expect((error as { getStatus: () => number }).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
  });

  it('falls back to the anonymous bucket for an invalid/expired token', async () => {
    const verify = vi.fn().mockRejectedValue(new Error('expired'));
    const guard = createGuard(verify);
    const context = contextFor(authedRequest('expired-token'));

    for (let attempt = 0; attempt < GEO_ANON_MAX_REQUESTS; attempt += 1) {
      await expect(guard.canActivate(context)).resolves.toBe(true);
    }
    const error = await guard.canActivate(context).catch((caught: unknown) => caught);
    expect((error as { getStatus: () => number }).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect((error as { message: string }).message).toBe(MessageCode.GEO_RATE_LIMITED);
    expect(verify).toHaveBeenCalled();
  });

  it('supports reset, disable and enable cleanly', async () => {
    const guard = createGuard(vi.fn().mockRejectedValue(new Error('unused')));
    const context = contextFor(anonRequest());

    const attempt = async (): Promise<'allowed' | 'blocked'> => {
      try {
        await guard.canActivate(context);
        return 'allowed';
      } catch {
        return 'blocked';
      }
    };
    const exhaustWindow = async (): Promise<void> => {
      for (let index = 0; index < GEO_ANON_MAX_REQUESTS; index += 1) {
        await attempt();
      }
    };

    await exhaustWindow();
    await expect(attempt()).resolves.toBe('blocked');

    guard.reset();
    await expect(attempt()).resolves.toBe('allowed');

    await exhaustWindow();
    await expect(attempt()).resolves.toBe('blocked');

    guard.disable();
    await expect(attempt()).resolves.toBe('allowed');

    guard.enable();
    await expect(attempt()).resolves.toBe('allowed');
  });
});

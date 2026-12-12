import type { UserProfile } from '@travel-planner/shared';

/** Authenticated principal attached to the request by `JwtAuthGuard`. */
export interface AuthenticatedUser {
  id: string;
  email: string;
}

export interface JwtPayload {
  sub: string;
  email: string;
}

export function toUserProfile(user: {
  id: string;
  email: string;
  displayName: string;
  createdAt: Date;
}): UserProfile {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    createdAt: user.createdAt.toISOString(),
  };
}

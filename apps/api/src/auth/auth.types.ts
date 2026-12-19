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

/** Minimal `users` row shape required to build a public profile. */
export interface UserRecord {
  id: string;
  email: string;
  displayName: string;
  passwordHash: string | null;
  emailVerifiedAt: Date | null;
  googleId: string | null;
  createdAt: Date;
}

/** Access token plus the opaque refresh token that never leaves the API. */
export interface AuthSession {
  accessToken: string;
  expiresIn: number;
  user: UserProfile;
  refreshToken: string;
  refreshExpiresAt: Date;
  rememberMe: boolean;
}

export function toUserProfile(user: UserRecord): UserProfile {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    createdAt: user.createdAt.toISOString(),
    emailVerified: user.emailVerifiedAt !== null,
    hasPassword: user.passwordHash !== null,
    googleLinked: user.googleId !== null,
  };
}

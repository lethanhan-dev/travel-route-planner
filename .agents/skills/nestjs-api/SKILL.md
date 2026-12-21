---
name: nestjs-api
description: Use when creating, modifying, or debugging NestJS 12 modules, controllers, services, DTOs, JWT guards, external geo proxies, or unit/E2E tests inside apps/api/**.
---

# NestJS 12 Backend API Skill (`apps/api`)

## 1. Trigger & Scope
- **Target Scope:** `apps/api/src/**`, `apps/api/test/**`, and shared contracts in `packages/shared/**`.
- **Out of Scope:** Frontend UI (`apps/web/**`) and Prisma schema/migration authoring (see `prisma-postgres`).

## 2. Directory Layout (`apps/api/src/<feature>/`)
```text
apps/api/src/<feature>/
├── dto/
│   ├── create-<feature>.dto.ts
│   └── update-<feature>.dto.ts
├── <feature>.controller.ts
├── <feature>.service.ts
├── <feature>.service.spec.ts
└── <feature>.module.ts
```
- Planned modules: `prisma`, `health`, `auth`, `trips`, `spots`, `clusters`, `geo`.
- Use ESM relative imports with `.js` suffix (e.g., `./trips.service.js`).
- Import shared enums, interfaces, and clustering/routing helpers from `@travel-planner/shared`.

## 3. Architecture & Security Patterns
- **Thin Controller, Rich Service:** Controllers handle routing, guards, status codes, and DTO binding only; services own all business rules, Prisma calls, and external HTTP calls.
- **Validation:** Decorate every `@Body()`, `@Query()`, and `@Param()` DTO with `class-validator` + `class-transformer`. Rely on global `ValidationPipe({ whitelist: true, transform: true })`.
- **Auth & Ownership (`src/auth/`):**
  - Hash passwords with `bcryptjs`; sign short-lived Bearer JWTs (`JWT_EXPIRES_IN=15m`) with `@nestjs/jwt`.
  - Refresh tokens are opaque 32-byte random values stored SHA-256-hashed in `refresh_tokens` and sent as the `httpOnly` `trp_refresh` cookie (`Path=/`, `SameSite=Lax`). Every `/auth/refresh` rotates the row; replayed tokens are rejected.
  - Rate-limit `/auth/login`, `/auth/register`, `/auth/refresh`, `/auth/google`, `/auth/google/callback`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/verify-email`, and `/auth/resend-verification` with `AuthRateLimitGuard` (10 requests / 15 min per IP + route).
  - Use custom `JwtAuthGuard` (`CanActivate`) + `@CurrentUser()` parameter decorator (no `passport` boilerplate).
  - Public routes: `GET /health`, `GET /auth/providers`, `GET /auth/google`, `GET /auth/google/callback`, `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `POST /auth/forgot-password`, `POST /auth/reset-password`, `POST /auth/verify-email`, `GET /shared/:shareToken`.
  - Authenticated auth routes: `GET /auth/me`, `PATCH /auth/me`, `POST /auth/change-password`, `POST /auth/resend-verification`, `POST /auth/logout-all`.
  - All `/trips/*`, `/spots/*`, and `/clusters/*` routes require `JwtAuthGuard`. Stateless `/geo/*` endpoints use `GeoRateLimitGuard` (60 req/min anonymous by IP+route, 180 req/min valid JWT by user+route) to support Guest Mode.
  - **Google OAuth 2.0 (`src/auth/google-oauth.service.ts`):** zero-dep Authorization Code + PKCE `S256` using `node:crypto` + native `fetch` (8s timeout). Signs `state` + `codeVerifier` + `exp` into `httpOnly` `trp_oauth_state` (`Path=/`, `SameSite=Lax`, 10m TTL) with domain-separated HMAC-SHA256 + `timingSafeEqual`. `AuthService.loginWithGoogle` finds by `googleId`, auto-links existing verified email (`AUTH_GOOGLE_ACCOUNT_CONFLICT` if linked to another `googleId`), handles `P2002` create race, issues 30d remember-me session, and exposes `UserProfile.googleLinked`. Reads `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL`, and `FRONTEND_URL` exclusively via `ConfigService` (redirects never carry JWTs or query-supplied origins).
  - **Password Reset & Email Verification (`src/auth/mailer.service.ts`, `src/auth/auth.service.ts`):** zero-dep `MailerService` posting to Resend REST API (`fetch`, 8s timeout) reading `RESEND_API_KEY`, `MAIL_FROM`, and `FRONTEND_URL` via `ConfigService` (console-log fallback when `RESEND_API_KEY` is empty, HTML-escaped bilingual VI/EN templates, never logs API keys on errors). Action tokens (`password_reset` 30m TTL, `email_verify` 24h TTL) are 32-byte CSPRNG `base64url` stored SHA-256-hashed in `auth_tokens`, rotated per `(userId, type)` on issuance, and consumed atomically via compare-and-set (`tx.authToken.updateMany` requiring `count === 1`, else `400 AUTH_TOKEN_INVALID_OR_EXPIRED`). `forgotPassword` always returns `204` (anti-enumeration, allows Google-only accounts to set a password, swallows mail errors); `resetPassword` revokes all active `refresh_tokens` in the same `$transaction`; `register` issues an `email_verify` token in `try/catch` (soft verify — never blocks signup); `resendVerification` enforces `400 AUTH_EMAIL_ALREADY_VERIFIED` and 60s DB cooldown (`429 AUTH_EMAIL_SEND_COOLDOWN`).
  - On cross-user access (`trip.userId !== currentUser.id`), throw `NotFoundException` (`404`) so resource existence is never leaked.
  - **Trips, Sample Templates & Spots (`src/trips/`, `src/spots/`):**
    - `POST /trips/seed/:templateId` seeds any template from `getSampleTripTemplate()` in `@travel-planner/shared` (auto-suffixing duplicate trip titles `(2)`, `(3)` and returning `400` on unknown IDs); keep `POST /trips/seed/dalat` delegating to `seedTemplate(userId, 'dalat')` for backward compatibility.
    - `openingHours` (`@IsOptional()`, `@IsString()`, `@MaxLength(160)`) is persisted on spots (`POST/PATCH /trips/:tripId/spots`, `POST /trips`, `POST /trips/import`), mapped in `trip.mapper.ts`, and appended as the last CSV column in `trip-export.ts`.
  - **Trip Sharing (`src/trips/shared-trips.controller.ts`, `src/trips/share-rate-limit.guard.ts`):**
    - `POST /trips/:id/share` (`JwtAuthGuard`, owner-scoped) toggles/regenerates a 16-char CSPRNG base64url `shareToken` with `P2002` collision retry (`UpdateTripShareDto`).
    - Anonymous `GET /shared/:shareToken` uses `ShareRateLimitGuard` (60 req/min per IP+path → `429 SHARE_RATE_LIMITED`), sets `Cache-Control: no-store`, and projects through `mapSharedTrip` / `mapSharedSpot` (strict allowlist omitting `id`, `userId`, `email`, and `spot.visited`).
    - `POST /shared/:shareToken/clone` (`JwtAuthGuard`) clones inside `$transaction`, remaps `ClusterMeta.customOrder` to newly generated spot IDs, resets `visited: false`, sets `shareToken: null`, and deduplicates the title with `nextAvailableTitle()`.
  - **Cluster metadata (`src/clusters/`):** `PUT /trips/:tripId/clusters/:clusterKey` (rename) and `PUT /trips/:tripId/clusters/:clusterKey/order` (`ReorderClusterDto`: `@IsArray`, `@ArrayMaxSize(100)`, `@IsUUID(undefined, { each: true })`) enforce trip ownership (`404 TRIP_NOT_FOUND`), deduplicate `spotIds`, verify all `spotIds` belong to `tripId` (`404 SPOT_NOT_FOUND`), preserve the sibling field (`customName` ↔ `customOrder`), and delete the row when both are empty.
- **SSRF Protection (`POST /geo/resolve-link`):**
  - Strict hostname allowlist: `maps.app.goo.gl`, `goo.gl`, `www.google.com`, `maps.google.com`.
  - Require `https:` protocol, reject private/loopback IPs and non-allowlisted hosts with `BadRequestException`.
  - Follow redirects manually (`redirect: 'manual'`), max `3` hops, re-validating every `Location` target against the allowlist, and extract optional place `name` from the resolved Google Maps URL.
- **External Geo Proxies (`src/geo/`):**
  - `GET /geo/search`: When optional `GOONG_API_KEY` is configured via `ConfigService`, prioritize Goong Place Autocomplete + Place Detail (extracting optional `opening_hours` and sanitizing `api_key=...` in logs); otherwise (or on failure) fall back seamlessly to parallel Photon + Nominatim (`countrycodes=vn`, `extratags=1`, proper `User-Agent`) merge/dedupe with Vietnamese prefix stripping (`Tòa`/`Chung cư`/`Quán`/`Tiệm`), concise `region`, and in-memory TTL cache.
  - `POST /geo/route`: OSRM public API with `5s` timeout (`AbortSignal.timeout(5000)`), in-memory cache, and graceful fallback to Haversine polyline/ETA on error/timeout.
  - `GET /geo/pois`: Photon Reverse API (`/reverse`) as primary with Overpass API mirrors as fallback (extracting `tags.opening_hours` when present), bbox validation (`<= 0.15°`), 10-min quantized TTL cache, and in-flight dedup.
- **Error Handling & Message Codes:** Throw explicit NestJS HTTP exceptions (`BadRequestException`, `UnauthorizedException`, `ConflictException`, `NotFoundException`) with `MessageCode` enum values from `@travel-planner/shared` (never hardcoded Vietnamese prose or raw `Error` / leaked stack traces). DTO `class-validator` decorators must also pass `{ message: MessageCode.VALIDATION_* }` so the frontend translates them via `react-i18next`.

## 4. Execution Order & Verification
1. Update `@travel-planner/shared` types/helpers if needed.
2. Create DTOs (`dto/*.dto.ts`).
3. Implement `*.service.ts` with explicit return types and `PrismaService` DI.
4. Wire `*.controller.ts`, `JwtAuthGuard`, and `*.module.ts`.
5. Add unit tests (`*.spec.ts`) mocking `PrismaService` / `fetch`, and E2E tests (`test/*.e2e-spec.ts`) covering auth, cross-user `404` isolation, CRUD + Da Lat seed + compute + CSV/JSON export, SSRF rejection, and OSRM fallback. Note: `test/app.e2e-spec.ts` clears `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_CALLBACK_URL` in `beforeEach` (Google OAuth suite) so local `.env` OAuth credentials do not break unconfigured-state E2E assertions.
6. Verify: `pnpm --filter api typecheck`, `pnpm --filter api lint`, `pnpm --filter api test`, `pnpm --filter api build`.

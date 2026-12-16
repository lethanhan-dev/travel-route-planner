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
  - Rate-limit `/auth/login`, `/auth/register`, and `/auth/refresh` with `AuthRateLimitGuard` (10 requests / 15 min per IP + route).
  - Use custom `JwtAuthGuard` (`CanActivate`) + `@CurrentUser()` parameter decorator (no `passport` boilerplate).
  - Public routes: `GET /health`, `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`.
  - Authenticated auth routes: `GET /auth/me`, `PATCH /auth/me`, `POST /auth/change-password`, `POST /auth/logout-all`.
  - All `/trips/*`, `/spots/*`, `/clusters/*`, and `/geo/*` routes require `JwtAuthGuard`.
  - On cross-user access (`trip.userId !== currentUser.id`), throw `NotFoundException` (`404`) so resource existence is never leaked.
  - **Cluster metadata (`src/clusters/`):** `PUT /trips/:tripId/clusters/:clusterKey` (rename) and `PUT /trips/:tripId/clusters/:clusterKey/order` (`ReorderClusterDto`: `@IsArray`, `@ArrayMaxSize(100)`, `@IsUUID(undefined, { each: true })`) enforce trip ownership (`404 TRIP_NOT_FOUND`), deduplicate `spotIds`, verify all `spotIds` belong to `tripId` (`404 SPOT_NOT_FOUND`), preserve the sibling field (`customName` ↔ `customOrder`), and delete the row when both are empty.
- **SSRF Protection (`POST /geo/resolve-link`):**
  - Strict hostname allowlist: `maps.app.goo.gl`, `goo.gl`, `www.google.com`, `maps.google.com`.
  - Require `https:` protocol, reject private/loopback IPs and non-allowlisted hosts with `BadRequestException`.
  - Follow redirects manually (`redirect: 'manual'`), max `3` hops, re-validating every `Location` target against the allowlist.
- **External Geo Proxies (`src/geo/`):**
  - `GET /geo/search`: Photon API (Vietnam bbox + optional base bias) with Nominatim fallback (`countrycodes=vn`, proper `User-Agent`) and in-memory TTL cache.
  - `POST /geo/route`: OSRM public API with `5s` timeout (`AbortSignal.timeout(5000)`), in-memory cache, and graceful fallback to Haversine polyline/ETA on error/timeout.
  - `GET /geo/pois`: Photon Reverse API (`/reverse`) as primary with Overpass API mirrors as fallback, bbox validation (`<= 0.15°`), 10-min quantized TTL cache, and in-flight dedup.
- **Error Handling & Message Codes:** Throw explicit NestJS HTTP exceptions (`BadRequestException`, `UnauthorizedException`, `ConflictException`, `NotFoundException`) with `MessageCode` enum values from `@travel-planner/shared` (never hardcoded Vietnamese prose or raw `Error` / leaked stack traces). DTO `class-validator` decorators must also pass `{ message: MessageCode.VALIDATION_* }` so the frontend translates them via `react-i18next`.

## 4. Execution Order & Verification
1. Update `@travel-planner/shared` types/helpers if needed.
2. Create DTOs (`dto/*.dto.ts`).
3. Implement `*.service.ts` with explicit return types and `PrismaService` DI.
4. Wire `*.controller.ts`, `JwtAuthGuard`, and `*.module.ts`.
5. Add unit tests (`*.spec.ts`) mocking `PrismaService` / `fetch`, and E2E tests (`test/*.e2e-spec.ts`) covering auth, cross-user `404` isolation, CRUD + Da Lat seed + compute + CSV/JSON export, SSRF rejection, and OSRM fallback.
6. Verify: `pnpm --filter api typecheck`, `pnpm --filter api lint`, `pnpm --filter api test`, `pnpm --filter api build`.

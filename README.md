# Travel Route Planner

Modular monolith for travel spot clustering and route planning (`pnpm` workspace).

## Structure
- `packages/shared` (`@travel-planner/shared`) — pure TypeScript types, geospatial math, DBSCAN & Corridor clustering, Nearest Neighbor routing, ETA fallback, Google Maps URL builder, and map-link parser.
- `apps/api` — NestJS 12 ESM API + Prisma 7 (`@prisma/adapter-pg`) + PostgreSQL 16 (port `4001`).
- `infra/docker/docker-compose.yml` — PostgreSQL 16 container (`travel-planner-postgres`, host port `5433`, DB `travel_planner`).
- `docs/mockups/` — approved Desktop v2 and Mobile v2 UI mockups for Milestone 2 (`apps/web`).

## Prerequisites
- Node.js 22+
- `pnpm` 12+
- Docker Desktop

## Quick Start
```bash
pnpm install
cp apps/api/.env.example apps/api/.env   # set DATABASE_URL and JWT_SECRET
pnpm db:up
pnpm --filter api prisma:deploy
pnpm --filter @travel-planner/shared build
pnpm --filter api start:dev
```

## Verification
```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm test:e2e   # requires PostgreSQL running on port 5433
```

## Key API Endpoints
- Public: `GET /health`, `POST /auth/register`, `POST /auth/login`
- Protected (Bearer JWT, user-scoped `404` on mismatch):
  - `GET /auth/me`
  - `GET / POST /trips`, `GET / PATCH / DELETE /trips/:id`, `PUT /trips/:id/settings`
  - `POST /trips/seed/dalat`, `GET /trips/:id/export?format=json|csv`, `POST /trips/import`
  - `POST /trips/:tripId/spots`, `PATCH / DELETE /trips/:tripId/spots/:spotId`
  - `PUT /trips/:tripId/clusters/:clusterKey`, `POST /trips/:tripId/compute`
  - `POST /geo/resolve-link`, `GET /geo/search`, `POST /geo/route`

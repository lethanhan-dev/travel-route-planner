# Travel Route Planner

Modular monolith for travel spot clustering and route planning (`pnpm` workspace).

## Structure
- `packages/shared` (`@travel-planner/shared`) — pure TypeScript types, geospatial math, DBSCAN & Corridor clustering, Nearest Neighbor routing, ETA fallback, Google Maps URL builder, and map-link parser.
- `apps/api` — NestJS 12 ESM API + Prisma 7 (`@prisma/adapter-pg`) + PostgreSQL 16 (port `4001`).
- `apps/web` — Vite + React 19 + Tailwind CSS v4 + `react-leaflet@5` web client (port `5173`).
- `infra/docker/docker-compose.yml` — PostgreSQL 16 container (`travel-planner-postgres`, host port `5433`, DB `travel_planner`).
- `docs/mockups/` — approved Desktop v2 and Mobile v2 UI mockups.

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

## Cloud Deployment (Option A: Supabase + Render/Railway + Vercel)
1. **Database (Supabase PostgreSQL):** Create a Postgres project and copy the Session/Transaction Pooler `DATABASE_URL` (IPv4, `sslmode=require`) and `DIRECT_URL` (Session Pooler / Direct for Prisma migrations).
2. **Backend (`apps/api` on Render or Railway):**
   - Deploy from GitHub using [render.yaml](render.yaml) (Docker build via `apps/api/Dockerfile`, health check `/health`).
   - Required env vars: `DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET` (≥ 32 random chars), `JWT_EXPIRES_IN=7d`, `CORS_ORIGIN=https://<your-web-domain>`.
   - Startup automatically runs `pnpm prisma:deploy && node dist/main.js`.
3. **Frontend (`apps/web` on Vercel):**
   - Import the GitHub repo on Vercel with **Root Directory = `apps/web`** (`apps/web/vercel.json` handles monorepo build + SPA rewrites).
   - Required env var: `VITE_API_URL=https://<your-api-domain>`.

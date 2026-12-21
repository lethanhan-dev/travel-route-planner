---
name: prisma-postgres
description: Use when editing apps/api/prisma/schema.prisma, creating or reviewing migrations, regenerating the Prisma 7 client, or optimizing PostgreSQL queries and indexes in travel-route-planner.
---

# Prisma 7 + PostgreSQL Skill (`apps/api/prisma`)

## 1. Trigger & Scope
- **Target Scope:** `apps/api/prisma/**`, `apps/api/prisma.config.ts`, and Prisma query code in `apps/api/src/**`.
- **Out of Scope:** NestJS controller/DTO wiring (see `nestjs-api`) and pure clustering algorithms (see `geo-clustering`).

## 2. Prisma 7 Stack Rules (Critical — Do Not Use Prisma 6 Syntax)
- **Generator:** `provider = "prisma-client"` with `output = "../src/generated/prisma"`.
- **Imports:** Always import from `../generated/prisma/client.js` (ESM `.js` suffix) — never from `@prisma/client`.
- **Config:** `apps/api/prisma.config.ts` (`defineConfig`) owns `schema`, `migrations.path`, and `datasource.url` (`process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5433/travel_planner?schema=public'`). Do **not** add `url = env("DATABASE_URL")` inside `datasource db` in `schema.prisma`.
- **Runtime:** `PrismaService` extends the generated `PrismaClient` and passes `new PrismaPg({ connectionString: configService.getOrThrow<string>('DATABASE_URL') })`.
- **Regeneration:** After any schema edit, run `pnpm --filter api prisma:generate` before typechecking or compiling.

## 3. Domain Schema & Indexing Strategy
- **Ownership cascade:** `User` → `Trip` (`userId` FK, `onDelete: Cascade`) → `Spot` & `ClusterMeta` (`tripId` FK, `onDelete: Cascade`).
- **Required indexes:** PostgreSQL does not auto-index foreign keys.
  - `Trip`: `@@index([userId])` (or `@@index([userId, updatedAt])`); includes nullable `shareToken String? @unique @db.VarChar(32)` and `sharedAt DateTime? @db.Timestamptz(3)` (added in `20261220181500_trip_sharing`).
  - `Spot`: `@@index([tripId])`; includes nullable `openingHours String?` (free-text or normalized schedule string, added in `20261218011500_spot_opening_hours`) and `isCustomName Boolean @default(false)` (added in `20261221164000_spot_custom_name`).
  - `ClusterMeta`: `@@unique([tripId, clusterKey])`; stores `customName String @default("")` and `customOrder String[] @default([])` so cluster renames and custom spot orders upsert atomically on one row (delete row when both become empty).
- **Timestamps:** Use `DateTime @db.Timestamptz(3)` for `createdAt` / `updatedAt`.
- **Auth tables:** `RefreshToken` (`refresh_tokens`) and `AuthToken` (`auth_tokens`) cascade from `User`. `tokenHash` is `@unique` because every lookup is by SHA-256 hash, and `@@index([userId])` / `@@index([userId, type])` support the revoke-all queries.
- **Strict ownership in queries:** Always filter `Trip` by `{ id: tripId, userId }`, and verify parent `Trip` ownership before reading/writing `Spot` or `ClusterMeta`.
- **Avoid N+1:** Use `include` / `select` or single `findMany` + in-memory grouping; wrap multi-step writes (e.g. Da Lat seed, JSON import) in `this.prisma.$transaction(...)`.

## 4. Safe Migration Rules
- Forward-only migrations; never edit an applied migration.
- Inspect `prisma migrate dev --create-only` SQL before applying to verify defaults, FKs, and indexes.
- Never add `NOT NULL` columns without a default on a populated table.
- **Non-interactive shells:** `prisma migrate dev` aborts without a TTY. Generate the SQL with `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` (the flag is `--to-schema`, not `--to-schema-datamodel`), write it to `prisma/migrations/<timestamp>_<name>/migration.sql`, then `prisma migrate deploy`.
- **Row level security:** append `ALTER TABLE "public"."<table>" ENABLE ROW LEVEL SECURITY;` for every new auth table. NestJS connects as the owner and bypasses RLS, while Supabase PostgREST anon access stays blocked (there are no permissive policies).

## 5. Verification Checklist
1. `pnpm --filter api prisma:generate` succeeds.
2. `pnpm --filter api typecheck` passes.
3. Every FK is indexed and every user-owned query is scoped by `userId`.

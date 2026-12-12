---
trigger: always_on
description: Global workspace engineering rules, monorepo context, ports, and verification conventions for Travel Route Planner.
---

# Travel Route Planner — Workspace Rules

## Project Context
- Architecture: Modular Monolith (`pnpm` workspace: `apps/api` NestJS 12 ESM, `apps/web` Vite + React 19 + `react-leaflet@5` + Tailwind CSS v4, `packages/shared` pure TypeScript types & algorithms).
- Shared package name: `@travel-planner/shared`.
- Database: PostgreSQL 16 (Docker `container_name: travel-planner-postgres`) + Prisma 7 (`@prisma/adapter-pg`).
- Ports (avoid collision with `ai-workspace-saas`):
  - PostgreSQL host port: `5433` (DB: `travel_planner`)
  - NestJS API: `4001`
  - Vite Web (CORS origin): `http://localhost:5173`

## Engineering Rules
1. Stay strictly within the requested milestone/task scope. Do not modify `ai-workspace-saas` or unrelated files.
2. Enforce strict TypeScript. Never use `any` or `@ts-ignore`; use explicit interfaces, generics, or `unknown` with runtime narrowing.
3. Use ESM relative imports with `.js` extensions inside `apps/api` (`"type": "module"`).
4. Validate all external inputs with `class-validator` / `class-transformer` DTOs backed by global `ValidationPipe({ whitelist: true, transform: true })`.
5. Enforce strict Auth & ownership: all `/trips/*`, `/spots/*`, and `/geo/*` endpoints require a valid Bearer JWT, and every Trip/Spot/ClusterMeta query is scoped by `userId === currentUser.id` (return `404` on mismatch).
6. Never hardcode secrets (`DATABASE_URL`, `JWT_SECRET`); read them exclusively via `@nestjs/config` inside `apps/api`.
7. Before finishing any code task, summarize changed files and run `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm build` (plus `pnpm --filter api test:e2e` when Docker/PostgreSQL is available).

## Model Escalation Rule
- If a task requires cross-module architectural redesign, complex concurrency/security refactoring, or a build/type/test failure persists after **2 consecutive fix attempts**, pause and advise the user to switch to a higher-reasoning Pro model, including a ready-to-copy English handoff prompt summarizing current state, blockers, target files, and verification commands.

## Deferred Harness Enhancements (Propose When Triggered)
Proactively propose the matching item **after finishing development** of the related part (present a brief outline and wait for user approval before creating; remove an item once adopted):
- **Project Memory (`docs/lessons-learned.md`):** Propose creating/updating after resolving a non-trivial bug or setup pitfall (e.g., Prisma 7, ESM `.js` imports, `react-leaflet@5`, Docker port `5433`).
- **Lifecycle Hooks (`.agents/hooks.json`):** Propose after observing skipped checks in long sessions, repetitive post-edit checks, or when finishing a milestone and entering pre-release/CI hardening.
- **Other Future Skills:** After completing any new major module/feature area with recurring conventions, propose distilling its proven patterns into a workspace skill (avoid speculative skills upfront unless rigid constraints/contracts require it).

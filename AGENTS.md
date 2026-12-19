# Travel Route Planner — Agent Instructions

Single source of truth for Antigravity, OpenCode/DeepSeek, Copilot, and other
coding agents. Follow this file together with `.agents/rules/workspace-instructions.md`
and the skills under `.agents/skills/`.

## Monorepo Layout
- `apps/api` — NestJS 12 (ESM) + Prisma 7 + PostgreSQL 16.
- `apps/web` — Vite + React 19 + Tailwind CSS v4 + `react-leaflet@5` + `react-i18next`.
- `packages/shared` — `@travel-planner/shared` (pure TypeScript types & algorithms).

## Ports & Infrastructure
- PostgreSQL: `5433` (DB `travel_planner`).
- NestJS API: `4001`.
- Vite Web: `5173`.
- Docker Compose: `infra/docker/docker-compose.yml`.

## Tool Usage (Critical)
- Use built-in file read/search/edit tools only. Never use PowerShell
  `Get-Content`/`Set-Content` (or raw shell redirection) to read/write source —
  it causes Windows UTF-8 mojibake on Vietnamese strings.
- Only use the terminal for `pnpm`, `prisma`, `vitest`, `oxlint`, `tsc`,
  `docker`, and `git` commands.

## Core Engineering Constraints
- Strict TypeScript everywhere: never use `any` or `@ts-ignore`.
- Inside `apps/api`: ESM relative imports with `.js` extensions; import Prisma
  client from `../generated/prisma/client.js`.
- DTOs use `class-validator`/`class-transformer`, backed by global
  `ValidationPipe({ whitelist: true, transform: true })`.
- Auth: strict Bearer JWT on `/trips/*`, `/spots/*`, `/geo/*`; every resource
  query scoped by `userId === currentUser.id` (return `404` on mismatch).
- Use `MessageCode` constants from `@travel-planner/shared` for API exceptions
  and DTO validation messages.
- UI copy via `react-i18next` locales: `apps/web/src/i18n/locales/{vi,en}.json`
  (never hardcode raw UI strings).
- No hardcoded secrets — read all config (`DATABASE_URL`, `JWT_SECRET`, etc.)
  exclusively via `@nestjs/config`.

## References
- Skills: `.agents/skills/` (`geo-clustering`, `nestjs-api`, `prisma-postgres`,
  `web-frontend`).
- Rules: `.agents/rules/workspace-instructions.md`.
- Notes: `docs/lessons-learned.md`, `docs/roadmap.md`.

## Verification
- `pnpm verify` — full build + typecheck + lint + test (run before finishing).
- `pnpm test:e2e` — run additionally when PostgreSQL is up.
- Fresh clones: `pnpm hooks:install` (sets `core.hooksPath` to `.githooks`).

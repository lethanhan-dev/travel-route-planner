# Copilot / DeepSeek Workspace Instructions — Travel Route Planner

## Tool Usage (Critical)
- **NEVER use terminal or PowerShell commands** (`Get-Content`, `Set-Content`, `[System.IO.File]`, `sed`, etc.) to read, search, or edit source files — always use the built-in file reading, search, and editing tools. This avoids repeated terminal confirmations and prevents Windows UTF-8 mojibake on Vietnamese strings.
- Only use the terminal for `pnpm`, `prisma`, `vitest`, `oxlint`, `tsc`, `docker`, and `git` commands.

## Project Context & Rules
- Follow `.agents/rules/workspace-instructions.md` and the relevant skills under `.agents/skills/` (`geo-clustering`, `nestjs-api`, `prisma-postgres`, `web-frontend`).
- Monorepo (`pnpm` workspace): `packages/shared` (`@travel-planner/shared`), `apps/api` (NestJS 12 ESM + Prisma 7 + PostgreSQL 16 on port `5433`, API port `4001`), `apps/web` (Vite + React 19 + Tailwind CSS v4 + `react-leaflet@5` + `react-i18next`, port `5173`).
- Strict TypeScript everywhere: never use `any` or `@ts-ignore`.
- Inside `apps/api`, always use ESM relative imports with `.js` extensions and import Prisma client from `../generated/prisma/client.js`.
- Use `MessageCode` constants from `@travel-planner/shared` for API exceptions/DTO validation and `react-i18next` (`apps/web/src/i18n/locales/{vi,en}.json`) for all UI copy (never hardcode raw UI strings).
- Before finishing any code change, run:
  `pnpm --filter @travel-planner/shared build`, `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` (and `pnpm test:e2e` when PostgreSQL is running).

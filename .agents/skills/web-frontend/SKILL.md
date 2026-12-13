---
name: web-frontend
description: Use when creating, modifying, or debugging Vite, React 19, Tailwind CSS v4, react-leaflet@5 maps, auth/trip hooks, or Vitest tests inside apps/web/**.
---

# Web Frontend Skill (`apps/web`)

## 1. Trigger & Scope
- **Target Scope:** `apps/web/src/**`, `apps/web/vite.config.ts`, `apps/web/package.json`.
- **Out of Scope:** NestJS backend (`apps/api/**`) and pure geo algorithms (`packages/shared/**` — consume them via `@travel-planner/shared`).

## 2. Stack & Directory Layout (`apps/web/src/`)
- **Stack:** Vite + `@vitejs/plugin-react` + React 19 + strict TypeScript (no `any`, no `@ts-ignore`) + Tailwind CSS v4 (`@tailwindcss/vite`) + `react-leaflet@5` + `leaflet` + `lucide-react` + `i18next` + `react-i18next` + `oxlint` + `vitest`.
- **Layout:**
  - `i18n/`: `index.ts` (`i18next` init, `AppLocale`, `setAppLocale`, `getAppLocale`, `translateMessage`), `i18next.d.ts` (typed resources), `locales/vi.json`, `locales/en.json`, `i18n.test.ts` (key parity + full `MessageCode` coverage). Default locale `'vi'`, persisted under `travel-route-planner.locale`, synced to `<html lang>`.
  - `lib/`: pure typed modules (`api.ts`, `password-strength.ts`, `clusterColors.ts`, `categories.ts`, `format.ts`, `download.ts`) with colocated `*.test.ts`.
  - `lib/api.ts`: every fetch sends `credentials: 'include'`; a `401` triggers one single-flight `POST /auth/refresh` and one retry before calling `onUnauthorized`. Requests flagged `preserveSession` (change-password) keep the session on `401` even if refresh fails. `describeApiError` translates `MessageCode` values via `translateMessage`.
  - `contexts/AuthContext.tsx`: access token persisted in `localStorage`, hydrated via `GET /auth/me` and a silent `POST /auth/refresh` fallback on boot; all `travel-route-planner.*` keys except `travel-route-planner.locale` are purged on logout/register.
  - `components/AccountModal.tsx`: display-name edit, change password, and "Đăng xuất tất cả thiết bị"; opened from the user menu in `TripSidebar.tsx` / `MobileLayout.tsx`.
  - Production builds default to the same-origin `/api` prefix rewritten by `apps/web/vercel.json` so the `trp_refresh` cookie stays first-party.
  - `hooks/useTripPlanner.ts`: active trip state, instant client-side clustering via `@travel-planner/shared` (`clusterSpots`), debounced `PUT /trips/:id/settings` & per-cluster `POST /geo/route` with `AbortController`, local `buildHaversineRoute` for straight-line mode, optimistic `visited` toggle.
  - `components/`: `MapView.tsx`, `TripSidebar.tsx` (`>= 768px`), `MobileLayout.tsx` (`< 768px`), `ClusterCard.tsx`, `Omnibox.tsx`, `SpotModal.tsx`, `AuthView.tsx`, `common.tsx`.

## 3. Proven Patterns & Pitfalls (Learned in Repo)
- **Leaflet + Tailwind CSS v4 stacking:**
  - Import `'leaflet/dist/leaflet.css'` in `src/main.tsx`.
  - Set `.leaflet-container { isolation: isolate; z-index: 0; }` — **never** override `.leaflet-pane { z-index: auto; }`, which breaks Leaflet's internal `tile < overlay < marker < popup` pane order.
  - Place app floating controls, dropdowns, and modals at `z-[1000]`–`z-[1050]` and give `<Popup>` `autoPanPaddingTopLeft={[16, 110]}` so popups pan clear of top-right floating controls.
  - Set `.map-popup .leaflet-popup-content-wrapper { background: #ffffff; }` for crisp opaque popups.
- **Custom Leaflet markers (`L.divIcon`):**
  - Always use `L.divIcon` (never default Leaflet PNG marker assets that break under Vite builds) and escape user text with `escapeHtml()` before interpolating into HTML strings.
  - Render numbered circular markers (`1, 2, 3...`) in visit order (`orderedSpots(cluster)`) with cluster colors; keep fallback straight polylines open (`base -> s1 -> s2`, no loop-back to `base`).
- **Cluster colors (`lib/clusterColors.ts`):**
  - Map `cluster-1` → index `0` (`#0D9488`), `cluster-2` → index `1` (`#EA580C`), `cluster-3` → index `2` (`#4F46E5`), wrapping modulo palette size.
  - `core` (corridor starting group) is special-cased: `CORE_COLOR = '#6D28D9'` and badge `'★'`, so it never clashes with `cluster-1`'s teal `'1'`.
  - For custom manual cluster keys (e.g. Da Lat seed `trung-tam`, `trai-mat`, `tuyen-lam`), resolve color & numeric badge from position in the trip's cluster list so they never collapse to gray `?`.
- **Toggleable Map POI Explorer layer:** an "Explore nearby" toggle (`zoom >= 14`) renders cached `L.divIcon` POI markers at `zIndexOffset=100`; each popup offers "add to nearest cluster" and "add to main list" via `planner.createSpot`.
- **UI, i18n & Encoding Conventions:**
  - **No hardcoded user-facing strings** in components, hooks, or libs: put all copy in `src/i18n/locales/vi.json` and `en.json` with identical key trees; use `useTranslation()` in React components and `i18n.t()` / `translateMessage()` in non-React helpers/toasts.
  - Every `MessageCode` in `@travel-planner/shared` must have a matching `messages.<CODE>` entry in both `vi.json` and `en.json` (enforced by `i18n.test.ts`).
  - Keep `vi.json` clean UTF-8 (verify zero mojibake); expose the `VI | EN` `LanguageSwitcher` in `AuthView`, `TripSidebar`, and `MobileLayout`.
  - Desktop & Mobile List cluster headers show distance + duration; **Mobile Map bottom sheet** heading shows cluster badge, name, count, and distance (duration only on sub-line with visited count).
  - Spot popup `Sửa` button uses `Pencil` icon; both Desktop and Mobile List expose the `⋮` spot menu (edit / delete / move cluster).
  - Clicking empty map canvas clears the highlighted cluster (never opens `SpotModal`); the map's bottom-right stack holds zoom `+` / `−` and Fit-all.

## 4. Verification Checklist
1. `pnpm --filter web typecheck`
2. `pnpm --filter web lint` (`oxlint src/`, 0 warnings / 0 errors)
3. `pnpm --filter web test`
4. `pnpm --filter web build`

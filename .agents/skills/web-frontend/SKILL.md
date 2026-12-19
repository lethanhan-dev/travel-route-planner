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
  - `lib/`: pure typed modules (`api.ts`, `password-strength.ts`, `clusterColors.ts`, `categories.ts`, `format.ts`, `download.ts`, `poi.ts`, `batchSpots.ts`, `geolocation.ts`, `mapFocus.ts`, `spotList.ts`) with colocated `*.test.ts`.
  - `lib/api.ts`: every fetch sends `credentials: 'include'`; a `401` triggers one single-flight `POST /auth/refresh` and one retry before calling `onUnauthorized`. Requests flagged `preserveSession` (change-password) keep the session on `401` even if refresh fails. `describeApiError` translates `MessageCode` values via `translateMessage`. Exposes `authProviders()` (`GET /auth/providers`, anonymous) and `getGoogleAuthUrl()`.
  - `contexts/AuthContext.tsx`: `AuthStatus = 'loading' | 'guest' | 'anonymous' | 'authenticated'`. Fetches `authProviders()` on mount (`googleAuthEnabled` auto-hides the Google button when backend env is unset). `startGoogleLogin(origin)` saves `travel-route-planner.oauthReturn` in `sessionStorage` and redirects to `/auth/google`. On `/?oauth=google_success`, awaits a single `oauthSuccessPromiseRef` calling `client.request('/auth/refresh', { method: 'POST', anonymous: true })` (bypassing `onAuthRefreshed`) and `migrateGuestTrips(client)` **before** `setStatus('authenticated')`. On `/?oauth_error`, keeps guest trips intact and sets `oauthModalError` (reopening `AuthModal` via `App.tsx`) or `error` (`AuthView`). `changePassword` flips `user.hasPassword = true` in local state. All `travel-route-planner.*` keys except `LOCALE_STORAGE_KEY` and `GUEST_STORAGE_KEY` are purged on logout/register.
  - `components/AccountModal.tsx`: display-name edit, read-only `GoogleLogo` + `Đã liên kết Google` badge when `user.googleLinked`, change password (no current password required when `hasPassword === false`), and "Đăng xuất tất cả thiết bị"; opened from the user menu in `TripSidebar.tsx` / `MobileLayout.tsx`.
  - `components/AuthView.tsx` & `components/AuthModal.tsx`: shared `AuthForm` + reusable `GoogleLogo` SVG (`continueWithGoogle` button + `orUseEmail` divider rendered below tabs only when `googleAuthEnabled`); `AuthModal` passes `oauthOrigin="auth-modal"` and clears `oauthModalError` on close/mode switch.
  - Production builds default to the same-origin `/api` prefix rewritten by `apps/web/vercel.json` so the `trp_refresh` cookie stays first-party.
  - `hooks/useTripPlanner.ts`: active trip state, instant client-side clustering via `@travel-planner/shared` (`clusterSpots`), `orderClusterSpots`/`hasCustomOrder`, per-cluster optimistic debounced `reorderCluster`/`resetClusterOrder` (with per-`clusterKey` `Map` seq & burst baseline rollback), `previewClusterForSpot`, `lastMutatedSpot` (4s auto-clear + cluster-aware toasts), debounced `PUT /trips/:id/settings` & per-cluster `POST /geo/route` with `AbortController`, local `buildHaversineRoute` for straight-line mode, optimistic `visited` toggle.
  - `hooks/usePointerReorder.ts`: unified Pointer Events floating drag-and-drop (`usePointerReorder` with resting-rect + scroll snapshot, `commit()` before `releasePointerCapture()`, `dragOffsetY`/`railY`, Desktop 5px full-row drag + immediate grab handle), `useTouchLongPress` (400ms), and `useFlipReorder` (220ms FLIP glide).
  - `components/`: `ErrorBoundary.tsx` (wraps `AuthProvider`/`App` in `main.tsx`), `MapView.tsx`, `TripSidebar.tsx` (`>= 768px`, collapsible `w-[380px]` ↔ `w-0` with left-edge toggle tab and `Theo cụm | Tất cả điểm` view toggle), `MobileLayout.tsx` (`< 768px`, dedicated top-left Trip Switcher dropdown vs top-right User Menu, live on-map clustering drawer, `Theo cụm | Tất cả điểm` toggle in List tab), `AllSpotsList.tsx`, `ClusterCard.tsx`, `ClusterSettings.tsx`, `Omnibox.tsx`, `SearchDropdown.tsx`, `SampleTripsModal.tsx`, `OpeningHoursBadge.tsx`, `SpotModal.tsx`, `CreateTripModal.tsx`, `EditTripModal.tsx`, `TripSpotsEditor.tsx`, `AccountModal.tsx`, `AuthView.tsx`, `common.tsx`.

## 3. Proven Patterns & Pitfalls (Learned in Repo)
- **Leaflet + Tailwind CSS v4 stacking:**
  - Import `'leaflet/dist/leaflet.css'` in `src/main.tsx`.
  - Set `.leaflet-container { isolation: isolate; z-index: 0; }` — **never** override `.leaflet-pane { z-index: auto; }`, which breaks Leaflet's internal `tile < overlay < marker < popup` pane order.
  - Enforce a strict 5-tier z-index hierarchy: Leaflet container (`z-0`, `isolation: isolate`) < Map floating controls & bottom sheet (`z-[1000]`) < Headers & Dropdowns (`z-[1050]`, including `<header>` in `MobileLayout`) < Modals (`z-[1100]`) < Toasts (`z-[1200]`).
  - Attach a `ResizeObserver` on `map.getContainer()` inside `MapHandle` calling `map.invalidateSize({ animate: false })` so collapsing/expanding the desktop sidebar never leaves grey unrendered tile strips.
  - Give standard `<Popup>` `autoPanPaddingTopLeft={[16, 110]}` and POI `<Popup>` `autoPanPaddingTopLeft={[16, 160]}` (clearing the 3-row top-right controls + POI category pills).
  - Set `.map-popup .leaflet-popup-content-wrapper { background: #ffffff; }` for crisp opaque popups.
- **Custom Leaflet markers (`L.divIcon`) & Route Rendering:**
  - Always use `L.divIcon` (never default Leaflet PNG marker assets that break under Vite builds) and escape user text with `escapeHtml()` before interpolating into HTML strings.
  - Render numbered circular markers (`1, 2, 3...`) in visit order (`orderedSpots(cluster)`) with cluster colors; keep fallback straight polylines open (`base -> s1 -> s2`, no loop-back to `base`).
  - Suppress polylines in `MapView` while `routeMode === 'osrm' && routesLoading` (paired with synchronous `routesKey !== routeInputKey` staleness in `useTripPlanner`) so switching clustering modes never flashes stale routes or dashed straight lines.
  - **Transient clustering visual guides (`2800ms` auto-hide on same-trip mode/slider edit):** Corridor mode renders the violet dashed core radius ring + direction sector wedges; DBSCAN mode renders per-spot dashed circles of radius `epsKm / 2` (two circles touch/overlap iff `haversineKm(A, B) <= epsKm`).
  - **Mobile Map controls & Full-Map mode:** hide bottom-left zoom/recenter stack and `+` FAB whenever `sheetOpen || clusterDrawerOpen || mapPickSession || mobileMapFullscreen`; mobile `<Popup>` uses bottom inset `[16, 190]` (cleared when `mobileMapFullscreen` is active). `mobileMapFullscreen` (lifted in `App.tsx`, auto-reset on Desktop / tab switch / `startMapPick`) hides `<header>`, tab bar, route/explore/cluster controls, FAB, `ClusterSheet`, and drawer, showing only a top-left `Expand` button in normal mode and a single floating top-right `Minimize2` exit pill in fullscreen mode (full-viewport CSS, iOS Safari compatible; `ResizeObserver` invalidates Leaflet tiles automatically).
- **Cluster colors (`lib/clusterColors.ts`):**
  - Map `cluster-1` → index `0` (`#0D9488`), `cluster-2` → index `1` (`#EA580C`), `cluster-3` → index `2` (`#4F46E5`), wrapping modulo palette size.
  - `core` (corridor starting group) is special-cased: `CORE_COLOR = '#6D28D9'` and badge `'★'`, so it never clashes with `cluster-1`'s teal `'1'`.
  - For custom manual cluster keys (e.g. Da Lat seed `trung-tam`, `trai-mat`, `tuyen-lam`), resolve color & numeric badge from position in the trip's cluster list so they never collapse to gray `?`.
- **Toggleable Map POI Explorer layer:**
  - Default OFF; when ON at `zoom >= 14`, `MapPoiWatcher` debounces (`600ms`) clamped bbox fetches via `GET /geo/pois` (with `AbortController`), skips `moveend` refetches while a popup is open (`popupopen`/`popupclose`), and renders cached `24×24` `L.divIcon` markers (`.map-pin__poi`) at `zIndexOffset=100` filtered against existing trip spots (`<= 30m`).
  - `MapViewport` uses `pauseAutoFitRef` (`exploreEnabled`) on the same trip so adding a POI preserves zoom; each POI popup offers "Add to nearest cluster" (`manualClusterId`) and "Add to main list" (`manualClusterId: null`).
- **Design System, Typography & Trip Modal Patterns:**
  - **Sentence Case labels everywhere** — never use `uppercase tracking-wider text-slate-400` on labels (keep `VI | EN` in `common.tsx` as the sole uppercase exception).
  - **3-level form & card contrast hierarchy (all modals, sidebar, mobile, auth):**
    - Labels: `text-xs font-semibold text-slate-700` (`text-brand-700` on Starting Point cards, `text-[11px] font-semibold text-violet-700` on base map popup).
    - Values / Titles: `text-slate-900 font-semibold` (inputs/textareas: `border-slate-300/90 bg-slate-50/70 text-slate-900 font-medium placeholder:font-normal placeholder:text-slate-400 focus:bg-white focus:border-brand-600 focus:ring-2 focus:ring-brand-500/20`).
    - Hints / Subtext: `text-slate-500`; unified bordered secondary Cancel buttons (`rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50`).
  - **Category filter pills (Desktop & Mobile):** hide zero-count pills (`id === 'all' || count > 0 || id === categoryFilter`) and hide the bar when `spots.length === 0 && categoryFilter === 'all'`; active `bg-ink-900 text-white`, inactive with `count > 0` `bg-slate-100 text-slate-700 hover:bg-slate-200/80`; Mobile List uses a single horizontal scrollable row.
  - **SpotModal, SearchDropdown & Cluster assignment feedback:**
    - Render `SearchDropdown` with `inline` inside any scrollable `<Modal>` (`CreateTripModal`, `EditTripModal`, `TripSpotsEditor`, `SpotModal`) to avoid clipping; include its fallback card (Open Google Maps / Pin on map / Paste link) on zero results or when no exact match is found.
    - When launching `Pin-on-Map` from a modal, pass `minimized` to `<Modal>` instead of unmounting so unsaved drafts stay intact; also support Desktop right-click quick add on the map canvas.
    - Gate GPS button to `mode === 'base'` only; adopt named geo search results in `applyResult` (preserving typed name only for raw pasted coordinates); forward `AbortSignal` to `client.searchGeo` and reset `searching`/`resolving` on cleanup/early return; use `parsed.lat`/`parsed.lng` directly when `parsed.kind === 'coordinates'`.
    - Show soft duplicate-spot warning (`findDuplicateSpot`), read-only `openingHours` display (`Lock` + `hours.readOnly` + `<OpeningHoursBadge size="sm" />`, hidden when empty, preserving existing hours on save and updating from named search results in `applyResult`), live `previewClusterForSpot` badge before saving, and cluster-aware toasts + `lastMutatedSpot` (4s auto-expand, scroll-into-view, tinted row highlight & badge in `ClusterCard` / Mobile `ClusterSheet`) after saving.
  - **Map Recenter, Sample Trips & Opening Hours UI:**
    - Map bottom-right controls include 1-shot `Về vị trí của tôi` (renders blue GPS dot + accuracy circle without overwriting trip `base`) and `Về điểm xuất phát` (visible when trip `base` exists), plus `+` / `−` and Fit-all.
    - `SampleTripsModal` exposes 8 Vietnam templates filtered by region (`all | south | central | north`) and silent permission-gated GPS recommendation (only auto-reads GPS if `navigator.permissions.query({ name: 'geolocation' })` is `'granted'`; otherwise waits for explicit click on `"Gợi ý theo vị trí của tôi"`).
    - `OpeningHoursBadge` evaluates `spot.openingHours` / `poi.openingHours` via `evaluateOpeningHours()` from `@travel-planner/shared` and renders compact semantic badges (`Đang mở` emerald / `Sắp đóng` amber / `Đã đóng` rose / `Mở cả ngày` teal) on `ClusterCard`, `AllSpotsList`, and map popups (omitting the badge cleanly when hours are absent).
  - **React 19 event safety:** always capture `const value = event.currentTarget.value` synchronously before calling a functional `setState((prev) => ...)` updater (`event.currentTarget` becomes `null` once DOM dispatch completes), and never nest `setState` calls inside another `setState` updater.
  - **Trip spot staging (`TripSpotsEditor` + `mergeStagedSpots`):** shared by `CreateTripModal` and `EditTripModal` (`widthClass="max-w-lg"`), offering a 2-mode `Segmented` switcher (`single | batch`) and automatic deduplication by normalized name or `<= 30m` proximity. Import/Export JSON/CSV buttons are currently hidden from UI while API/hook remain available.
- **UI, i18n & Encoding Conventions:**
  - **No hardcoded user-facing strings** in components, hooks, or libs: put all copy in `src/i18n/locales/vi.json` and `en.json` with identical key trees; use `useTranslation()` in React components and `i18n.t()` / `translateMessage()` in non-React helpers/toasts.
  - Every `MessageCode` in `@travel-planner/shared` must have a matching `messages.<CODE>` entry in both `vi.json` and `en.json` (enforced by `i18n.test.ts`).
  - Keep `vi.json` clean UTF-8 (verify zero mojibake); expose the `VI | EN` `LanguageSwitcher` in `AuthView`, `TripSidebar`, and `MobileLayout`.
  - Desktop & Mobile List cluster headers show distance + duration; **Mobile Map bottom sheet** heading shows cluster badge, name, count, and distance (duration only on sub-line with visited count).
  - Spot popup `Sửa` button uses `Pencil` icon; both Desktop and Mobile List expose the `⋮` spot menu (edit / delete / move cluster).
  - Clicking empty map canvas clears the highlighted cluster (never opens `SpotModal`); the map's bottom-right stack holds zoom `+` / `−` and Fit-all.
  - **Custom in-cluster reorder & focus sync:**
    - Render the glowing insertion rail inside `<div className="relative">` as a sibling to `<ul>` (never directly inside `<ul>`). On Mobile (`ClusterCard` mobile variant & `ClusterSheet`), gate drag behind explicit Reorder Mode (`⇅ Sắp xếp` ↔ `Xong` or 400ms long-press) with `touch-none` grab handles for iOS Safari / Android Chrome scroll safety.
    - Render `SpotOptionsMenu` via `createPortal(..., document.body)` so dimmed cards (`opacity-45 hover:opacity-90`) never fade or trap the `⋮` dropdown; active interactions inside a dimmed card auto-call `onFocusCluster(cluster.key)`.
    - Carry a monotonic `seq` on `focusCluster` (`MapFocusCluster`) so repeated taps always re-fly; wire Mobile `ClusterSheet` pills to `handlers.onFocusCluster` (keeping passive `onSelectCluster` for the fallback `useEffect`), read cluster coordinates via `useRef` in `MapViewport`, and call `flyToBounds` with clamped padding from `lib/mapFocus.ts` clearing top controls and the Mobile bottom sheet.

## 4. Verification Checklist
1. `pnpm --filter web typecheck`
2. `pnpm --filter web lint` (`oxlint src/`, 0 warnings / 0 errors)
3. `pnpm --filter web test`
4. `pnpm --filter web build`

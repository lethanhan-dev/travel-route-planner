# Lessons Learned — Travel Route Planner

Concise log of real repo-specific bugs, setup pitfalls, and deployment gotchas. Read before debugging related areas.

## Database & Deployment (`prisma`, `supabase`, `render`, `docker`)

### [2026-12-19] Google Auth Platform requires Branding URLs (and NO App Logo) to publish (`oauth`, `gcp`)
- **Symptom:** The `Publish app` button in Google Auth Platform (`Audience`) stayed disabled with `"complete your configuration on the Branding page"`, and uploading an App Logo triggers manual Google verification.
- **Root Cause:** For External apps, Google requires `Application home page`, `Application privacy policy link`, and `Authorized domain` (`vercel.app` or `<app>.vercel.app`) before unlocking publishing.
- **Prevention:** Leave **App logo** empty, fill `Application home page` + `Application privacy policy link` + `Authorized domain` on **Branding**, save, then click **Publish app** (basic `openid`/`email`/`profile` scopes need no verification).

### [2026-12-19] Same-origin OAuth callbacks via Vercel rewrite for iOS Safari (`oauth`, `render`, `vercel`)
- **Symptom:** Routing `GOOGLE_CALLBACK_URL` directly to Render's `*.onrender.com` origin risks iOS Safari ITP dropping `trp_oauth_state` / `trp_refresh` cookies, and passing JWTs in redirect URLs leaks tokens to browser history.
- **Root Cause:** Cross-site redirects treat Render and Vercel as third-party origins for `SameSite=Lax` `httpOnly` cookies.
- **Prevention:** Point `GOOGLE_CALLBACK_URL` to `https://<vercel-domain>/api/auth/google/callback` (proxied by `apps/web/vercel.json`) and redirect only to `/?oauth=google_success` or `/?oauth_error=<MessageCode>`.

### [2026-12-24] Custom domain OAuth redirect mismatch & host-bound cookies (`oauth`, `render`, `vercel`)
- **Symptom:** Logging in with Google on `https://xepchuyendi.com/` redirected to `https://travel-route-planner-pink.vercel.app/app` in Guest mode.
- **Root Cause:** `trp_oauth_state` and `trp_refresh` are host-bound `httpOnly` cookies; Render env vars (`FRONTEND_URL`, `GOOGLE_CALLBACK_URL`) still pointed to `.vercel.app`, causing state verification or `/api/auth/refresh` to miss the cookie.
- **Prevention:** Sync `FRONTEND_URL`, `GOOGLE_CALLBACK_URL`, `CORS_ORIGIN` on Render and Google Auth Platform to the canonical domain `https://xepchuyendi.com`, and permanently redirect the legacy `travel-route-planner-pink.vercel.app` host in [apps/web/vercel.json](../apps/web/vercel.json).

### [2026-12-18] `GOONG_API_KEY` is optional; new Goong accounts return `E218` until admin activation (`render`, `apps/api/src/geo`)
- **Symptom:** Creating a Goong REST API key on `account.goong.io` fails with `E218` (`Bạn chỉ có thể tạo key khi được admin kích hoạt`).
- **Root Cause:** Since 04/2026 Goong requires manual admin activation (`admin@goong.io` / `0869697502`) before new accounts can generate keys.
- **Prevention:** Keep `GOONG_API_KEY` unset/optional on Render so `GET /geo/search` uses the free parallel Photon + Nominatim fallback; once Goong activates the account, add `GOONG_API_KEY` in Render Dashboard (`Environment`) with zero code changes needed.

### [2026-12-13] `PrismaPg` + `pg` v8.16 fails TLS with Supabase Pooler `sslmode=require` (`apps/api`, `supabase`)
- **Symptom:** `prisma migrate deploy` succeeded, yet runtime `GET /health` reported `database: "disconnected"`.
- **Root Cause:** Node `pg` v8.16 treats `?sslmode=require` strictly (`verify-full`), triggering `SELF_SIGNED_CERT_IN_CHAIN` against Supabase's pooler certificate.
- **Prevention:** In [prisma.service.ts](../apps/api/src/prisma/prisma.service.ts), strip `sslmode=require` from `connectionString` and pass `ssl: { rejectUnauthorized: false }` to `new PrismaPg(...)` (leaving non-SSL local URLs unchanged).

### [2026-12-13] Supavisor `ECIRCUITBREAKER` after rotating DB password (`supabase`, `render`)
- **Symptom:** `prisma migrate deploy` failed with `FATAL: (ECIRCUITBREAKER) too many authentication failures, new connections are temporarily blocked`.
- **Root Cause:** Old running Render container and `/health` pings kept sending the previous password right after rotation, triggering Supavisor's temporary auth block.
- **Prevention:** Wait out `blocked until` in Supabase Pooler Logs (or temporarily Suspend the Render service 5–10 minutes), ensure passwords use alphanumeric chars (or URL-encode `@` as `%40`), and trigger Manual Deploy once unblocked.

### [2026-12-13] Supabase `public` tables created with RLS disabled (`supabase`, `security`)
- **Symptom:** Supabase flagged all 5 Prisma tables (`_prisma_migrations`, `users`, `trips`, `spots`, `cluster_meta`) as `rls_disabled` (exposed via public PostgREST anon key).
- **Root Cause:** Prisma migrations create tables without `ENABLE ROW LEVEL SECURITY`.
- **Prevention:** Enable RLS on every new table (with no permissive policies) since NestJS connects as `postgres` and bypasses RLS while PostgREST anon access stays blocked.

### [2026-12-12] Docker Compose project name collision with sibling repo (`infra/docker`)
- **Symptom:** `docker compose -f infra/docker/docker-compose.yml up -d` recreated `ai-workspace-postgres` from the sibling repo.
- **Root Cause:** Without a top-level `name:`, Docker Compose derived the project name from the folder name (`docker`), matching `ai-workspace-saas/infra/docker`.
- **Prevention:** Keep `name: travel-route-planner` at the top of [docker-compose.yml](../infra/docker/docker-compose.yml).

### [2026-12-12] `.dockerignore` must use `**/node_modules` for pnpm workspaces (`docker`, `apps/api`)
- **Symptom:** Docker build stage failed with `Cannot find module '/app/packages/shared/node_modules/typescript/bin/tsc'`.
- **Root Cause:** `node_modules` at `.dockerignore` root did not exclude nested workspace `packages/shared/node_modules` symlinks copied from Windows.
- **Prevention:** Keep `**/node_modules` and `**/dist` in [.dockerignore](../.dockerignore) so Linux workspace binaries link cleanly inside the container.

## Backend API & Shared (`apps/api`, `packages/shared`)

### [2026-12-19] `app.e2e-spec.ts` failed when local `.env` defined Google OAuth keys (`apps/api`, `test`)
- **Symptom:** `apps/api/test/app.e2e-spec.ts` failed (`20/21`) when local `apps/api/.env` contained `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_CALLBACK_URL`.
- **Root Cause:** The E2E test asserted the unconfigured Google OAuth state without isolating process env vars loaded from `.env`.
- **Prevention:** Clear `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_CALLBACK_URL` in `beforeEach` inside [app.e2e-spec.ts](../apps/api/test/app.e2e-spec.ts).

### [2026-12-18] Omitted weekdays in OSM `opening_hours` must resolve to `closed`, not `unknown` (`packages/shared`)
- **Symptom:** A weekday-restricted schedule like `Tu-Th,Sa-Su 07:30 – 10:30` evaluated on Friday returned `status: 'unknown'` instead of `'closed'`.
- **Root Cause:** `resolveDaySchedule()` returned `null` for both unparseable strings and valid weekday schedules that simply omitted the current day.
- **Prevention:** Separate parsed-valid weekday schedules from invalid text in `evaluateOpeningHours()` ([openingHours.ts](../packages/shared/src/openingHours.ts)) so omitted days return `'closed'` while unparseable strings return `'unknown'`.

### [2026-12-18] Goong API key logging & OSM Vietnam address fallback (`apps/api/src/geo`)
- **Symptom:** Vietnamese apartment/shop queries (e.g. `Tòa S2.03 Vinhome Grand Park`) missed results on Photon-only lookup, and Goong URLs embed `api_key` in the query string.
- **Root Cause:** Photon alone lacks many VN building prefixes, while Goong provides higher VN accuracy + optional `opening_hours` only when `GOONG_API_KEY` is configured.
- **Prevention:** Prefer Goong (Autocomplete + Place Detail) when `GOONG_API_KEY` is configured via `ConfigService`, sanitize `api_key=...` before logging, and fall back to parallel Photon + Nominatim (`extratags=1`) merge/dedupe with VN prefix stripping (`Tòa`/`Chung cư`/`Quán`/`Tiệm`) in [geocoding.service.ts](../apps/api/src/geo/geocoding.service.ts).

### [2026-12-17] Running `pnpm build` / `nest build` crashes an active `start:dev` watch server (`apps/api`)
- **Symptom:** Running `pnpm build` while `pnpm --filter api start:dev` was active killed the API with `Cannot find module '.../apps/api/dist/main'`.
- **Root Cause:** `nest build` deletes and recreates `apps/api/dist`, racing with the running `--watch` Node child process.
- **Prevention:** Check and restart `pnpm --filter api start:dev` after any full `pnpm build` / `nest build` when keeping local dev servers running.

### [2026-12-13] Public Overpass API mirrors unreliable (`502` / DB socket errors) for live POI queries (`apps/api/src/geo`)
- **Symptom:** `GET /geo/pois` timed out or returned `503 GEO_POI_UNAVAILABLE` in live browser smoke testing (`overpass-api.de` returned `502`, `kumi.systems` returned XML `osm3s_osm_base` socket error).
- **Root Cause:** Public Overpass instances frequently throttle/overload on multi-clause `nwr` queries across wide city bounding boxes.
- **Prevention:** Use Photon Reverse API (`GET https://photon.komoot.io/reverse?lat&lon&radius&limit=50&osm_tag=...`) as primary (~0.5–1.5s, 6 categories in one request) with lighter Overpass `nw` mirrors as fallback, backed by a 10-min quantized-bbox `TtlCache` and in-flight deduplication in [poi.service.ts](../apps/api/src/geo/poi.service.ts).

### [2026-12-13] `prisma migrate dev` aborts in non-TTY shells; `--to-schema-datamodel` is gone in Prisma 7 (`apps/api/prisma`)
- **Symptom:** `prisma migrate dev --create-only --name auth_upgrade` failed with a non-interactive-environment error, and `migrate diff --to-schema-datamodel` was rejected as an unknown flag.
- **Root Cause:** `migrate dev` needs a TTY prompt, and Prisma 7 renamed the diff target to `--to-schema`.
- **Prevention:** Run `pnpm exec prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`, write the SQL into `prisma/migrations/<timestamp>_<name>/migration.sql`, then `pnpm exec prisma migrate deploy && pnpm --filter api prisma:generate`.

### [2026-12-13] Refresh cookie must use `Path=/` for the Vercel `/api` rewrite (`apps/api/src/auth`, `apps/web`)
- **Symptom:** `/auth/refresh` worked on `localhost:4001` but the cookie was never sent to `/api/auth/refresh` behind the rewrite.
- **Root Cause:** A `Path=/auth` cookie only matches `/auth/*`, so the browser dropped it for the rewritten `/api/auth/*` path.
- **Prevention:** Keep `path: '/'` in [auth.cookies.ts](../apps/api/src/auth/auth.cookies.ts) and keep the `/api/:path*` rewrite **before** the SPA fallback in [apps/web/vercel.json](../apps/web/vercel.json); the production build defaults to the same-origin `/api` prefix so the cookie stays first-party (`SameSite=Lax`).

### [2026-12-13] A `401` is not always an expired session (`apps/web/src/lib/api.ts`)
- **Symptom:** Typing a wrong current password in the account modal signed the user out everywhere locally.
- **Root Cause:** `POST /auth/change-password` answers `401` for a wrong current password, and the shared `401` handler cleared the stored session.
- **Prevention:** Mark such requests `preserveSession: true` so the single-flight refresh still runs for a genuinely expired access token but a final `401` never calls `onUnauthorized`.

### [2026-12-12] Build `@travel-planner/shared` before typechecking `apps/api` (`monorepo`)
- **Symptom:** `pnpm --filter api typecheck` threw `TS2307: Cannot find module '@travel-planner/shared'`.
- **Root Cause:** `apps/api` resolves `@travel-planner/shared` types from `packages/shared/dist/index.d.ts`.
- **Prevention:** Run `pnpm --filter @travel-planner/shared build` (or `pnpm build`) before running API typecheck/lint standalone.

### [2026-12-12] OSRM `?geometries=geojson` returns an object, not a JSON string (`apps/api/src/geo`)
- **Symptom:** OSRM route geometry always decoded to `[]`.
- **Root Cause:** `decodeGeoJsonLine()` ran `JSON.parse()` unconditionally on `route.geometry`, which OSRM already returns as `{ type: 'LineString', coordinates }`.
- **Prevention:** Handle both object and string shapes in `decodeGeoJsonLine()` and keep Haversine fallback from duplicating stop `0`.

## Frontend (`apps/web`)

### [2026-12-24] MapLibre GL v6 worker fails under Vite dev without explicit `setWorkerUrl` (`apps/web`, `maplibre`, `vite`)
- **Symptom:** MapLibre GL v6 logged `Worker failed to load. Check that the worker URL is correct.` in Vite dev and triggered the OSM raster fallback instead of rendering OpenFreeMap Liberty vector tiles.
- **Root Cause:** `maplibre-gl@6` ships `dist/maplibre-gl-worker.mjs` (and has no default export); Vite dev pre-bundling breaks MapLibre's default relative worker URL resolution.
- **Prevention:** Use namespace import `import * as maplibregl from 'maplibre-gl'`, import `maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'`, call `maplibregl.setWorkerUrl(maplibreWorkerUrl)` once in [maplibre.ts](../apps/web/src/lib/maplibre.ts), and ignore non-fatal tile/sprite/glyph errors in `attachVectorFallback` once style layers exist.

### [2026-12-24] MapLibre GL v6 `fitBounds` throws `Invalid LngLat (NaN, NaN)` on `maxZoom: undefined` (`apps/web`, `maplibre`)
- **Symptom:** Loading an authenticated trip threw `Error: Invalid LngLat object: (NaN, NaN)` inside `cameraForBoxAndBearing`.
- **Root Cause:** Passing an explicit `{ maxZoom: undefined }` property overwrites MapLibre's default `maxZoom`, causing `Math.min(..., undefined)` to evaluate to `NaN`.
- **Prevention:** Spread `maxZoom` conditionally (`...(options.maxZoom !== undefined ? { maxZoom: options.maxZoom } : {})`) whenever calling `map.fitBounds(...)` in [MapView.tsx](../apps/web/src/components/MapView.tsx).

### [2026-12-24] `SharedTripMap` StrictMode fit skip and lazy `maplibre-gl.css` attribution overlap (`apps/web`, `maplibre`)
- **Symptom:** `/s/:shareToken` stayed centered on Da Lat in Vite dev (`StrictMode`), and the desktop attribution pill overlapped the bottom-right map controls on both `/app` and `/s/:shareToken`.
- **Root Cause:** `lastFitSignatureRef` was assigned before checking `isMapReady(map)` and was not reset in map cleanup across React 19 StrictMode remounts; lazy-loaded `maplibre-gl.css` loaded after `index.css` with equal `(0,1,0)` specificity on `.maplibregl-ctrl-bottom-right`.
- **Prevention:** Reset `lastFitSignatureRef`/`pendingFitRef` in cleanup, gate caching on `isMapReady(map)`, flush pending fits on `map.on('resize')` in [SharedTripMap.tsx](../apps/web/src/components/SharedTripMap.tsx), and boost selector specificity (`.maplibregl-map .maplibregl-ctrl-bottom-right`) in [index.css](../apps/web/src/index.css).

### [2026-12-20] Leaflet `Escape` key & orphaned popups on programmatic focus clears (`apps/web`)
- **Symptom:** Pressing `Escape` did nothing after clicking a marker or sidebar spot, and `Fit All`, cluster focus, or day-filter changes cleared spot highlight while leaving the old popup open.
- **Root Cause:** Leaflet's built-in keyboard handler only fires while `.leaflet-container` holds focus (markers/buttons steal focus), and resetting React focus state does not close Leaflet popups.
- **Prevention:** Call `map?.closePopup()` in `fitAll`, `focusCluster`, and `dayFilter` effects, and attach a `window` `keydown` `Escape` listener (skipping when `[role="dialog"]` is open) in [MapView.tsx](../apps/web/src/components/MapView.tsx) and [SharedTripMap.tsx](../apps/web/src/components/SharedTripMap.tsx); guard `popupclose` with `current === spotId` so fast A → B clicks never clear B.

### [2026-12-20] Mobile `ClusterSheet` with `DayFilterBar` overlapped bottom map controls (`apps/web`)
- **Symptom:** On mobile (`390×844`), once a trip had scheduled days, the collapsed `ClusterSheet` covered the bottom-left `Fit All` control and bottom-right `+` FAB.
- **Root Cause:** Rendering `DayFilterBar` inside `ClusterSheet` adds ~45px of height beyond the static `bottom-[10.5rem]` clearance used for floating map controls.
- **Prevention:** Conditionally raise mobile map control and FAB bottom offset to `bottom-[13.5rem]` whenever `planner.tripDays.days.length > 0` in [MapView.tsx](../apps/web/src/components/MapView.tsx) and [MobileLayout.tsx](../apps/web/src/components/MobileLayout.tsx).

### [2026-12-20] Installing a package while `vite dev` runs can trigger transient React context mismatch (`apps/web`, `vite`)
- **Symptom:** Right after installing `uqr` and completing Guest → Register → Switch Trip during the first browser run on `vite dev`, `ErrorBoundary` caught `Error: useAuth must be used inside <AuthProvider>` (resolved on reload and did not reproduce on a fresh dev server).
- **Root Cause:** `vite dev` logged `Re-optimizing dependencies because lockfile has changed`, temporarily creating mismatched React module instances across chunks until a full reload.
- **Prevention:** Cleanly restart `pnpm --filter web dev` (and reload open tabs) after installing dependencies in `apps/web` before running live browser QA smoke tests.

### [2026-12-20] Stale Vite dev-server transform cache served old component code (`apps/web`, `vite`)
- **Symptom:** After editing `TripSidebar.tsx` during rapid multi-file updates, the browser still rendered the old empty-day UI even though the file on disk contained `quickAssignHint` and `vite build` passed.
- **Root Cause:** A long-running `vite dev` instance served a stale in-memory module transform after an earlier transient parse error in a sibling file (`MobileLayout.tsx`).
- **Prevention:** When live browser behavior contradicts the file on disk, verify what Vite actually serves (`(Invoke-WebRequest -UseBasicParsing 'http://localhost:5173/src/...').Content.Contains(...)`) and cleanly restart `pnpm --filter web dev`.

### [2026-12-20] Leaflet marker DOM teardown and `flyToBounds` bounce on day-tab switch (`apps/web`)
- **Symptom:** Switching day filter tabs (`Tất cả` ↔ `Ngày 2`) caused map markers to jitter/re-render and the map to bounce even when the visible spot set did not change.
- **Root Cause:** `MapView` created fresh `L.DivIcon` instances from filtered `clusters` / unstable `planner` references (causing `react-leaflet` to call `marker.setIcon()`), and the `dayFilter` effect unconditionally ran `fitAll()` / `flyToBounds()`.
- **Prevention:** Cache `L.DivIcon` at module level keyed by `${order}|${color}|${visited}|${selected}`, build `orderedByCluster` and `spotIcons` from `allClusters` (stable colors & icons), compare a sorted visible `spot.id` signature across `dayFilter` changes, and call `fitBounds(..., { animate: false })` only when the visible spot set actually changes in [MapView.tsx](../apps/web/src/components/MapView.tsx).

### [2026-12-20] OS locale hijacks native `<input type="time">` and `<input type="date">` (`apps/web`)
- **Symptom:** Native `<input type="time">` ignored the app's `VI`/`EN` switcher (and native `<select>` dropdowns stretched across the viewport), while `<input type="date">` showed `mm / dd / yyyy`, did not open a calendar on 1 click, and allowed past dates.
- **Root Cause:** Browsers format native date/time inputs strictly using the OS locale rather than `react-i18next`.
- **Prevention:** Use custom [ClusterScheduleDrawer.tsx](../apps/web/src/components/ClusterScheduleDrawer.tsx) editable combobox (strict 24h VI / 12h AM-PM EN, compact scrollable 5-row listbox, canonical `"HH:mm"` state) and custom [DepartureDatePicker.tsx](../apps/web/src/components/DepartureDatePicker.tsx) month calendar (1-click open, local-TZ past-date guard, `Hôm nay` badge).

### [2026-12-20] Tailwind v4 HMR missed new arbitrary `z-[1300]` in a newly created portalled component (`apps/web`)
- **Symptom:** The portalled `DepartureDatePicker` calendar opened behind `CreateTripModal` (`z-[1100]`) during live Vite HMR testing.
- **Root Cause:** In `vite dev` (`@tailwindcss/vite`), adding a brand-new arbitrary class (`z-[1300]`) inside a newly created file was not hot-registered into the active stylesheet, leaving `z-index: auto`.
- **Prevention:** Pair `z-[1300]` with inline `style={{ zIndex: 1300 }}` on portalled popovers that must stack above `<Modal z-[1100]>` in [DepartureDatePicker.tsx](../apps/web/src/components/DepartureDatePicker.tsx).

### [2026-12-19] Fixed viewport header avoids Chromium `sticky` + `backdrop-blur` scroll jitter (`apps/web`)
- **Symptom:** Top navbar on `/welcome` and `/privacy` visually jittered during smooth wheel scrolling on Windows Chromium (e.g., 125% DPI).
- **Root Cause:** `<header>` used `sticky top-0` + `backdrop-blur-md` inside an `overflow-x-clip` wrapper while `html, body, #root` stay locked to `height: 100%` for `/app`.
- **Prevention:** Keep `html, body, #root { height: 100% }` untouched; on scrollable pages (`LandingPage.tsx`, `PrivacyPage.tsx`), use `fixed inset-x-0 top-0 z-50 border-b border-slate-200/80 bg-white/95 backdrop-blur-sm transform-gpu`, add `pt-16` on the outer wrapper, and move `overflow-x-clip` onto `<main>`.

### [2026-12-19] Deep-link `/app?template=<id>` raced `useTripPlanner` initial load (`apps/web`)
- **Symptom:** Opening `/app?template=<id>` could trigger `seedTemplate()` before the initial trip list finished loading, causing duplicate selection races.
- **Root Cause:** `PlannerApp.tsx` checked the query param before `useTripPlanner` completed its initial trip load.
- **Prevention:** Expose `loaded: boolean` (guarded by `loadSeqRef`) in [useTripPlanner.ts](../apps/web/src/hooks/useTripPlanner.ts) and wait for `planner.loaded` before consuming `?template=` in [PlannerApp.tsx](../apps/web/src/PlannerApp.tsx).

### [2026-12-19] Fixed SVG cluster pill offsets overlapped sibling pins in `LandingCityPreview` (`apps/web`)
- **Symptom:** On the Da Lat preview map, the `"Hồ Tuyền Lâm"` cluster pill overlapped `"Trung tâm"` marker `1`.
- **Root Cause:** Floating cluster labels used a fixed top offset (`hull.cy - hull.r - 18`) without checking sibling hulls or markers.
- **Prevention:** Use collision-aware `labelCollides()` inside `ClusterLabel` ([LandingCityPreview.tsx](../apps/web/src/components/LandingCityPreview.tsx)) testing candidate placements (`above`, `below`, `right`, `inner-top`).

### [2026-12-19] OAuth boot refresh triggered premature `authenticated` and StrictMode double-rotation (`apps/web`)
- **Symptom:** On `/?oauth=google_success`, calling `client.refresh()` flipped `status = 'authenticated'` before `migrateGuestTrips()` finished, and React 19 StrictMode double-mount could rotate the one-shot refresh cookie twice.
- **Root Cause:** `client.refresh()` invokes `onAuthRefreshed` (`consumeAuthResponse` -> `setStatus('authenticated')`) immediately, racing `useTripPlanner`'s `listTrips()` against guest import.
- **Prevention:** In [AuthContext.tsx](../apps/web/src/contexts/AuthContext.tsx), call `client.request<AuthResponse>('/auth/refresh', { method: 'POST', anonymous: true })` inside a single shared `oauthSuccessPromiseRef` promise and await `migrateGuestTrips(client)` before calling `setStatus('authenticated')`.

### [2026-12-18] `SearchDropdown` inside scrollable `<Modal>` clips unless `inline` (`apps/web`)
- **Symptom:** Absolute-positioned search dropdowns (`top-full`) inside `CreateTripModal`, `EditTripModal`, `TripSpotsEditor`, and `SpotModal` clipped at the modal's `max-h-[65vh] overflow-y-auto` scroll boundary.
- **Root Cause:** `<Modal>` scrolls its body container, clipping `position: absolute` popovers that overflow below the input.
- **Prevention:** Pass `inline` to [SearchDropdown.tsx](../apps/web/src/components/SearchDropdown.tsx) whenever rendered inside a `<Modal>` (keep absolute floating for `Omnibox`), and use `Modal.minimized` when switching to `Pin-on-Map` so unsaved form drafts persist.

### [2026-12-18] Silent GPS template recommendation must not prompt on page load (`apps/web`)
- **Symptom:** Calling `navigator.geolocation.getCurrentPosition()` automatically on mount triggers intrusive permission prompts and gets blocked by Safari/Chrome.
- **Root Cause:** Browsers penalize unsolicited geolocation prompts outside explicit user gestures.
- **Prevention:** Query `navigator.permissions?.query({ name: 'geolocation' })` and only auto-fetch coordinates when `state === 'granted'`; otherwise wait for an explicit user click (`Gợi ý theo vị trí của tôi` or `Về vị trí của tôi`) in [App.tsx](../apps/web/src/App.tsx) / [SampleTripsModal.tsx](../apps/web/src/components/SampleTripsModal.tsx).

### [2026-12-17] Pointer drag-and-drop race, jitter, and iOS Safari scroll trap (`apps/web`)
- **Symptom:** Pointer reorder dropped commits on `pointerup`, jittered as siblings shifted, froze Desktop full-row drags after 5px, and conflicted with iOS vertical scroll if `touch-action: none` toggled dynamically.
- **Root Cause:** Calling `releasePointerCapture()` before `commit()` can synchronously fire `lostpointercapture` → `cancel()`; reading live rects during transforms oscillates; and iOS WebKit evaluates `touch-action: none` strictly at `pointerdown`.
- **Prevention:** Always call `commit()` before `releasePointerCapture()`, snapshot resting rects + `scroller.scrollTop` on `pointerdown`, handle active `pointermove` before pending-threshold checks, and apply `touch-none` on a dedicated grab zone inside Mobile Reorder Mode in [usePointerReorder.ts](../apps/web/src/hooks/usePointerReorder.ts).

### [2026-12-17] Dimmed `ClusterCard` faded fixed `⋮` menus and trapped stacking context (`apps/web`)
- **Symptom:** Opening the `⋮` spot menu inside a dimmed unfocused cluster rendered the dropdown washed-out at 45% opacity while focus stayed stuck on another cluster.
- **Root Cause:** CSS `opacity < 1` on the parent `<section>` dims all descendants (including `position: fixed` popovers) and creates a stacking context.
- **Prevention:** Portal `SpotOptionsMenu` to `document.body` via `createPortal` and call `ensureFocused()` on active interactions inside dimmed cards in [ClusterCard.tsx](../apps/web/src/components/ClusterCard.tsx).

### [2026-12-17] Mobile cluster pill taps did not pan the map and `flyTo(centroid)` hid pins behind the sheet (`apps/web`)
- **Symptom:** Tapping a cluster pill in Mobile `ClusterSheet` switched the sheet without moving the map, and plain `flyTo(centroid)` centered pins under the expanded bottom sheet.
- **Root Cause:** `ClusterSheet` only updated passive `selectedClusterKey` instead of `handlers.onFocusCluster`, and `MapViewport` lacked a cluster focus `seq` counter and bottom-sheet inset padding.
- **Prevention:** Wire `ClusterSheet` pill clicks to `handlers.onFocusCluster` (keeping passive `onSelectCluster` for fallback sync), bump a `seq` on every cluster focus, read cluster points via `useRef`, and call `flyToBounds` with clamped padding from [mapFocus.ts](../apps/web/src/lib/mapFocus.ts).

### [2026-12-17] Per-cluster debounce & rollback must isolate state by `clusterKey` (`apps/web`)
- **Symptom:** Reordering Cluster B while Cluster A's 300ms debounce was pending could cancel Cluster A's settle/rollback or overwrite the pre-burst baseline for offline rollback.
- **Root Cause:** Using a single scalar `orderSeqRef` across clusters and overwriting `orderBaselineRef` on every click lost the original pre-burst order.
- **Prevention:** Key `orderTimersRef`, `orderSeqRef`, and `orderBaselineRef` by `clusterKey` in `Map`s inside [useTripPlanner.ts](../apps/web/src/hooks/useTripPlanner.ts), recording the baseline once per burst and clearing it on settle or trip switch.

### [2026-12-17] Reading `event.currentTarget.value` inside React 19 functional `setState` updaters crashes (`apps/web`)
- **Symptom:** Typing or pressing Backspace in `SpotModal` inputs (`name`, `lat`, `lng`, `notes`) threw `Uncaught TypeError: Cannot read properties of null (reading 'value')`, crashing the page to a blank white screen.
- **Root Cause:** React 19 executes `setForm((current) => ...)` updaters after DOM event dispatch completes (when the browser has already set `event.currentTarget = null`), and the app lacked a top-level `ErrorBoundary`.
- **Prevention:** Always read `const value = event.currentTarget.value` synchronously before calling any functional `setState` updater, and keep [ErrorBoundary.tsx](../apps/web/src/components/ErrorBoundary.tsx) wrapping `<AuthProvider><App /></AuthProvider>` in [main.tsx](../apps/web/src/main.tsx).

### [2026-12-17] `SpotModal` search pick left spinner stuck and kept stale spot name on edit (`apps/web`)
- **Symptom:** Picking a search result while editing a spot left the previous spot name unchanged and left the search spinner spinning on an empty input.
- **Root Cause:** `applyResult` preserved non-empty `current.name` in `edit` mode, and clearing `query` caused the search effect to return early without resetting `searching`/`resolving` or aborting in-flight `searchGeo` calls.
- **Prevention:** Adopt `result.name` for named search results (only preserving `current.name` for raw pasted coordinates), forward `AbortSignal` to `client.searchGeo`, and reset loading state with a `cancelled` guard on early return and effect cleanup in [SpotModal.tsx](../apps/web/src/components/SpotModal.tsx).

### [2026-12-13] Mobile `<header z-[1000]>` traps dropdowns beneath `MapView` `z-[1000]` floating controls (`apps/web`)
- **Symptom:** Mobile Trip Switcher and User Menu dropdowns (`z-[1050]`) rendered behind `MapView`'s top-right route/explore buttons (`z-[1000]`).
- **Root Cause:** `<header>` created its own stacking context at `z-[1000]` earlier in DOM order than `<main>`/`MapView`'s `z-[1000]` overlay, trapping child `z-[1050]` popovers inside `1000`.
- **Prevention:** Keep a strict 5-tier z-index scale: Map (`z-0`) < Map controls (`z-[1000]`) < Headers & Dropdowns (`z-[1050]`) < Modals (`z-[1100]`) < Toasts (`z-[1200]`).

### [2026-12-13] Switching clustering modes flashed stale road routes and dashed straight lines in Road Route mode (`apps/web`)
- **Symptom:** Toggling between DBSCAN and Corridor modes briefly showed old cluster polylines and dashed straight-line fallbacks while `"Đang tính tuyến..."` was loading.
- **Root Cause:** `routesLoading` updated one render after `clusters` changed, and `MapView` fell back to Haversine straight lines for new cluster keys whose OSRM fetch had not returned yet.
- **Prevention:** Track `routesKey` alongside `routes` in [useTripPlanner.ts](../apps/web/src/hooks/useTripPlanner.ts) for synchronous staleness detection and return `[]` from `MapView`'s `polylines` memo while `routeMode === 'osrm' && routesLoading`.

### [2026-12-12] `react-leaflet@5` + Tailwind CSS v4 stacking and popup overlap (`apps/web`)
- **Symptom:** Map markers/popups layered inconsistently and top-right popups slid under the floating OSRM toggle.
- **Root Cause:** Overriding `.leaflet-pane { z-index: auto; }` broke Leaflet's internal pane ordering, and default popups lacked top padding for floating controls.
- **Prevention:** Use `.leaflet-container { isolation: isolate; z-index: 0; }`, opaque `#ffffff` popup wrapper, `L.divIcon` markers (no default PNG assets), and `autoPanPaddingTopLeft={[16, 110]}` on `<Popup>`.

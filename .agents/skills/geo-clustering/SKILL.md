---
name: geo-clustering
description: Use when implementing or modifying geospatial math, DBSCAN or corridor clustering, Nearest Neighbor route ordering, ETA estimation, Google Maps URL building, map-link parsing, opening-hours evaluation, or curated sample trips in packages/shared/**.
---

# Geospatial Clustering & Routing Skill (`packages/shared`)

## 1. Trigger & Scope
- **Target Scope:** `packages/shared/src/**` and its Vitest unit tests in `packages/shared/src/__tests__/**`.
- **Principle:** Pure, deterministic TypeScript functions with **zero** Node-only or browser-only dependencies so both `apps/api` and `apps/web` execute the exact same algorithms.

## 2. Module Responsibilities & Contracts
- **`geo.ts`:**
  - `haversineKm(a, b)`: Great-circle distance using Earth radius `R = 6371` km.
  - `bearingDeg(from, to)`: Forward azimuth normalized to `[0, 360)`.
  - `angularDiffDeg(a, b)`: Shortest circular difference in `[0, 180]`.
  - `destinationPoint(origin, bearingDeg, distanceKm)` & `circularMeanBearingDeg(bearings)`: Used for corridor sector wedge geometry.
- **`clustering.ts`:**
  - **DBSCAN (`clusterDbscan(spots, epsKm, minPts = 2)`):**
    - `epsKm` clamped/expected in `[0.5, 10]`, default `2.5`.
    - Using Haversine distance, assign core/border points to `cluster-1`, `cluster-2`, ...
    - Group unclustered singletons into a single `"outliers"` cluster labeled `"Điểm lẻ"` (never drop spots).
  - **Corridor mode (`clusterByCorridor(spots, base, sectorDeg, coreRadiusKm)`):**
    - Default `sectorDeg = 30`, `coreRadiusKm = Math.min(epsKm, 1.5)`.
    - Spots within `coreRadiusKm` of `base` go into `"core"` (`"Gần điểm xuất phát"`).
    - Outer spots are grouped by circular bearing from `base` using `angularDiffDeg` against cluster seed/mean angle within `sectorDeg`; each bucket is named `Tuyến <compass>` via `compassDirectionLabel` (suffixed `1`/`2` on label collisions).
  - **Manual override & naming:**
    - Respect `spot.manualClusterId` after auto-clustering (overrides the computed key).
    - Resolve display names from `ClusterMeta` (`clusterKey -> customName`) with deterministic Vietnamese fallback labels.
- **`messages.ts`:**
  - Central `MessageCode` enum + `MessageRef` (`{ code, params? }`), `messageRef()`, and `isMessageCode()`.
  - Never hardcode user-facing prose in `packages/shared` (e.g. `routing.ts` warnings emit `MessageRef[]` using `MessageCode.ROUTE_*`). Every new `MessageCode` must be added to both `apps/web/src/i18n/locales/vi.json` and `en.json` under `messages`.
- **`routing.ts`:**
  - `orderRouteNearestNeighbor(spots, base)`: Start at `base` (if set) or the first spot, repeatedly pick the closest unvisited spot by Haversine distance.
  - `hasActiveCustomOrder(clusterSpotIds, customOrder?)`: Returns `true` only when the cluster has `>= 2` spots and `customOrder` matches `>= 2` unique spot IDs in that cluster.
  - `orderClusterSpots(spots, base?, customOrder?)`: Preserves matched IDs in `customOrder`, appends remaining unlisted spots via Nearest Neighbor from the last matched spot (or `base`), and computes exact `legKm` / `totalKm`. `buildHaversineRoute` accepts optional `customOrder`.
  - **Haversine ETA fallback:** `roadKm = haversineKm * 1.3`, `durationMin = Math.round((roadKm / 30) * 60)` (30 km/h average urban/mountain speed).
  - `buildGoogleMapsUrl(spots, base)`: Output `https://www.google.com/maps/dir/{lat1},{lng1}/{lat2},{lng2}/...` (emit `MessageRef` warning with `MessageCode.ROUTE_WAYPOINTS_LIMIT` when total waypoints exceed 10).
- **`mapLinkParser.ts`:**
  - Parse `(lat, lng)` in priority order: `!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)` (exact pin), `@(-?\d+\.\d+),(-?\d+\.\d+)` (viewport), `[?&](?:q|ll|destination)=(-?\d+\.\d+),(-?\d+\.\d+)`, and raw `lat, lng`.
  - Extract optional decoded place `name` from `/maps/place/<name>/...` or `?q=` URLs when present.
  - Validate ranges (`-90 <= lat <= 90`, `-180 <= lng <= 180`).
  - Detect shortened hosts (`maps.app.goo.gl`, `goo.gl/maps`) and return a structured `{ kind: 'shortlink', url }` result so the caller can invoke `POST /geo/resolve-link`.
- **`openingHours.ts`:**
  - `normalizeOpeningHours(raw)` trims and normalizes whitespace/dashes; `evaluateOpeningHours(raw, now)` returns `{ status, displayText, closesAt? }` with `status`: `'always_open' | 'open' | 'closing_soon' | 'closed' | 'unknown'` (`CLOSING_SOON_MINUTES = 45`).
  - Supports `24/7`, overnight spans (`18:00 – 02:00`), split shifts (`07:00 – 11:30, 14:00 – 21:00`), and OSM weekday prefixes (`Mo-Fr`, `Tu-Th,Sa-Su`) where omitted weekdays resolve to `'closed'` (not `'unknown'`).
- **`sampleTrips.ts`:**
  - `SAMPLE_TRIP_TEMPLATES` exports 8 curated Vietnam templates (`saigon`, `dalat`, `hanoi`, `danang-hoian`, `vungtau`, `nhatrang`, `phuquoc`, `hue`) across 3 regions (`south | central | north`) with verified coordinates, 100% `openingHours`, and DBSCAN cluster consistency (`0` outliers under each template's `epsKm`).
  - `getSampleTripTemplate(id)` looks up a template; `recommendSampleTrip(point)` returns the nearest template (`isLocal: distanceKm <= LOCAL_RECOMMENDATION_KM` = `80`).

## 3. Edge Cases & Testing Requirements
- Empty spot list, single spot, duplicate coordinates (`distance = 0`), missing `base`, bearing wrap-around across `359° <-> 1°`, manual override pointing to a new custom cluster key, overnight & omitted-weekday opening hours, and DBSCAN 0-outlier invariant for all `SAMPLE_TRIP_TEMPLATES`.
- Run `pnpm --filter @travel-planner/shared test` and `pnpm --filter @travel-planner/shared typecheck` after any change.

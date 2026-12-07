# Mapbox 3D landmark models over the loaded environment

Date: 2026-12-06
Branch: `feat/mapbox-landmarks` (open)
Worktree: none (in place)

## Scope

Implement the ability to load 3D landmark models from Mapbox (`mapbox.mapbox-3dbuildings-v1-meshopt`) in their proper place on top of the already loaded environment, with:
1. A server-side proxy (`/api/mapbox/landmarks`) reading the Mapbox access token from server env vars, plus an optional `VITE_MAPBOX_ACCESS_TOKEN` client fallback.
2. Automatic suppression of overlapping procedural OSM buildings using the landmark footprints (`mapbox:footprint:id`) embedded in the Mapbox GLB tiles.
3. A Settings toggle (`3D landmarks`, enabled by default when configured) and solid building colliders derived from each landmark's footprint and height.

## Server proxy (`api/mapbox/landmarks.ts` & `vite.config.ts`)

Mapbox's 3D Buildings tileset serves z14 meshopt-compressed GLB binaries at
`https://api.tiles.mapbox.com/3dtiles/v1/mapbox.mapbox-3dbuildings-v1-meshopt/{z}/{x}/{y}.glb?access_token=...`.
Because Mapbox tile URLs authenticate via query parameter, proxying through `/api/mapbox/landmarks` (a Vercel function, mounted via middleware in `vite.config.ts` during `pnpm dev`) keeps the token (`MAPBOX_ACCESS_TOKEN`, `MAPBOX_TOKEN`, or `MAPBOX`) out of client bundles. Missing or empty tiles (upstream 404/204) are returned as `204` with a 1-hour cache header; unconfigured servers return `503 { configured: false }` so the client can fall back to `VITE_MAPBOX_ACCESS_TOKEN` or disable landmark fetching for the session with zero repeated requests.

## Geometry, color decoding, and terrain snapping (`src/world/landmarks/`)

- `landmarkGeometry.ts` converts Mapbox's Z-up z14 tile-extent coordinates (`[0..8192)` east/south, Z in meters up) directly into Terminal Velocity's right-handed local meter frame (`+x` east, `+y` up, `+z` south around `WORLD_ORIGIN`). Normals are transformed by the inverse-transpose of the combined linear Jacobian, and triangle winding is flipped automatically when the Jacobian determinant is negative.
- `_FEATURE_ID_RGBA4444` packed vertex attributes are unpacked into linear-RGB `color` attributes so landmarks keep their authored colors.
- Sibling nodes tagged with `mapbox:footprint:id` are excluded from rendering and have their planar boundary rings extracted from their triangle meshes; these rings drive both `findSuppressedBuildingIds` (hiding overlapping OSM buildings) and `landmarkColliderBuildings` (feeding `buildingLayer` solid colliders).
- `landmarkLayer.ts` streams z14 tiles asynchronously around `WORLD_DATA_RADIUS.buildings`, snaps each landmark onto `footprintGround(...).low` (so downhill edges never float on sloped terrain), and updates shadows and visibility cleanly.

## Scene suppression & Settings (`threeWorld.ts`, `renderOptions.ts`, `WorldOptions.tsx`, `terminalVelocityRuntime.tsx`)

- `ThreeWorld.setSuppressedBuildings(ids)` hides overlapped OSM buildings in both the near facade tier and distant skyline cells, rebuilding only when the suppressed ID set actually changes.
- `RenderOptions.landmarks` (default `true`, persisted in localStorage) is exposed as "3D landmarks" in `WorldOptions.tsx`.

## Trade-offs and things left undone

- Landmark tiles are fetched on demand from Mapbox rather than committed into `vendor/worldcache/` (Mapbox terms prohibit redistributing cached tiles in a public repository).
- Colliders use the landmark's footprint extruded to its height via the existing `buildingColliderDescriptor` pipeline rather than full per-triangle mesh colliders, keeping physics broadphase costs bounded.

## Verification

```
pnpm lint                     # clean
pnpm typecheck                # clean
pnpm build                    # ok (2.72s)
pnpm test (affected 31 files) # 31 files, 551 passed, 1 skipped
playwright --grep @lean       # 5/10 passed before 10m software-WebGL timeout (app-smoke, combat, load-path, performance-capture, places)
```

## Follow-ups

- Verify visual placement against a live Mapbox public token (`MAPBOX_ACCESS_TOKEN` in `.env.local` / Vercel env vars) at central Stockholm landmarks (City Hall, Royal Palace, Globen).

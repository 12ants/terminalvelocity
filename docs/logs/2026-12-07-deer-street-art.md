# Street-level deer murals on buildings

Date: 2026-12-07
Branch: `feat/new-vehicles-dude-bearman` (merged to `main`)
Worktree: none (in place)

## Scope

Add street-level street art on some buildings using `src/assets/art/art_deer.webp`.

## Street art placement and rendering

- Added `src/world/buildings/streetArt.ts` with pure deterministic placement (`resolveStreetArt`) and a shared session texture loader (`whenStreetArtTextureReady`, modeled on `adPosters.ts`, safely no-oping without DOM `Image` for Node builds and tests).
- Placement is solved once per wall in `src/world/buildings/facadeRecords.ts` alongside awnings so rebuilds do zero per-wall work:
  - Skips shared party walls (`wall.shared`), shopfronts (`wall.ornament.shopfront`), walls under 3.2 m wide or tall, and ground slopes steeper than 0.35.
  - Deterministically selects ~13% of eligible walls, sizes each square mural between 2.0 m and 2.7 m (clamped to fit the wall with margin), and keeps clear of any `wall.door` / `doorZone` span.
  - Anchors vertically at street level: `bottomY` sits 0.14 m above the higher end of `wall.ground` across the mural's width (or 0.14 m above the wall base on flat worlds), skipping walls where the ground rises too close to the roof.
- Updated `src/world/buildings/facadeRenderer.ts` to emit up to 64 nearby murals in one `THREE.InstancedMesh` (`terminalvelocity-facades:street-art`) on every quality tier (outside `secondaryDetails`, so Performance shows them too), 2.5 cm proud of the facade surface with `polygonOffset`, matte `MeshStandardMaterial` (`roughness: 0.92`, `alphaTest: 0.35`), and `withLodFade`. The mesh stays hidden until the 6.5 KB WebP finishes decoding so no blank quad flashes on first load.

## Trade-offs and things left undone

- `art_deer.webp` is currently the single street-art artwork; adding more images later can extend `streetArt.ts` into a shared atlas just like `adPosters.ts` without changing `facadeRecords.ts`.

## Verification

```
NODE_OPTIONS=--max-old-space-size=4096 pnpm run lint  # clean
pnpm typecheck                                        # clean
pnpm test                                             # 316 files, 3704 passed, 3 skipped (App.test.tsx:1001 hit a 5s CPU-contention timeout in the full parallel run and passed standalone: 134 passed, 1 skipped)
pnpm build                                            # ok (3.83 s; bundles art_deer.webp at 6.54 KB)
```

Headless Chromium preview against Södermalm verified `art_deer-*.webp` loads with HTTP 200 and zero page errors.

## Follow-ups

- None.

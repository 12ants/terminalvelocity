# Add playground equipment and color variation

Date: 2026-12-09
Branch: `feat/tree-variation` (open)
Worktree: none (in place)

## Scope

Add more variation to playgrounds while keeping rendering instanced and performant.

## Playground POI & area equipment (`src/world/props/osmProps.ts`, `src/world/props/registerWorldProps.ts`, `src/world/threeWorld.ts`)

- Upgraded mapped `playground` POI objects from a 2-box block to a timber climbing tower (4 posts + deck + roof) with a slide accent, and added per-instance `instanceColor` variation across a 6-color Nordic playground palette.
- Added `placePlaygroundEquipment` and `createPlaygroundEquipmentInstances` to populate mapped `playground` polygons (`WorldArea` with `kind === 'playground'`) with 4 instanced equipment archetypes (`tower`, `swings`, `seesaw`, `sandbox`), each with deterministic yaw, placement clearance checks, and per-instance accent colors.
- Added `playgroundEquipmentProps` in `src/world/props/registerWorldProps.ts` and wired it into `src/world/threeWorld.ts` alongside `parkedCarProps` so playground equipment has solid colliders.

## Verification

- `pnpm exec eslint` on modified files: clean.
- `pnpm typecheck`: clean.
- `pnpm test tests/world/props/osmProps.test.ts tests/world/props/registerWorldProps.test.ts`: 2 files, 25 tests passed.

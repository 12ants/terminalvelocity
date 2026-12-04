# Buildings on screen before a streamed snapshot commits, and a shorter full-facade reach

Date: 2026-12-02
Branch: `fix/instant-buildings-lower-facade-lod` (open)
Worktree: none (in place)

## Scope

1. "When entering an area you see the colliders but no buildings for a moment." Fix the
   gap: a streamed snapshot's walls must be on screen from the moment they block the
   player.
2. "Reduce the overall LOD of the facades" - less of the city drawn in full, more of it
   drawn as the matched skyline.

## 1. The first moment of a streamed area (`threeWorld.ts`)

The runtime hands a new snapshot to the physics layer the moment its data arrives
(`nackaRuntime.tsx`'s `buildingLayerRef.current?.setWorld(...)`, before
`world.replace(...)`), because colliders must exist under a player who is already moving
into the area. The renderer, though, builds the new snapshot's world over seconds
(surfaces first, then the buildings layer), and only swaps it in at commit. The skyline
that is on screen belongs to the *previous* snapshot, so the cells the new one brings in
had nothing drawn in them at all until the build committed: for the length of a rebuild
the player met invisible walls.

`rebuildAllJob` now starts with `coverSkylineFor`: the incoming near tier's missing cells
are built as skyline before the surfaces, one sliced cell at a time. The pass is skipped
on the first load (`revision === 0`): there is nothing on screen to cover and the loading
curtain is up. Cells the committed layer already draws are skipped too - they are visible
and the layer hides their skyline.

The cover is built from the light facade records (`buildFacadeRecord`), not the full ones
a near building gets, and each `SkylineEntry` records that it is `provisional`. Building
the full records for a whole near tier before the surfaces would have put back the seconds
this pass exists to hide. `ensureSkylineFor` redoes a provisional cell with the full
records once `buildBuildingsInto` has solved them: on the fade edge at commit, because
those cells are drawn while they dissolve, and when a cell leaves the near tier later.
`skylineStale` deliberately does not count "provisional" as stale: the ordinary skyline
pump would otherwise rebuild every covered cell for no visible gain. `buildSkylineCell`
sets `provisional` by asking whether every building in the cell has a full record, so a
cell whose records were already solved by an earlier build is not marked provisional at
all.

## 2. Full facades reach less far (`renderOptions.ts`)

`FACADE_DISTANCE_SHARE` went from `{ near: 0.3, medium: 0.5, far: 0.75 }` to
`{ near: 0.25, medium: 0.4, far: 0.6 }`.

What moved on the defaults (Performance, PS2 look, 400 m building distance, Full facades
Medium, so the medium share applies):

- the near tier was 175 m, now 140 m;
- Balanced without the PS2 look: 250 m, now 200 m;
- High without the PS2 look: 325 m, now 260 m.

Full facades past these distances are the costlier tier (a facade batch and a roof mesh a
building, shadow casters), so pulling the share in trades them for the merged per-cell
skyline, which since 2026-11-29 draws each building's own window grid and shop band.

## Trade-offs and things left undone

- A provisional cell draws the light facade record until it is redone, so on the first
  frame of a covered area a building's shopfronts may sit on a different wall than they
  will once the layer commits. It is a few seconds of the cheaper look, against a blank
  street.
- The cover pass is bounded by the near tier's building cap (`MAX_VISIBLE_BUILDINGS`): a
  cell the cap leaves out of the near tier is not covered either, and keeps the old
  behaviour until commit. In practice the cap bites only in the densest blocks.
- The full-facade change is a look/perf call without a fresh hardware capture: all the
  figures remain SwiftShader.

## Verification

```
NODE_OPTIONS=--max-old-space-size=4096 pnpm test
                      # 279 files: 3332 passed, 3 skipped, 5 failed. None is this branch:
                      # tooling/leanTestSuite.test.ts (2) fails at HEAD too (package.json
                      # uses `npm run` where that test expects `pnpm run`);
                      # worldPipelineScale.test.ts (2 s budget missed at ~2.5-3.0 s),
                      # mergeGeometriesJob.test.ts (5 s test timeout) and App.test.tsx
                      # reproduce on a pristine worktree at HEAD - see next line.
git worktree add /tmp/... HEAD; npx vitest run <the failing files>
                      # same failures without these changes; lampLightMap.test.ts, a
                      # timing test that failed in one full run, passes alone here and
                      # at HEAD (machine-load flake on this 4-core box).
pnpm lint             # clean
pnpm typecheck        # clean
npx playwright test --grep @lean   # see below
```

## Follow-ups

- Look at the covered area on a real GPU while driving into Stockholm: the light-record
  shopfronts are the only visible tell.
- Re-measure draw calls and frame time with the shorter near tier (`pnpm perf:baseline`).

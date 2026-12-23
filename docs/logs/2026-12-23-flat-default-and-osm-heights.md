# The flat world is the default, and Hills can raise only OpenStreetMap's own heights

Date: 2026-12-23
Branch: `claude/project-thread-dhfz15` (open)
Worktree: none (in place)

## Scope

1. Make the flat world the default.
2. Add an option that renders only the heights of OSM's `ele` node tags.

## Flat by default

`DEFAULT_TERRAIN_SETTINGS.elevation` is 0. A browser stores every option whenever one
changes, so a stored Real from before revision 8 is read as Flat, once; Gentle and Steep were
picked and stay. A player who had picked Real on purpose cannot be told from one who had not,
and has to pick it again.

The deploy's surface bake refused a world without elevation, so it would have quietly stopped
planning the start's roads. It now bakes the world the defaults ask for, flat or not.
`road-survey` asks for Real itself: most of what it counts is how roads meet a slope.

## OSM peaks

A fifth choice in Hills (`terrain.heights: 'osm'`). The tiles carry `ele` on one layer only,
`mountain_peak`: 32 tagged peaks over the committed Stockholm tiles. They are decoded into
`WorldData.heights` and `terrain/taggedHeights.ts` raises an elevation grid from them, so
roads, landuse, buildings and physics stand on it as they do on the surveyed one. No terrain
tile is fetched.

A tag says nothing of the ground round it, so the hill is made up: a smooth rise with a foot
ten times its height (15% at the steepest), narrowed towards water, which stays at 0.

- **Tops are put back after grading.** Grading the streets cut Skinnarviksberget from 53 m to
  31 on the 64 m grid. The grid is 32 m at most here, and the nodes round each tag are set to
  the tag again after the grading.
- **Ponds do not hold the ground at 0**, or one on a hill would be a shaft down to the sea.

## Ground through the water

With the flat world the default, pale wedges showed on Riddarfjärden: the ground plane lies
2 cm under the lakes, which the depth buffer loses over kilometre-long triangles. The plane
now drops 30 cm under open water, away from every shore (`terrain/waterLattice.ts`). It is
drawn only; the physics ground is unchanged.

## Trade-offs and things left undone

- Only peaks are tagged in the tiles; other `ele` nodes are not in them.
- Heights are over the sea and the flat world is at 0, so far inland a peak is a lone mountain.
- The tagged ground is graded on the main thread, in slices (about 0.2 s of work at Slussen).
- The flat world's `perf:build` fingerprint changes, by the sunk ground.

## Verification

```
eslint .                        # 0 errors, 291 warnings
tsc --noEmit                    # clean
vitest run                      # 357 files, 4191 passed, 3 skipped
playwright "@lean|Hills 0"      # 12 passed, in two halves
```

Also `prefetch-world.mjs --offline --emit world`: 818 surface tiles planned on the flat
world. In a browser at Skinnarviksberget: ground 53 m on OSM peaks and 0 on Flat, water at 0
in both, no elevation request and no page error.

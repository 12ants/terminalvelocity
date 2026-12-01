# Improvements round: build slices, light count, bridges, construction ways, awnings

Date: 2026-11-01
Branch: `ccr-746c7895-1baun6` (open)
Worktree: a temporary one while the previous round's e2e ran (see "Mishap"), removed

## Scope

"Make improvements wherever possible." Taken as the open items in `docs/TODO.md` that
could be measured and verified here, by impact:

1. The scene's light count changed at dusk, at dawn and on the car's first spawn,
   recompiling every lit program each time.
2. The road build's longest single slices: the bucket merge (~135ms) and the junction
   ramp relaxation.
3. `bridgeLayer.update` walked every bridge collider each 15m of travel.
4. Ways under construction were drawn as asphalt streets and routable by the bus.
5. Door canopies and awnings over a narrow street; awnings solved on every rebuild.

## 1. A fixed light count

Every lit program is compiled for the number of lights the renderer can reach, so a
change in that number recompiles the world. Two things still changed it:

- **The bonfire** hid its light by day (`visible = intensity > 0.01`), so the count
  changed at dusk and again at dawn. It now stays at intensity 0. One point light held
  at 0 costs each lit fragment a few instructions; the recompile was every program at
  once.
- **The car** joined the scene on its first spawn, bringing two headlights. It is now in
  the scene from the start with its body hidden (`setCarShown`, the same shape as
  `setBusShown`). Its headlights stay outside the hidden group and are held dark until it
  is shown, and it is no longer an inspection target before it spawns: a ray takes
  hidden meshes as readily as visible ones.

## 2. The road build's long slices

Measured with a probe (not committed) that loads a real Sergels Torg snapshot (23 400
roads) through the MapLibre provider and pumps `createThreeWorld`'s build one slice at a
time. It tagged every `yield;` with its line, so each long slice could be attributed.
The quiet-CPU numbers:

| Worst slices | Before | After |
|--------------|--------|-------|
| warm build | 149, 61, 35ms | 28, 23, 22ms |
| cold build | 135, 71, 68ms | 68, 53, 49ms |

The total build time did not change (2.6 to 3.2s). The cold-only 68ms after the change
is the water loop's first run.

Measurements taken while the previous round's e2e ran beside them swung by 2-3x and
were thrown away.

**The bucket merge** (134-149ms) was three things in one slice per bucket, every bucket
in one slice. For the footpath bucket (1 812 ribbons, 69 000 triangles):

- `mergeGeometries`, 30 to 48ms. Most of it is the index, which three builds as a plain
  array one `getX` and `push` at a time before converting it.
- `orderRoadDrawing`, 11 to 25ms.
- the per-face inspection records, 8 to 12ms.

`render/mergeGeometriesJob.ts` merges into buffers sized up front, writes the index
straight into a typed array, and yields every 7 000 vertices (20 000 measured up to 7ms
warm). It gives the same result as `mergeGeometries(..., false)` for what the world
merges, checked attribute by attribute and index type by index type, including where
three switches to a 32-bit index (65 535, kept free for primitive restart). Anything else
(interleaved attributes, morph targets, mismatched sets) is handed to `mergeGeometries`
whole. Each bucket is now its own slice after ordering, the records yield every 20 000
faces, and the railings use the same job.

**The ramp relaxation** (35 to 74ms) is a worklist run to quiescence, with a node index
over every road built first (13 to 33ms of that). Both now yield: every 2 000 roads
filed, every 2 000 vertices relaxed. Everything they mutate belongs to the profile job,
so stopping between two roads changes nothing about where the relaxation ends.

`indexRoads` measured 11 to 12ms here, not the ~70ms the TODO carried from nacka, and
was left bracketed.

## 3. Bridge colliders

Each refresh walked about 70 000 frames through a `hypot`, a `halfExtents.length()` and a
string-keyed map lookup. Measured over 70 000 synthetic frames, that was 3 to 30ms.

Three options were measured:

| Option | Per refresh | Per commit |
|--------|-------------|------------|
| as it was | 3 to 30ms | nothing |
| spatial grid | 0.1 to 0.3ms | 12 to 35ms to build |
| flat arrays | about 0.2ms | about 1.5ms |

The world commits every few seconds, so the grid's build would cost more than it saved.
With flat arrays:

- centres and reaches are read into `Float64Array`s once per collider set;
- a refresh rejects a frame on one axis before any other arithmetic;
- the drop pass walks only the active bodies;
- only frames near enough to want a body are looked up by id.

The layer had no tests. They now cover:

- the add and drop ranges, and the hysteresis between them;
- the 15m refresh;
- a new collider set;
- a 120-step drive compared against a plain distance test.

## 4. Ways under construction

OpenMapTiles names a way under construction `<class>_construction`. Read as a kind of its
own it matched no set, so every one was a 'minor' street: a footpath being laid across a
park was six metres of asphalt, and the bus could route down it.

- `getRoadFamily` and `getRoadStyleKey` now read the base class (`baseRoadKind`).
- The provider sizes the way as that class.
- `isBusDrivableKind` refuses anything under construction.
- A `track` is now 3.5m, not the 6m fallback, which made it a gravel avenue through
  every wood.

`busway` is unchanged. `UNDRAWN_KINDS` names `bus`, which is not an OpenMapTiles class;
`busway` is. Dropping busways from the world would also take them out of the bus's
graph, and nobody has checked whether a route depends on one.

## 5. Awnings and canopies

- **Solved once.** The renderer used to solve every shop's awnings on each buildings
  rebuild, up to four a second, solving each shopfront's bays again to find them.
  `buildings/awnings.ts` now solves them with the facade record, which is cached per
  snapshot, and the renderer only gathers them.
- **Off the street.** In the record they can ask the carriageway index, as the stoops
  do:
  - An awning that would reach over a carriageway is cut from 1.1m to 0.6m, and left off
    where even that would.
  - A door canopy is tried at its doorstep's depth (a metre at least), then at 0.6m, then
    left off.

## Mishap: a symlinked `node_modules` committed and pushed nowhere

While the previous round's e2e was running against the live dev server, this work was
done in a temporary git worktree outside the project, with `node_modules` symlinked from
the main checkout. The first worktree commit used `git add -A`, and `.gitignore`'s
`node_modules/` matches only a directory, not a symlink, so the commit tracked the
symlink. Fast-forwarding the main checkout then replaced the real, ignored
`node_modules` with it, pointing at itself.

It was caught before anything was pushed. The five commits were rebuilt without the
symlink, the worktree was removed, and the dependencies were reinstalled. `.gitignore`
now says `node_modules`, which matches a symlink as well as a directory.

## Verification

```
pnpm lint       # clean
pnpm typecheck  # clean
pnpm test       # 185 files, 2308 tests (20 new this round), all passing
pnpm test:e2e   # 30 passed (23.2m)
```

## Follow-ups

In `docs/TODO.md`. What is still open:

- `busway` drawn and routable;
- the water loop's cold first slice;
- `orderRoadDrawing` for the largest bucket, still 11 to 25ms in one slice.

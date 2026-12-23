# Tunnels and walking paths off by default

Date: 2026-12-23
Branch: `claude/project-thread-xwhsd5` (open)
Worktree: none (in place)

## Scope

"Go after the cpu next", "make tunnels disabled by default" and "don't render walkpaths by
default", after [the last pass](2026-12-23-lights-out-are-not-sent.md).

## What changed

- **Tunnels** is a new world setting (`worldGeneration.ts`), off by default. The road and rail
  tunnels are taken out of the snapshot before anything is built from it, so there is no tube,
  no cutting down to it and no traffic into it. A road or a line ends where it went under, and
  trains run to there. An archway through a building, tagged a tunnel as well, stays: nothing was
  drawn of it before either, and the traffic goes through.
- **Roads** defaults to Streets, not All: no footpaths, tracks or steps. Pedestrian streets,
  squares, pavements and piers stay. The gravel paths grown out to doors (`doorPaving.ts`) go
  with them. Options stored before revision 10 with All are read as Streets, since All was
  what everyone had.
- A parked car asked about the water under its four corners at every tick. It asks again once
  it, the ground or the water has changed.
- Trains have a depth material of their own. three's shared one was switched between instanced
  and not three times a frame, and looked its program up again each time.

Both settings are under World settings.

## Trade-offs and things left undone

- With tunnels out, routes that need one are gone: a car or the bus has to find a way round.
- The skyline's 36 draws are about a tenth of what is left. `BatchedMesh` needs every cell's
  twelve attributes a second time, or the cells moved in and out of it at the near tier's edge,
  so it was left for its own change.

## Verification

Central Stockholm (18.0649, 59.3326), measured as in the last pass, the two builds taking
turns. Median script time a frame:

| | Before | After |
| --- | --- | --- |
| Night, standing | 5.8 ms | 4.6 ms |
| Night, walking | 6.4 ms | 5.3 ms |
| Night, driving | 6.4 ms | 5.2 ms |
| Day, standing | 3.9 ms | 3.2 ms |
| Day, walking | 4.5 ms | 3.6 ms |

Draws a frame at night: 284 to 205. Not measured on a phone. Pictures at eight tunnel mouths in
the centre and in Nacka show the ground and the streets closed over them.

```
eslint .                       # 0 errors, 318 warnings
tsc --noEmit -p .              # clean
vitest run                     # 367 files, 4286 passed, 3 skipped
playwright test --grep @lean   # 11 passed, in two shards side by side
```

## Follow-ups

In [`docs/todo/performance.md`](../todo/performance.md).

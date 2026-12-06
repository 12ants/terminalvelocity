# Turning round no longer replaces the whole world

Date: 2026-12-06
Branch: `claude/affectionate-curie-soidft` (open)
Worktree: none (in place)

## Scope

Suggestion 2 of `performance/2026-12-06-optimization-suggestions.md`, first part only (the
user's choice): measure restreams against distance travelled, and add hysteresis so small
moves do not trigger a full world replacement. The cross-snapshot caches are not started.

## Measurement

`perf:drive` counts a restream every 520 m *travelled*, but the runtime restreams when the
point 420 m+ *ahead* of the player drifts 520 m from the last one. Turning round on the spot
swings that point over 800 m, so U-turns and loops replaced the world without the player
leaving it. `tests/game/streamRestream.test.ts` replays the runtime's 1 s check over
simulated paths (old rule → new rule, worst distance from a loaded centre):

| path | restreams | worst from centre |
|---|---|---|
| straight, 14 m/s, 300 s | 8 → 8 | 420 → 420 m |
| straight, 120 m/s, 120 s | 24 → 24 | 420 → 420 m |
| U-turn at 30 m/s | 4 → 4 | 420 → 420 m |
| 5 laps of a 200 m block | 20 → 1 | 420 → 568 m |

## The rule

`shouldRestream` keeps the 520 m drift test and adds: the player must also be 300 m from
where they were at the last restream, unless they are over 700 m from its centre. 300 m is
under the 520 m a straight drive covers between restreams (so it streams exactly as before)
and over a 200 m block's 283 m diagonal. 700 m stays well inside the 1200 m a snapshot's
roads reach, so the travel rule can never leave a player at its edge.

## Trade-offs and things left undone

- At boost a straight drive still restreams every ~5 s; that needs the per-way caches.
- Only the Node model is measured; no browser capture of replacement counts yet.
- The bus corridor path is unchanged.

## Verification

See the PR for `pnpm check` and `pnpm test:lean` counts.

## Follow-ups

- Cross-snapshot pavement plan cache, then road ribbons/corridors/junctions.

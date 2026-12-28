# Goals and basketball hoops can be bumped into

Date: 2026-12-28
Branch: `claude/project-thread-6aig2c`
Worktree: none (in place)

## Scope

leonel: "give the goals and basket hoops collision boxes".

## What they are

Props like lamps and benches (`pitchEquipmentProps` in `registerWorldProps.ts`), of two new kinds,
`goal` and `hoop`. So they also fall when a car hits them, take damage, and are gone ten seconds
after falling, as every prop is.

- A goal is its two side nets, back net and top, open at the mouth: one can run in and is stopped at
  the back. One box round it all would have been a wall across the mouth. The nets are 16 cm thick,
  or a fast car would be through them between two physics steps.
- A hoop is its pole, board and ring. The board is over a walker's head, so one walks under it.

A goal gives at about 15 km/h in a 1500 kg car and a hoop at about 20.

The sizes are shared with what is drawn (`GOAL_SHAPE`, `HOOP_SHAPE` in `sportsPitches.ts`). They get
no dark patch on the ground, which leonel wants less of.

## Trade-offs and things left undone

- Tennis nets are still drawn only.
- The ring is a flat box, so nothing falls through it.

## Verification

The physics wireframe on the running game: a goal at Gullmarsplan (18.08523, 59.30593) and a hoop on
Södermalm (18.03982, 59.31424), boxes on what is drawn. Walking in, round and under, and a car at 1
and 14 m/s, are tested in `tests/world/props/pitchEquipmentProps.test.ts`.

```
pnpm lint        # clean
pnpm typecheck   # clean
pnpm test        # 483 files, 5317 tests passed, 3 skipped
playwright @lean # 13 specs passed, in two shards
```

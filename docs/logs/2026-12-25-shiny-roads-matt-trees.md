# Shinier roads in rain, matt trees

Date: 2026-12-25
Branch: `claude/project-thread-hcsx10` (open)
Worktree: none (in place)

## Scope

"Make the trees not so shiny when it rains but make the roads shinier when it rains and more matt
otherwise". "Otherwise" was read as roads in dry weather.

- **Trees** (`treeMeshes.ts`): `rainedOn` takes how much a wet body mirrors, and leaves and bark
  take 0.12 of a roof's. They darken as before. Their pale upper faces are gone.
- **Roads in rain** (`wetness.ts`): a gloss of their own, `WET_GLOSS.road` 1.7 against 1, for
  asphalt, setts and the paint on them. Over 1 the falloff is gentler as well: by a mirror's own only
  the far end of a street shone. Sidewalks and squares keep theirs.
- **Lamps on a wet road** keep the mirror's falloff. With the gentler one the street at night was a
  milky sheet and the traffic lights' streaks were lost in it.
- **Dry roads** (`roadStyle.ts`): the sky picked up at a low angle is 0.025, was 0.09.

No fetch or noise was added; the cost was not measured.

## Verification

```
eslint           # 0 errors
tsc --noEmit     # clean
vitest run       # 431 files, 4827 passed, 3 skipped
playwright @lean # 11 passed, 1 failed (below)
```

`performance-capture.spec.ts` failed once in the whole slice: no canvas within 5 s of opening the
page. Alone it passed twice here and twice on main, so it is taken for a slow start under load.

Photographed before and after: Hornstull dry by day and in rain by day and night, and a tree in Nacka
in rain by day. Not looked at: woods up close, dry roads at night, the PS2 look, low quality.

# Bloom, film grain, chromatic aberration and the day cycle on by default

Date: 2026-12-25
Branch: `claude/project-thread-4qtsbe`
Worktree: none (in place)

## Scope

"On by default: time of day cycle, film grain, bloom, chromatic aberration."

## The three effects

`DEFAULT_POST_EFFECTS` has them on; the grade stays neutral. They are still no quality
tier's, so picking a tier leaves them alone.

A browser stores every render option whenever one changes, so a stored "off" says nothing
about what the player wanted. `RENDER_OPTIONS_REVISION` 12 reads all three as on in anything
stored before it, and keeps the grade. Turned off after that, they stay off.

## The day cycle

`autoTimeOfDay` already defaulted to on. But moving the time slider switches it off and that
was saved, while the hour is not: every later session then stood still at midnight. User
settings now carry a revision too (`USER_SETTINGS_REVISION`), and a clock stopped before
revision 1 runs again, once.

## Trade-offs and things left undone

- Setting the hour still stops the clock for later sessions as well.
- The cost, as measured for the setting explanations on 2026-12-24 in software rendering:
  bloom about 8% of a night frame, aberration about 5%, grain nothing measurable. The pass
  they run in was on already for FXAA. Not measured on a phone. Automatic quality, which
  gives bloom up first, is itself off by default.
- Performance baselines taken before this drew without the effects, so are not comparable.

## Verification

```
pnpm check                          # 0 lint errors, types clean, 429 files, 4810 tests passed, 3 skipped
playwright test --grep @lean        # 12 passed
```

Loaded at Sergels Torg at 22:00 with settings stored as an earlier version left them (effects
off, clock stopped): the effects are drawn and the clock moves. The same place stored under
revision 12 with the effects off draws without them.

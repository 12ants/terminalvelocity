# Reflections only in puddles

Date: 2026-12-26
Branch: `claude/project-thread-hcsx10` (open)
Worktree: none (in place)

## Scope

"Make the reflections on roads from rain only appear in puddles". Follows
[shinier roads](2026-12-25-shiny-roads-matt-trees.md) of the evening before, which had made the
whole road mirror more.

- `wetShine` (`render/wetness.ts`) leaves early where no water stands: no sky, sun or lamps
  mirrored. The asphalt there keeps only its darker, soaked colour, and the small white splash of
  each drop, which is no reflection.
- The road's dry sheen towards the horizon (`roadStyle.ts`) goes as it soaks, or it would still
  have been a faint reflection between the puddles.
- Sidewalks and squares follow the same rule: they share the shader, and shining beside a road that
  does not they would have looked wetter than it.
- A low automatic quality used to have no puddles, which would have left it with no reflections at
  all. It has them now, without rings. That is two noises more a pixel on wet ground there, and the
  sky and lamps looked up only in the puddles. Not measured.

## Verification

```
eslint           # 0 errors
tsc --noEmit     # clean
vitest run       # 433 files, 4852 passed, 3 skipped
playwright @lean # 12 passed
```

Photographed at Hornstull in rain, before and after by day and at 23:00, and by day with the low
quality's switch forced on. Not looked at: other places, a phone.

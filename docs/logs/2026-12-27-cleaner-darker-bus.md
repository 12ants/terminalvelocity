# The bus is cleaner, and darker inside

Date: 2026-12-27
Branch: `claude/project-thread-knhinb`
Worktree: none (in place)

## Scope

"Tone down the dirt in and on the bus and make it darker inside." The intro drive in the same
request is a separate change.

## Less dirt

`PAINT_WEAR` 0.45 to 0.18 and `GRIME_WEAR` 0.5 to 0.18 in `scripts/lib/busWear.mjs`. The rust
and soot are traces along the lower edges and the roof, and the blotches on the lining and
seats are close to gone. Not zero, so the paint is still not one flat red.

## Darker inside

The colours of what is only aboard, in `scripts/build-sl-bus.mjs`, scaled in linear light: the
lining to 0.3, seats and poles to 0.4, the floor to 0.45, the dash to 0.6. The sky's light
reaches into the saloon as if it had no roof, and a colour is the one thing that holds that
down without a shader of the bus's own. The night lift takes its colour from the same
materials, so night darkened as much as day and `BUS_NIGHT_GLOW` stayed at 0.22.

## Trade-offs and things left undone

- Seats and poles seen through the windows from outside are darker too.
- The rider and the driver are lit as before, so they stand out against the saloon.
- Not looked at on a phone.

## Verification

```
eslint .            # 0 errors, 392 warnings
tsc --noEmit        # clean
vitest run          # 451 files, 5,025 passed, 3 skipped; one threeWorld test timed out at 5 s
                    # with two shards running at once, and passed alone in 2.7 s
playwright @lean    # 12 passed
```

Compared before and after in a standalone viewer by day and night, and seen on the New game
ride from outside, from the seat and by the driver.

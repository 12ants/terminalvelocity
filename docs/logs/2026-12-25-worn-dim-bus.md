# The bus is worn, dimmer, and dark inside

Date: 2026-12-25
Branch: `claude/project-thread-fsymgo`
Worktree: none (in place)

## Scope

"Make the bus look more worn and dim and turn off the inside light."

## Wear, in the model file

`scripts/lib/busWear.mjs` draws two sheets that `scripts/build-sl-bus.mjs` puts into
`bus_sl_red.glb`: a 512 px paint sheet laid out over the sides, roof and ends (chalked paint,
soot runs, rust at the arches and lower edges, a resprayed panel, scrapes to primer), and a
128 px tiling sheet of stains for the seats, floor and lining. The flat materials are also
darker, duller and rougher.

It is baked rather than drawn by the shader that wears the walls (`world/render/wear.ts`)
because that one is skipped at low automatic quality, which is what phones get, and because
the garage's bus and other players' buses load the same file. The file went from 140 to
272 KB.

## No light inside

The saloon's point light is gone, not set to zero, so the bus has two lights where it had
three. The number does not change while playing, so nothing is recompiled.

- The night lift on the bus's surfaces: 0.34 to 0.16. It now goes through each material's
  own sheet, so stains stay dark at night too.
- Headlight glass 1.2 to 0.8, running lamps 1.1 to 0.75. The beam on the road is unchanged,
  because the opening ride is steered by what it lights.

## Trade-offs and things left undone

- With no lamp the seats and poles are only faintly visible at night. The signs stay lit.
- Not looked at on a phone.

## Verification

```
eslint .            # 0 errors, 380 warnings
tsc --noEmit        # clean
vitest run          # 4,791 passed, 3 skipped, 426 files: two old light counts failed the full run, and were
                    # corrected and their file rerun (45 passed)
bus browser specs   # 5 passed (alight, interior walk, driver dialogue x2, opening)
playwright @lean    # 12 passed
```

Looked at by day and night in a standalone viewer, and in the built game's opening ride from
outside and from the seat.

## Follow-ups

- Look at it on a phone (`docs/todo/bus.md`).

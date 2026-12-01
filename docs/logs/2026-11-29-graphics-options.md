# Graphics options, the tiers as presets, the bare ground by default

Date: 2026-11-29
Branch: `ccr-7dfc89e2-d5z334` (open, PR #42)
Worktree: none (in place)

## Scope

Asked the same afternoon as [`2026-11-29-performance-default.md`](2026-11-29-performance-default.md),
on the same branch:

1. "Disable the grass for now": hidden and forced off (the choices were that, or leaving it
   off by default with the switch there).
2. "Real hills enabled and faux heights disabled as default": Hills stays Real; Height
   differences, the landuse relief, is off by default, and a relief stored under the old
   default is moved to off once (the choices were that, or keeping stored choices).
3. More graphics options: light baking and shadows, draw and detail distance, props
   frequency, resolution scale (all four groups offered were picked).
4. The quality tiers as presets: pressing one sets every option, changing one afterwards
   shows Custom (the choices were that, or a per-option Auto that follows the tier).

## 1. The grass (`renderOptions.ts`' `GRASS_AVAILABLE`)

`GRASS_AVAILABLE = false`: the settings panel has no Grass switch, and `normalizeRenderOptions`
reads a stored or authored `grass: true` as off. `resolveEffectiveRenderQuality` still honours
`grass` when it is set directly, which only the grass layer's own tests do, so they keep
testing it; turning it back on is the one constant.

## 2. The bare ground (`renderOptions.ts`)

The player's default ground is `{ ...DEFAULT_TERRAIN_SETTINGS, enabled: false }`: the real
elevation, no mounds over it. `DEFAULT_TERRAIN_SETTINGS` itself is unchanged, on purpose: it is
the relief's own settings, and the builders and physics take it as their default argument for
"a relief"; flipping it failed 44 tests that test the relief, not the player's default.
`normalizeTerrainSettings` takes a fallback, so a payload with no terrain gets the player's
default. With the relief off every landuse polygon still stands 2-5 cm over the ground
(`FLAT_BAND`), which is what keeps overlapping polygons off each other's depth pixels.

`RENDER_OPTIONS_REVISION` is 3: a relief stored on before it is read as off, keeping its scale,
slope and reach for when it is turned on again. One saved since stays.

## 3 and 4. The options, and the tiers as presets

Each is a field of `RenderOptions`; `QUALITY_PRESETS` says what each tier sets, which is
exactly what it drew before, so pressing a tier changes nothing about how it looks.

| Option | Choices | Performance / Balanced / High |
| --- | --- | --- |
| Lighting | Simple (Lambert), Full (PBR, with the ground's patterns) | Simple / Full / Full |
| Lamp light | Off, Low (4 m texels), High (2 m) | Off / High / High |
| Shadows | Off, Baked, Live | Off / Baked / Baked |
| Shadow detail | Low, Medium, High (each tier's map) | Low / Medium / High |
| Draw distance | Near, Medium, Far (450, 1000, 1200 m) | Near / Medium / Far |
| Detail distance | Near, Medium, Far (350, 500, 650 m) | Near / Medium / Far |
| Ground detail | Coarse (16 m grid), Fine (8 m) | Coarse / Fine / Fine |
| Props | None, Sparse, Normal, Dense | Normal everywhere |
| Resolution | Auto, 50%, 75%, 100% | Auto everywhere |
| Cinematic materials, Facade details | switches | off / on / on |

- **Baked shadows** are what there was: the map drawn again when the view recentres, a world
  is swapped in or something casting moves. **Live** draws it every frame.
- **Lamp light** was gated by cinematic materials; it is its own option now, and Low bakes
  the map at twice the texel (a quarter of the texels). The halos still ride the cinematic
  materials.
- **Props** spaces the generated benches and bins at 180, 90 or 45 m and grows the cap with
  it; None is the old Street furniture switch (moved here from World), mapped furniture
  included. Fountains stay one a park.
- **Resolution** replaces the Dynamic resolution switch, and **Shadow detail** the
  High-quality shadows one; a stored `false` of either is read as 100% and Low.
- The PS2 look still caps the shadow map and the distances (its 448 lines cannot show more);
  the Shadow detail row says so while it is on.
- **What the tier still decides** is what no option names: the facade and tree budgets, the
  street lamp cap and the pixel ratio. `quality` is the preset last pressed.
- **Custom** is shown when any preset field differs from the tier's (`matchesQualityPreset`):
  a fourth button in the tier row, pressed, and not pressable. The PS2 look and the street
  lights are not the tier's, so changing them is not Custom.
- A payload from before the presets (no `lighting`) reads the cinematic switches as the
  tier's and the player's together, since Performance ignored them when they were on; so it
  draws as it did.
- `effective.simpleLighting`, `surfacePatterns` and `grassBlades` follow Lighting rather than
  the tier; the ground grid follows Ground detail (`groundCellSizeFor`), so switching it loads
  the place again, as Hills does.
- A procedural project's preset that names a tier now gets that tier's preset under its own
  options (`applyPreset`); the night study bakes the lamp light, which it needs at the
  Performance default.

## Two things the first lean run found

- **`load-path`**: a Mapterhorn tile was fetched at the title screen. Not the 16 m grid (both
  grids need the same six shipped tiles at the start): the runtime preloads the snapshot
  520 m along the player's heading once the render budget is healthy, and standing at the
  title that heading points at a view, not a road. Under software rendering the budget used
  to collapse during the load, which kept it from ever running there; with nothing drawn
  under the curtain it no longer does. The preload now waits until the player moves at over
  2 m/s (`PRELOAD_MIN_SPEED`): a player standing still cannot reach the restream distance.
- **`tunnels` trains**: the spec followed the first train and expected it to be moving; the
  trains keep the clock, so with a load several seconds shorter the first was dwelling at
  Lillängen. It now waits for the first to be between stations before sampling it.

## Trade-offs and things left undone

- Pressing a tier resets Props and Resolution too, since they are in the preset.
- Switching Ground detail, like Hills, loads the place again.
- No option for the facade or tree budgets; they stay the tier's.
- The grass layer is still built into the bundle; only its setting is gone.

## Verification

```
pnpm check            # lint, typecheck clean; Vitest 270 files, 3235 passed, 3 skipped
playwright test --grep @lean   # second run, on this commit: in progress when written
```

Seen in a production build: the settings panel's tier row with Custom, the switches, the
Graphics rows and World under them, on the defaults.

## Follow-ups

- A hardware capture of each option's cost, to rank them in the panel by what they buy.

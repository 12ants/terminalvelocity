# Buildings, roads and props fade in; Balanced, the diver and seated parked cars by default

Date: 2026-12-05
Branch: `worktree-render-efficiency` (open)
Worktree: `.claude/worktrees/render-efficiency`

## Scope

1. Improve world rendering and efficiency; maybe a coarser ground; maybe prebuild with
   scripts (Vercel gives storage room).
2. Buildings, roads and props transition in when they render.
3. Full light and shadows by default.
4. The diver as the default player.
5. The abandoned, scattered cars render properly, are drivable, and the diver fits inside.

## Balanced, on the coarse ground, is the default (1, 3)

`DEFAULT_RENDER_OPTIONS` is Balanced (full lighting, the baked sun shadow map, the baked
lamp light, cinematic materials) instead of Performance. Balanced's ground grid goes from
Fine (8 m outer, 4 m inner) to Coarse (16 m outer, 8 m inner), a quarter of the ground
triangles, which pays back part of what full lighting and shadows cost. High keeps Ultra.

Stored settings: revision 5. A Performance payload stored before it that still matches its
tier was the default of its day and moves onto Balanced; one changed in any option is a
choice and stays. Revision 2's rule (a Balanced from before 2026-11-29 read as Performance)
now names Performance itself rather than "the default", so a payload that old moves through
both rules and lands on Balanced.

## The diver is the default body (4)

`DEFAULT_CHARACTER = 'diver'`. A stored character is untouched; an invalid one now falls
back to the diver.

## Fade-in (2)

`world/render/revealFade.ts`. A per-object uniform was ruled out: the world's materials are
shared (the facade shaders for the world's lifetime), and three.js uploads a built-in
material's uniforms only when the material changes between draws, so a value set per mesh
in `onBeforeRender` is not seen by the next mesh with the same material.

Instead a 128x128 RGBA float texture of 32 m cells (4 km, wrapping) keeps, per cell and per
kind (buildings, roads, props in R, G, B), the animation time something of that kind first
appeared there. Patched materials sample it at the fragment's world XZ and dissolve in by
an ordered Bayer dither over 0.7 s from that moment (offset in phase from `lodFade`'s and
the retro look's). A rebuild finds its cells long marked and draws whole, so only new ground
fades, never the every-few-seconds replacement of what is on screen. Pure in the animation
clock (`setAnimationTime`), as the rule for anything that animates requires.

What fades is decided by name (`revealKindOf`): buildings, roofs, plinths, neon; roads, rails,
tunnels, stairs, piers; street furniture, trees, lamps, signals, signs, bus stops, the
car-park cars. Never the ground, landuse, water, sky or the skyline (which already
cross-fades with the near tier). Materials are patched in `warmShadersJob` before warm-up,
so the warmed program is the one that draws; cells are marked only at swap-in (staged
preview, full rebuild, street layer, buildings layer). Shadows (depth materials) are not
patched and arrive whole.

## Parked cars (5)

Measured in the running game with a new dev bridge (`__TERMINALVELOCITY_TRAFFIC__.board`,
`.riderFit`), vertex by vertex in the car's frame: in the Volkswagen Golf (1.45 m tall) the
synthesized seat stood at 0.6 of the height, 0.87 m, and the seated diver's head, 1.0 m over
the seat, at 1.86 m: 0.42 m through the roof. The seat is now `roof - 1.0 - 0.06`, clamped
to 0.20-0.34 of the height so a bus driver sits low and a coupé's is not in the road. After:
head 1.38 m under the 1.45 m roof, feet at the floor.

Materials, fixed once per template (`fixTrafficMaterial`): unlit bodies (AE86, the RVs)
ignored the sun, the shadow map and night, now Lambert with the same map; the Sharan's
whole-body alpha BLEND drew see-through, now an alpha test; the Shenmue car's
spec-gloss material is no longer read by three.js and drew white, now its diffuse factor.

## Trade-offs and things left undone

- **Making the car-park box cars drivable was not done.** The `world:parked-cars` boxes
  (`osmProps.ts`) are instanced statics with prop colliders. The ambient GLB cars were
  already drivable; whether the request meant those boxes too is open.
- Prebuilding: the world data (tiles, elevation) is already prefetched at deploy by
  `build:release` into `/worldcache`. Nothing else was moved to build time.
- The fade marks a mesh's bounding circle, so a big merged mesh marks its whole tile at
  once; something of the same kind arriving later in a marked cell still pops.
- A cell 4 km away shares a texel; a far cell first seen there may draw whole at once.
- The front/back orientation of the parked-car models is still guessed from the bounding box.

## Verification

```
pnpm check                                   # see the commit / PR for counts
npx playwright test e2e/trafficRiderFit.spec.ts   # 1 passed (3.2 min)
```

## Follow-ups

- Decide whether the car-park box cars become drivable (swap an instance for a GLB car on E).
- Measure Balanced-as-default on real hardware (`pnpm perf:baseline -- --hardware`).

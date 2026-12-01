# "No" board pillars, lamp and board shadows, blob and ball off

Date: 2026-11-01
Branch: `ccr-56f824e8-tg6p9n` (open)
Worktree: none (in place)

## Scope

1. The ad ("no") boards get a pillar at each side instead of one post.
2. The light they cast makes shadows with the boxman.
3. Disable the blob and the ball.
4. The lamp posts' light should make the boxman "etc" cast shadows too.

## Pillars

Two posts just outside the frame's ends, rising to its top edge, so the lit face has no
pole behind its middle. The generator's end-of-panel clearance grew from 0.2 m to 0.45 m so
the outer pillar faces are on clear pavement too.

## Shadows (lamps and boards)

The pools are baked into the lamp light map, not real lights, and the custom shaders never
sample a real light's shadow map, so a shadow-casting light would have been both costly
and invisible. `lightShadows.ts` instead projects the caster from each light's height
(similar triangles, length clamped to 7 m) as a soft decal that darkens the pool away from
the light, scaled by the pool's own falloff so it only removes light that exists. Lamps
(lens position, pool offset toward the lane) and boards share it; the three strongest
lights near the one caster are drawn, only at night, gated on `lampStrike`. The caster is
whatever the player is (boxman, horse, car, vehicle, bus), sized by a small table in the
runtime. The first cut had this inside `noSigns.ts` for boards only; it moved out when
lamps were added.

## Blob and ball off

`PLAYER_FORMS` in `gameplayConfig.ts`: `applyToggleBlobForm` returns early, `wantsBall`
is false, and the G / X / BALL / "Become blob" entries are hidden. Models, controls and
tests stay; tests that need the forms are `skipIf`'d.

## Trade-offs and things left undone

A stretched capsule on flat ground, not the animated silhouette. Only the player's own body casts one.

## Verification

See the PR; `pnpm test:all` counts are reported there.

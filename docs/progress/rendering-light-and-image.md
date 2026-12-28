# Rendering: quality tiers, light, sky and image

Part of the [progress folder](README.md). 

- **Balanced antialiases with FXAA, the render budget counts seconds, and a loading world
  shows its roads before its landuse** (2026-12-14): MSAA 4x was ~2.4x the frame cost at
  Nacka under SwiftShader (1.1-1.4 fps against 2.9-3.4 at fixed resolution); an untouched
  stored Balanced moves onto FXAA (revision 7). The budget, fed the real frame length rather
  than the 50 ms-capped `dt`, steps after 1.5 s of slow frames as well as after 45 of them,
  so a slow machine settles in ~15 s rather than ~60. A previewed build puts its roads,
  tunnels and rails in ahead of the landuse and water
  ([log](../logs/2026-12-14-fps-defaults-and-roads-first.md)).
- **Buildings, roads and props fade in where they first appear** (2026-12-05,
  `revealFade.ts`): a per-cell, per-kind map of first-seen times dissolves each in over
  0.7 s by dither; rebuilds of what is on screen draw whole.
- **Balanced is the default tier again** (2026-12-05): full lighting, baked sun shadows and
  lamp light, on the coarse 16 m ground grid (Balanced's own since then); an untouched
  stored Performance moves onto it (revision 5).
- **A loading world shows from its ground on** (2026-12-05, `RebuildOptions.preview`): a
  first load, a teleport or a reload goes into the scene once its ground is built and fills
  in over it, behind the curtain (drawn back to its bar) and the title (its backdrop sheer),
  paced by its draw cost; input is held until the commit, and a streamed world still swaps
  in whole. The ground is up ~18 s before the rest at Nacka under SwiftShader, for ~4-5 s
  more load there.
- **Surface patterns on every tier by default** (2026-12-05): they run on the Lambert ground
  too, and follow a "Ground patterns" setting instead of the lighting.
- The sun rises east, peaks south at 48 degrees and sets west, drawn as a disc with a
  golden-hour glow. The moon is the key light at night. Water reflects the hour's sky. The
  sky dome centres on the drawing camera, and the shadow frustum leads along the camera's
  heading and fades out at its edge.
- The opening camera made one slow, continuous move from the standard top-down framing to the standard cinematic bus framing (retired 2026-10-21 for the held cinematic opening above). The pill's automatic bus exit also begins at its actual cabin position instead of snapping back to the authored seat before walking out. See `docs/logs/2026-08-13-opening-camera-and-bus-exit.md`.
- The time-of-day curve now lingers longer near sunrise and sunset, while the two below-horizon sky stops and the warm street-lamp fill are slightly brighter for better night visibility. See `docs/logs/2026-08-13-brighter-night-longer-twilight.md`.
- One `WebGLRenderer` owned by `terminalVelocityRuntime`, not a map custom layer. Ground, water,
  parks/landuse, roads, buildings, procedural facades, street furniture, vegetation,
  street lighting, traffic signals and shopfront neon all come from `threeWorld.ts`.
- A deserted town at night (2026-11-01): a window is lit at 4 % of its profile's share at
  full night (it was 100 %), the skyline at 3 % (was 45 %), and a door's fanlight, glass
  and lamp only for a few doors a street. Shopfronts are less inviting: most bays dark (40
  % lit by day, 10 % at night), grey half-empty shelves behind grimy glass in a cold tired
  light at under half the old glow, signboards faded under grime with a third of their
  letters gone, and dull awnings.
- Builds are sliced across frames by `buildScheduler.ts` and staged off-scene, so the
  world on screen is never half torn down and no frame blocks. This now includes the very
  first build, which reports real progress to the loading curtain (`buildProgress()`).
- PCF shadows with a texel-snapped frustum that follows the player; a tightened shadow
  camera depth range; per-tier map size, radius and normal bias.
- Time of day drives a gradient sky dome, star field, moon, fog colour, and custom shader
  uniforms for the facade/road materials Three's own light uniforms cannot reach.
- The camera has four player-facing dials — distance, pitch, responsiveness and field of
  view (`cameraSettings.ts`) — persisted with the rest of the user settings and applied as a
  *transform on whichever body rig is active*, so one "closer" means the same thing on foot
  as in the car. Distance leaves the first-person eye positions alone (they are eye
  positions, not framing); pitch rotates the boom rather than lengthening it, and tilts the
  aim instead in the modes that have no boom; responsiveness moves the easing time constant
  geometrically about its own previous fixed value, so the default reproduces the old feel
  exactly.
- Orbit is defined from the moment it was entered rather than from the world clock, so it
  starts directly behind the body instead of at whatever bearing the session had reached.
- The follow camera is held clear of the ground the physics callback reports — decks
  included — so a boom swung down a slope or off the side of a bridge no longer ends up
  under the world looking at the backs of its faces.
- **The PS2 look** (`retroLook.ts`, `RenderOptions.retro`, on by default) is also the
  cheapest way to draw the world:
  - a 448-line frame upscaled with hard pixels, held in `<Canvas dpr>` so R3F keeps it
  - 16-bit colour with a 4×4 Bayer dither, through three's `CustomToneMapping`
  - the smallest shadow map (2026-10-31; it had none), so things cast and receive
    shadows in the default look too
  - buildings to 400m under fog 99.7% opaque at the cut
  - no grass normal map
- **Post effects** (`colorGrade.ts`, `postEffects.ts`, `RenderOptions.postEffects`, 2026-12-12):
  a Color grade (Neutral, Filmic, Teal, Nordic, Noir, Bleach), Bloom, Film grain and
  Chromatic aberration, under Settings → Look. The three effects are on by default since 2026-12-25, but for bloom and aberration on
  Performance (2026-12-27); aberration stays on however slowly the game runs (2026-12-28), and
  changing one rebuilds nothing. With all off no pass runs. With any on, the scene goes into
  one multisampled half-float target and one full-screen composite tone maps it through
  three's own chunks, so the PS2 look's quantise and 448 lines still apply. Bloom is a
  5-level chain from half resolution down. See `docs/logs/2026-12-12-post-effects.md`.
- **Antialiasing** (`RenderOptions.antialias`, 2026-12-12): Off, FXAA, MSAA 2x, MSAA 4x
  under Settings → Graphics, set by the tier (Performance FXAA, Balanced and High MSAA 4x).
  Live: where the post pass can run, the canvas is made without MSAA, MSAA becomes the
  pass's scene-target samples, and FXAA runs inside the composite. Where it cannot run (no
  half-float), the canvas keeps its own MSAA as before. See
  `docs/logs/2026-12-12-antialiasing-option.md`.
- The intro screen shows the exact date and time of the push (`pnpm push` stamps
  `build-stamp.json`, `build-meta.ts` reads it), faint in the corner. The commit hash it
  used to show is gone.
- A body set down somewhere it was not standing a moment ago goes through one rule,
  `settleHeight`: the ejection from a sinking car and a teleport both use it, so neither can
  bury a body in a landuse mound or leave it standing on a lake bed. Teleport also sets the
  car's height, which it never did — it kept whatever elevation it had wherever it came from.
- `renderBudget.ts` scales facade instance caps, building draw distance, street-light
  count and pixel ratio under sustained frame drops.
- Visibility checks are cheap enough to run four times a second: per-snapshot centroid and
  bounding-sphere caches, distance-before-frustum ordering, and an order-independent
  fingerprint instead of sorting and joining every visible building id.

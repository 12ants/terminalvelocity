# A CRT TV beside the sedan, playing a clip on repeat

Date: 2026-11-29
Branch: `ccr-1ed0fdfb-gb84np` (open)
Worktree: none (in place)

## Scope

The user asked for a small CRT television, PS2-era in look, that plays their clip
(`Armborst av k_tt`, 192x144, 25 fps, 73 s) on repeat with no sound, placed next to the
sedan when it is spawned. Asked and answered before building:

1. Which spawns: every sedan, with one TV that moves to the newest one (the title screen's
   DRIVE start and the vehicle menu both place it).
2. How solid: knockable, a dynamic body the car or walker can tip over, still playing.
   Dropped after the final review (below): the car and the walker pass over a TV this
   size, and the user chose to keep it small and on the ground rather than raise it.

Design: [`superpowers/specs/2026-11-29-sedan-crt-tv-design.md`](../superpowers/specs/2026-11-29-sedan-crt-tv-design.md).
Plan: [`superpowers/plans/2026-11-29-sedan-crt-tv.md`](../superpowers/plans/2026-11-29-sedan-crt-tv.md).

## The clip

`src/assets/video/armborst.mp4` is the upload with its audio stream dropped and the H.264
video copied untouched (`ffmpeg -an -c:v copy -movflags +faststart`): 1.9 MB to 752 KB, and
nothing re-encoded.

`crtTelevision/crtTelevisionVideo.ts` fetches it whole and plays it from a blob URL instead
of handing the `<video>` the URL. A `<video>` asks for byte ranges; the service worker serves
`/assets/*` cache-first, the Cache API rejects a 206, and Safari refuses a cached 200 as an
answer to a range request. A blob has none of that, and the clip is small. Muted, looping
and inline plays without a gesture everywhere; where `play()` is still refused (iOS Low
Power Mode), the next key or pointer press starts it. A failed download leaves the screen
dark and logs a warning.

The video plays on its own media clock, not `setAnimationTime`. That rule exists so a
rebuild or a dropped frame changes nothing about what is shown; a video already plays on
wall time, the TV is not part of a world build, and the game has no simulation pause.

## The set

`crtTelevisionModel.ts` builds it from boxes, no GLB: a 0.5 x 0.42 x 0.45 m charcoal shell
whose back half tapers to 62% (the tube), its bottom kept flat to sit on the ground; a bezel;
a 4:3 glass plane bowed 12 mm at its middle; three buttons and a green power light. Flat
shaded `MeshStandardMaterial`, like the rest of the game's hand-built meshes.

The screen is a `ShaderMaterial` over the `VideoTexture`: a slight barrel curve, the clip's
144 scanlines (faded out by `fwidth` once a line is under a pixel, or they turn into moire
bands), a vignette, unlit, no fog, no tone mapping, so it glows at night.

**It must write the logarithmic depth.** The scene renders with `logarithmicDepthBuffer`
(`rendererSetup.ts`), and every three.js material writes `gl_FragDepth` as a log. The first
version of the screen shader did not include the `logdepthbuf` chunks, wrote ordinary depth
(about 0.99 at 9 m, against the shell's 0.3), and lost the depth test to the shell behind
it: in game the TV was a black box, while the same model alone in a plain scene played the
clip. Found by putting the TV's pose in the debug snapshot and seeing it upright and facing
the camera with the video playing; fixed with the chunks, as `neonSigns.ts` and `sky.ts` do.

## Where it stands and what it is

`crtTelevisionPlacement.ts` is the pure spot math. The driver's door is on the sedan's left,
so the TV goes 2.3 m out on its right, 0.5 m ahead of centre (beside the front wheel, where
the chase camera sees past the car's flank). The screen faces back along the car, turned 0.5
rad in toward it. If a ray from the sedan's middle to that spot, 0.3 m up, hits a prop or a
building within the spot plus 0.45 m, the fallback is 2.3 m to the left and 1.8 m back,
behind the door. Set down inside a post, the solver would fire it out.

`crtTelevision.ts` is the model plus one dynamic box body, 18 kg, in the props category but
with no `propId`/`propKind`: it is not a mapped prop (those are rebuilt with the world and
remembered by id). Being dynamic, a shot knocks it about. The sedan and the walker do not:
see the review below.

The runtime (`applySpawnVehicle`) makes it for the first sedan and moves it to each one
after, before the vehicle cap runs, so a capped-out old sedan cannot take it along.
`removeGtaVehicle` removes it with the sedan it belongs to (CLEAR VEHICLES, the cap, the
runtime's dispose), pausing the video and freeing its blob. It syncs after `physics.step`
and is drawn between ticks like the gta vehicles. The bus-rider debug snapshot reports it
(`crtTelevision`: position, facing, upright, sedan id), additive.

## Trade-offs and things left undone

- One TV only, by the user's choice: several sedans do not each get one.
- No sound, no on/off, no other clips.
- No e2e spec. The snapshot field makes one cheap to write; the DRIVE start spec in
  `start-screen.spec.ts` is where it would go.
- At the default chase distance the screen is a few render pixels tall under the game's
  low-resolution look. It is a real 14-inch set's size next to a car.

## Verification

```
pnpm check        # lint clean, typecheck clean, 274 files, 3267 passed, 3 skipped
pnpm test:lean    # the same, then @lean Playwright: 9 passed (4.5 m; 4.7 m before the review fixes)
```

New tests, `tests/game/crtTelevision/` (32): spot math (6), video loader (9: plays muted
and looping from a blob, retries a refused autoplay on a key press, on a tap, and on a press
another handler stops from bubbling, does not retry a clip it cannot play, stays dark on a
failed or 404 download, dispose before the download ends cancels it, dispose frees the
blob), model (5, including the log-depth chunks), TV (12: `fitsAt` against posts beside
the centre line and parked cars, standing still once placed, and
being knocked away by a ground-level 1200 kg box at 8 m/s in the real physics engine, which
fails with a static body; the game's sedan is not that box, see below).

In the running game (headless Chromium, SwiftShader, scratch Playwright script): DRIVE start
from the title map at Nacka puts the TV at the sedan's right front, upright (0.99999),
facing back toward the camera, the clip fetched once and playing (`currentTime` advancing,
frame callbacks firing); a sedan from the vehicle menu moves it beside the new one.

## Final review

A fresh reviewer read the branch and ran the TV against the real `car.glb` in the physics
world. Its findings:

1. **The sedan and the walker cannot knock it over.** The sedan stands with its collision
   hull 0.526 m over the ground and the walker's sphere bottoms out at 0.43 m; the set's top
   is at 0.427 m. In the sim the car passed over it at 5, 8 and 14 m/s and the walker
   through it at 1.5 to 7 m/s, and it never moved. My knock test used a box down to the
   ground, which is why it passed. Offered a stand or a bigger set, the user kept it as it
   is; the test is renamed to say what it shows.
2. **Fixed: a refused autoplay never came back on a touch device.** `pointerdown` carries
   no activation for a touch; the retry now listens as App.tsx's audio unlock does
   (`pointerdown`, `keydown`, `touchend`, capture phase), and only after `NotAllowedError`,
   so a clip the browser cannot decode is not retried on every key.
3. **Fixed: the spot check was one ray down the centre line.** It missed a post a hand's
   width beside the line and masked out vehicles. `CrtTelevision.fitsAt` now tests the TV's
   own colliders at the candidate pose against every body but the TV and the new sedan, as
   `isVehicleExitClear` does for the walker.

Left as they are (minor): the runtime's dispose, while driving the TV's sedan with the
forced exit blocked, skips removing the TV until the page goes; the TV is not in the baked
shadow casters, so under baked shadows its shadow can lag after a shot moves it; one failed
download keeps the reused TV dark for the session; the debug snapshot allocates two vectors
per read.

## Follow-ups

- An e2e assertion on `crtTelevision` in the DRIVE start spec, if this stays.

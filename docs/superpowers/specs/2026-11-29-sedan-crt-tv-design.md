# A CRT television beside the sedan

## Intent

A small CRT television, in the low-poly look of a PS2-era game, stands on the ground
beside the sedan when one is spawned and plays the user's clip (`Armborst av k_tt`,
192x144, 25 fps, 73 s) on repeat, with no sound. Asked for by the user on 2026-11-29.

## Decided with the user

- **One TV, following the newest sedan.** Both ways a sedan appears place it: the title
  screen's DRIVE start (`boardNewVehicle('sedan')`) and the vehicle menu
  (`spawnVehicle('sedan')`). Spawning another sedan moves the TV beside that one. Only
  one video ever plays.
- **Knockable** was the first choice, dropped after the final review: the TV is 0.43 m
  tall, and the sedan's hull (0.53 m up) and the walker's body (0.43 m up) pass over it.
  Asked to raise it on a stand or make it bigger, the user chose to keep it small and on
  the ground. It is still a dynamic body, so a shot knocks it about.

## Approaches for the screen

1. **A muted, looping `<video>` as a `THREE.VideoTexture`** (chosen). The clip is already
   tiny; the browser decodes it and loops it without a seam.
2. A pre-baked frame atlas stepped by the animation clock. Follows the "one clock" rule
   literally, but 1816 frames do not fit an atlas: it would mean dropping to a few frames
   a second or cutting the clip.
3. Decoding every frame to bitmaps up front: about 200 MB of pixels. Ruled out.

The video plays on its own media clock, not `setAnimationTime`. That rule exists so a
rebuild or a dropped frame changes nothing about what is shown. A video already plays on
wall time, the TV is not part of a world build, and the game has no simulation pause to
follow, so the rule's failure case cannot happen here.

## Design (my calls, correctable)

- **Asset.** The clip with its audio stream dropped (`-an`, video stream copied, so the
  picture is unchanged), at `src/assets/video/armborst.mp4`, referenced like the ad
  posters with `new URL(..., import.meta.url)`.
- **Loading.** The file is fetched whole and played from a blob URL. Two reasons. The
  service worker caches `/assets/*` cache-first, and a `<video>` asks for byte ranges,
  whose 206 responses `cache.put` rejects. Safari also refuses video served without range
  support. A blob avoids both. The `<video>` is `muted`, `playsInline` and `loop`, which
  every browser allows to autoplay.
- **Model.** Built from Three.js geometry, no GLB: a chunky plastic shell about 0.5 m
  wide, 0.42 m tall and 0.45 m deep, with a tapered back for the tube, a bezel, a few
  buttons and a power LED. Flat shading and a small palette, for the PS2 look.
- **Screen.** A shader on the video texture: slight barrel curve, scanlines, vignette.
  Unlit, so it glows at night.
- **Placement.** On the sedan's passenger side, clear of the driver's door the player
  walks to: about 2.3 m out from the car's centre, standing on the ground there. It faces
  back along the car, toward where the chase camera sits, turned partly toward the car.
  The pose is a pure function of the sedan's pose, so it can be unit tested.
- **Lifetime.** The TV goes when the sedan it was placed beside goes (clear vehicles, the
  vehicle cap, runtime dispose). The video pauses and its blob URL is revoked on dispose.
- **Code.** `src/game/crtTelevision/` for the model, screen material, video and
  placement; the runtime only places it after a sedan spawns and removes it with that
  sedan.
- **Tests.** Unit tests for the placement pose and the model's dimensions and parts. A
  headless screenshot of a spawned sedan with the TV playing, to check it in the real
  game. No new e2e spec.

## Non-goals

- No sound, no on/off control, no other clips.
- No TV anywhere but beside the sedan.

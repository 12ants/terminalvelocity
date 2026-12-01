# Import gta11's boxman and vehicles, its third-person controls and its touch layout

Date: 2026-10-29
Branch: `claude/amazing-pasteur-0ijyiy` (open)
Worktree: none (in place)

## Scope

1. Import the gta11 (gta1111 repo) character and vehicles so the boxman is the default
   playable character.
2. Update controls and physics so the game is playable and works as intended.
3. Keep gta11's mobile controls.
4. Make it possible to spawn the vehicles into the game.

## Boxman as the walker (1)

`boxman.glb` is loaded by `player/boxmanModel.ts` and grows into the pill's figure group,
whose capsule and visor are then hidden. Only the asset and its clips came across, not
Sketchbook's character state machine or Cannon capsule: the walker is still moved by this
game's character controller, so climbing, swimming, the ball, roofs and the bus aisle all
keep working. `player/boxmanAnimation.ts` picks the clip (idle, run, sprint, jump, falling)
from what the walk did each tick and plays the stride clips at the ground speed. The model
is measured on load and scaled to 1.75 m; Sketchbook's character is 1.03 units tall, which
is where the vehicles' 1.7 scale also comes from.

Riding the bus aisle and the walk down the steps feed the same clip choice, so the boxman
walks rather than slides there too. In hood and cockpit it is hidden, as the visor was.

## Controls (2)

On foot, WASD are now camera-relative (`player/lookControls.ts`) and the body turns at
10 rad/s to face the way it goes, which is gta11's scheme. A drag on the view (mouse,
gta11 with pointer lock off) or the touch look pad turns the camera. Pointer lock was not
ported: the HUD sits over the canvas and clicking it would lock the mouse. The on-foot
camera drifts in behind a walker who keeps going one way after 1.4 s without a drag, so a
keyboard alone still gets a view down the street, and never swings round to face someone
walking at it. Behind any other body the drag is an offset from its heading that eases
back.

The car's `driving` test was `!riding && !onFoot`, true in blob and horse mode too: the
parked car was left unpinned and wrote its own speed over theirs. It is `mode === 'car'`
now.

If the opening ride cannot be routed the player now starts on foot at the start, rather
than in car mode with no car spawned, which could not be played.

## Vehicles and their physics (2, 4)

`vehicles/gtaVehicleModel.ts` reads Sketchbook's glTF extras off car.glb, heli.glb and
airplane.glb: the hidden collision boxes and spheres become the colliders of a body in
snacka's own physics world, wheel nodes become a raycast vehicle's struts, rotors and
control surfaces are animated. Every spawned vehicle is a real dynamic body from the start.

- The sedan is driven through the snacka car's `applyCarControls`, so it handles like it;
  parked, it sits on its brakes.
- The helicopter and airplane fly by `vehicles/gtaFlight.ts`, which applies per-tick
  velocity changes the way Sketchbook's Cannon `preStep` did, at the same 60 Hz. Two
  deliberate departures: the helicopter is flown by attitude (the stick asks for a lean,
  letting go levels it) rather than Sketchbook's rate controls, which need constant
  correction no thumb can give; the airplane gets lift from airspeed, capped at its weight
  unless the stick is pulled back (uncapped, level flight climbed on its own and looped),
  plus airflow damping across the wing, which is what makes it go where the nose points,
  stall when slow and turn when banked.

Spawning (`spawnVehicle`, the N key, the HUD's VEHICLES and touch SPAWN) parks one ahead
along the view, up to eight; past that the oldest nobody is in goes. E gets into the
nearest in reach, car included. Getting out of a helicopter in the air is a fall.

## Mobile controls (3)

`TouchControls.tsx` is rebuilt on gta11's layout and CSS: ring and knob bottom left, the
right half of the screen a look pad, and VIEW, ENTER, USE, RUN and a wide JUMP bottom
right. The buttons keep gta11's places and change their words with the body (USE is the
ball, a brake, the horse's walk, the helicopter's descent). The stick stays analogue
rather than gta11's four keys. snacka's own buttons are in a strip above. The look pad is
left out for the blobby scheme, which moves by dragging the view.

## Trade-offs and things left undone

- Spawned vehicles ignore water: they drive and land on the water sheet. The snacka car's
  sinking was not extended to them.
- No seats, doors or enter/exit animations from Sketchbook; getting in is instant, as the
  car's is.
- Spawned vehicles are lost on reload; nothing is saved.
- The look pitch offset is added to the camera pitch dial; first person on foot looks
  where the drag points, in a vehicle it recentres.

## Verification

```
pnpm lint      # clean
pnpm typecheck # clean
pnpm test      # 168 files, 2052 tests
pnpm test:e2e  # see the commit message
```

`tests/game/vehicles/gtaVehicles.test.ts` parses the real GLBs and flies them in the
physics world: each stands at rest; the sedan drives, turns left on A and parks; the
helicopter spools, climbs, hovers, flies nose first, yaws and levels; an abandoned one
settles to the ground; the airplane takes off, stays airborne and banks into a left turn.

Played in headless Chromium (desktop and an iPhone-sized touch viewport): off the bus as
the boxman, walking, sprinting, drag-look, spawning, entering and driving or flying each
vehicle, exiting mid-air, and the touch stick and look pad.

## Follow-ups

- Water for the spawned vehicles (sink the sedan, float or ditch the aircraft).
- Optional pointer lock for desktop.

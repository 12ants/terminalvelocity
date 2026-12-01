# Boxman moves from gta1111, and shadows in the default look

Date: 2026-10-31
Branch: `claude/game-web-app-ux-b89hk6` (open)
Worktree: none (in place)

## Scope

1. Update the boxman's animations so he can walk backwards, and add the other moves from
   `12ants/gta1111` (named "1111" in the request), such as the body roll on getting out of
   the car.
2. Make objects cast and receive shadows.

## Where the clips come from

`gta1111` is a Sketchbook character on the same boxman GLB as snacka's; the file is
byte-for-byte identical, with 34 clips. snacka played 7 of them. Sketchbook picks the
rest with a state machine:

- `StartWalk*`, `EndWalk` and `IdleRotate*` for setting off, pulling up and turning on
  the spot
- `DropIdle`, `DropRunning` and `DropRolling` for landings
- `OpenVehicleDoor`, `EnteringVehicle`, `ExitingVehicle` and `CloseVehicleDoorOutside`
  for vehicles. `ExitingVehicle` hands over to `DropRolling` when the vehicle is still
  moving: that is the roll that was asked for.

Only the choice of clip is ported. snacka's walk physics stay.

## Animator (1)

`boxmanAnimation.ts` gains `stepBoxmanAnimator`. The memoryless `boxmanClip` is still the
steady clip; the animator adds the little memory the transitions need: the last clip,
its elapsed clip time, whether the body was airborne, and how hard it was falling.

- **Setting off and stopping.** `start_forward` plays from a standing clip. It gives way
  if the walker stops, backs up or sprints. `stop` plays out of a forward stride.
- **Turning.** A or D with nothing else held plays `rotate_left` or `rotate_right`.
- **Walking backwards.** The GLB has no back-walk loop. Sketchbook's `start_back_*` clips
  turn the body round, which does not apply to S backing the walker off while it keeps
  facing forward. The jog is played in reverse instead (negative `timeScale`), at the
  backpedal speed. Shift does not sprint backwards, and stopping from a backpedal
  does not play the forward pull-up.
- **Landings.** The thresholds are scaled to this world's 20 m/s² gravity. Under
  `BOXMAN_HARD_LANDING` (-8 m/s, about a 1.6 m drop) it rolls, moving or not. An ordinary
  jump lands at 5.4 m/s: with `drop_running` if moving, `drop_idle` if not. The top of a
  climb does not count as a landing.
- **Scripted clips.** A clip the runtime is scripting plays over the motion at 1.2×
  (`BOXMAN_SCRIPTED_RATE`). It stops the moment its move ends, so a door walked away
  from does not keep opening.
- **Crossfades.** 0.18 s into steady clips, 0.1 s into transitions, 0.05 s into the roll.

## Getting in and out (1)

`vehicleMoves.ts` turns Sketchbook's vehicle states into timed steps. The runtime moves
the body through them in the vehicle's own frame, so the move follows a vehicle that
rolls.

- **Getting in.** After the walk to the door, `open_door_standing_right` plays while the
  body settles onto the door and turns to face along the vehicle; steering walks away
  from it. Then `sit_down_right` eases the body into the seat and the seat is taken. An
  airplane is one `enter_airplane_right`.
- **Getting out at a crawl.** `stand_up_left` from the seat to the door, then
  `close_door_standing_right`, which steering cuts short.
- **Getting out above 3 m/s** (`BAIL_OUT_SPEED`). `drop_running_roll` from the door along
  the way the vehicle was going (backwards too), at the vehicle's speed capped at 8 m/s
  and decaying over about 0.3 s. It is walked by the on-foot controller, so walls still
  stop it.

The `_right`/`_left` choices follow Sketchbook's `detectRelativeSide`, given that the
driver's door is on the +x side, as it is in gta1111's car: the car GLB's `entrance_1`
sits at +x, outside `seat_1`.

The approach walk, the moves and the roll share one per-tick hook, `footScriptRef`. It
tells the on-foot controller to walk at a pace, to hold still because the body has been
placed, and which clip is playing. ENTER is hidden while any of them runs, and E does
nothing new.

## Shadows (2)

The default look is the PS2 look, and it had **no shadow map at all**
(`shadows: tier.shadows && !options.retro`), chosen for cost. So in a default session
nothing cast a shadow. Shadows now follow the quality tier under the PS2 look too, on the
performance tier's map (2048, 105 m), which is all a 448-line frame can resolve.

The map is also "baked": redrawn only when its focus drifts 0.75 m. That left moving
things behind:

- a walking body's shadow stepped along every 0.75 m
- a bus pulling away from a player standing still left its shadow at the stop

`shadowCasterMotion.ts` now compares the poses of the bodies that move with the ones the
map was last drawn with: the walker, the blob, the horse, the car, the bus and the
spawned vehicles. A difference of 2 cm or half a degree redraws the map. The boxman
mid-clip redraws it even standing still, though not breathing at idle. When nothing
moves, the map stays baked.

Most world meshes already set `castShadow`/`receiveShadow`, and the facade and road
shaders read the shadow map, so no per-mesh change was needed. One existing rule now
applies under the PS2 look: on the smallest map, facade details such as doorsteps receive
shadows but do not cast them (`detailCastShadow`), since their shadow would be a texel or
two. Its test now covers both cases. The bus's glass does not
cast, so the cabin is shaded by the roof and lit through the windows.

## Also in this change

- `app-smoke.spec.ts` looked up `Freecam` with a substring match, which the key legend's
  camera chip ("C CAMERA · FREECAM") now also matches. It is scoped to the settings
  panel's camera group.
- The first run of the full gate for the previous change was made worthless by editing
  source mid-run: the dev server hot-reloaded under a running spec. It was stopped, and
  the gate below covers both changes.

## Trade-offs and things left undone

- Bailing out leaves the snacka car stopped dead. A car nobody drives is pinned to its
  model.
- The passenger clips are unused.
- The seat points for gta11's vehicles are estimates.
- Redrawing the shadow map on every frame with movement is most frames of play.

All of these are in `docs/TODO.md`.

## Verification

```
pnpm lint       # clean
pnpm typecheck  # clean
pnpm test       # 175 files, 2182 tests passed
pnpm test:e2e   # 26 specs: 23 passed in the gate run; the 3 that failed there were
                # stale specs (below), fixed and then passed on their own (3 passed)
```
(NACKA_E2E_CHROMIUM=/opt/pw-browsers/chromium. This run covers both of the day's HUD and
boxman changes.)

The stale specs are listed in `2026-10-31-wake-up-hud-and-walks.md`.

In a browser (software WebGL, `/?dev=1`, set to 13:00):

- **Shadows.** Trees, the bus and the car cast them.
- **Walking backwards.** S moved the body at 1.82 rad while it faced -1.32 rad: straight
  back, with the stride reversed.
- **Getting in.** E by a spawned car opened the door and was seated about 1.4 s of game
  time later.
- **Bailing out.** E after 3 s of W carried the boxman about 1.9 m clear before he stood.

## Merged with main's gta vehicle integration

`main` had, in parallel, built boarding for the gta11 vehicles from their GLB seat,
entrance and door markers (`gtaVehicleInteraction.ts`, see
`2026-10-31-gta-vehicle-integration.md`). In the merge:

- **The gta11 vehicles** keep main's system: its entrances, swinging doors, a driver seen
  in the seat, and safe exits that carry the vehicle's momentum.
- **The snacka car** keeps this change's walk to the door, door and seat moves, and
  bail-out roll. `approachPath.ts` and `vehicleMoves.ts` now serve it alone, and the gta11
  footprint and seat estimates are gone.
- **Clips.** Main's interaction clips play through `stepBoxmanAnimator` as scripted clips,
  at their authored rate, since main times its phases by the clips' own lengths.
- **Clip set.** `close_door_sitting_*`, which main uses, joined the one-shot clip set.
- **Spec.** `gta-vehicle-interaction.spec.ts` was written where the opening route never
  loaded, so it met no film and no bus. Here it met both, and three things had to change:
  - it looked for the start button as `Start game`; it looks for `Wake up` now
  - it checked for that button before the opening ride had boarded, and the film then
    swallowed its B; it waits with `startFromOpening` like the other specs
  - set down beside the bus, the sedan spawned with its driver's door against the bus's
    flank, and its exit was refused as blocked, which is correct. The spec now lets the
    bus pull away first.

Merged verification:

```
pnpm lint       # clean
pnpm typecheck  # clean
pnpm test       # 177 files, 2197 tests passed
pnpm test:e2e   # 30 specs: 26 passed in the gate run; the 4 in gta-vehicle-interaction
                # failed there for the reasons above, and passed on their own after
                # (4 passed)
```

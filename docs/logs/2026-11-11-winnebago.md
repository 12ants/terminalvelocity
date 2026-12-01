# A Winnebago to spawn, walk around inside, and drive

Date: 2026-11-11
Branch: `claude/sweet-johnson-46iib0` (open)
Worktree: none (in place)

## Scope

"Make the model `models/1973_Winnebago_Chieftain_opt.glb` driveable and spawnable with
proper animations and make the player able to go inside it."

Asked before building, and the answers: the cabin is walked on foot while it is parked
(not while it moves); the GLB is vendored here, not fetched from `12ants/models`; the
model's one clip is taken apart and each part driven by the game. The design is
[`superpowers/specs/2026-11-11-winnebago-design.md`](../superpowers/specs/2026-11-11-winnebago-design.md).

## The asset

`src/assets/models/winnebago.glb` is the file from `12ants/models`, byte for byte
(187 KB, Draco). A copy re-encoded without Draco would have let Node parse the meshes in
tests, but it is 789 KB, four times the size, for nothing the game needs.

The model is a Sketchfab export: z-up, nose along +x, about 44 units long, under a root
that tilts it for a turntable, standing on a slab. `winnebagoModel.ts` undoes all of
that once per spawn and hands on a scene in metres with +z the nose, +x the driver's
side and **the cabin floor at y = 0**, which is also the physics body's origin. Putting
the origin on the floor is what makes the cabin code simple: an occupant's height is 0.

It has none of Sketchbook's markers, so the wheels, the hull, the driver's seat and the
doors are declared in code against node names. A name that is missing throws at spawn.

## Driving

A fourth kind, `winnebago`, on the spawned-vehicle path (`gtaVehicles.ts`), so spawning,
the cap, removal, the HUD and the physics body are the existing ones.

- `createGtaVehicle` takes its metadata from `prepareWinnebagoScene` for this kind and
  from the Sketchbook markers for the other three. The scale became a catalogue field
  (1 for this, 1.7 for gta11's).
- The strut mount became a per-kind figure. The Winnebago's is the rest length less the
  sag, so standing on its springs the hubs are exactly where the model has them and the
  body sits at the model's ride height (0.69 m floor to road).
- `gtaSedanPhysics.ts` takes a `SedanTune`. `SEDAN_TUNE` is the sedan's old literals, so
  the sedan is unchanged; `WINNEBAGO_TUNE` is geared short and steered slow.
- Linear damping is 0.01 for this body where the others have 0.03. Damping is per unit
  of mass: at five tonnes 0.03 is a 2.2 kN brake at 15 m/s, more than fourth gear pulls
  near its top, and the thing stuck at 54 km/h. Measured after: 16.8 m in the first four
  seconds, 19.4 m/s (70 km/h) flat out. The sedan covers over 20 m in the same four.
- The parked brake scales with mass, so five tonnes does not creep down a hill on a
  brake sized for 1250 kg.

## The animations

"Take 001" is a 1.5 s showcase of seven tracks all moving at once. `winnebagoClipParts.ts`
splits it into parts and poses a part at a fraction of its own travel, as a pure function
of that fraction:

- **Steering wheel**: |steer| over full lock. The clip only turns it left, so a right
  turn is the same travel mirrored about rest.
- **Side door**: a sprung 0..1, like the sedan's door, asked open by a walker going
  through it.
- **Three interior doors** (two cupboard doors, one sliding door to the bedroom): each
  opens while the walker stands at it.

A track is matched to its node the way the mixer would, by the name in the track,
because the GLB gives each animated node and its mesh child the same name and
GLTFLoader renames one of them.

The front road wheels have clip tracks too and do not use them. They hang from the
suspension pivots like the sedan's, at the physics steering angle, so they ride their
springs and match what the vehicle is doing. Roll comes from the raycast wheels; the
clip has none.

## Going inside

`winnebagoCabin.ts` is the cabin in the body frame: the floor as a union of rectangles
for the walker's centre, the door and seat spots, and the scripted walks in and out. The
outline was measured off the decoded mesh as a top-down occupancy grid of everything
between 0.25 m and 1 m over the floor.

E at the side door from the road walks the player to it as it opens and up over the
sill. Inside, E at the door steps out and E behind the driver's seat sits down and
drives. E while driving stands up into the cabin again, under 0.5 m/s only (`STOP
FIRST` otherwise), since nobody would be left at the wheel.

**Mode is `'vehicle'` from stepping in to stepping out**, where the spec said `'foot'`.
The on-foot controller has a dozen branches for water, mantling, the ball, teleports and
the parked bus, every one of which would have needed a cabin exception; in vehicle mode
none of them run, a teleport already carries the vehicle and whoever is in it, and
removing the vehicle already has a path for letting its occupant go. The walker's physics
body is out of the world while inside, as a driver's is, and they are placed from the
body's pose after the physics step, so a camper on a slope or shunted carries them.

**The camera needed a cutaway**, where the spec expected the bus saloon's rig to carry
over. The cabin is 2.4 m across, so a boom of any use is outside it, looking at
coachwork. While the cabin is walked (and while sitting down or getting up) the outer
skin, trim and glazing of the body, roof and side door are hidden, and the lining
material is one-sided, so the near wall is not drawn and the camera sees in. The lining
is authored two-sided but 95% of it by area faces the cabin's middle, which is what
makes one-sided safe. Whole again at the wheel and from the road.

## Trade-offs and things left undone

- The hull is one box. The cabin is not hollow to the physics world; nothing can be
  thrown into it and the walker inside is not a body.
- The floor outline is slim: the corridor is 0.7 m between the galley and the wardrobe,
  so the walker's centre has 0.3 m of play. The two cupboards and the wardrobe are not
  enterable, and the strips beside the bed are a line each.
- The seated pose was placed from the mesh (cushion at 0.70 m, hips a little over it) and
  checked in one screenshot, not tuned by eye from several angles.
- Spawned on top of a lamp post the camper is levered over as the solver separates them.
  That is every spawned vehicle's behaviour; this one is eight metres long, so it finds a
  post more often. The spec tries parking spots until one stands level.
- The control legend still reads DRIVE while the cabin is walked. The hint line carries
  what E does there.
- Under the opening bus's lifecycle, a player who enters any spawned vehicle between
  being set down and the bus reaching `waiting` is put back on foot when it does. Found
  here, not introduced here; the spec waits for `waiting`.

## Verification

`rtk` is not installed in this session, so the commands were run without the prefix.

```
pnpm check                                   # lint clean, typecheck clean,
                                             # 217 files, 2625 tests passed, 3 skipped
playwright test --grep @lean                 # 4 passed (2.6 min)
playwright test e2e/winnebago.spec.ts        # 1 passed (9.4 min)
```

The new spec spawns the camper, steps in, walks the corridor until a cupboard door
opens, sits, drives, is refused E while rolling, brakes, stands, and steps out. It was
also how the thing was looked at: its screenshots are what showed the camera outside the
wall before the cutaway, and a camper tipped by a lamp post it had been parked on.

Not run: the full Playwright suite (most of an hour; not asked for).

## Follow-ups

In [`todo/vehicles.md`](../todo/vehicles.md).

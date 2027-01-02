# The old vehicles and player bodies are out

Date: 2026-12-28
Branch: `claude/project-thread-elzb5f` (open)
Worktree: none (in place)

## Scope

"remove the gta sedan, and all old and unused vehicles. and the old player models". Read as what the
90s cars and the four main characters replaced. The helicopter and the airplane stay: nothing
replaces them, and FLY uses one. The Winnebago is the RV's thread's to replace, and the hazmat model
is becoming an enemy in another.

## Vehicles

- The `sedan` kind, `gta/car.glb`, and the fourteen library models that were only in the garage.
  `gtaSedanPhysics.ts` stays: every car drives on that transmission.
- `libraryModelNames` numbered two models of one name, and `fixTrafficMaterial` lit unlit bodies and
  read spec-gloss and transmission: only the removed models needed any of it.
- A room names a car by a number. The numbers of the cars left are what they were (`FIRST_VARIANT`,
  14), so a page still open from before draws the right car.
- A far jump made in the sedan by an older page arrives in one of the street's cars
  (`resumeVehicle`). Saved games hold no vehicle.
- The speed test drove the sedan; it drives the 90s saloon, always that one. Reports from before
  this are not quite comparable.
- The CRT television stood beside the sedan, so it stands nowhere now. The set itself
  (`crtTelevision.ts`, its model and clip) is kept for the RV.

## Bodies

- Boxman, Diver, Hoodie, Old man, Leather jacket, Janitor, T-shirt and Dude, their pictures, and the
  "Others" row of the chooser. Settings that name one get the default, Maja; so does a peer's.
- The boxman's file is what `rig-characters.mjs` bakes the skeleton and clips from, so it moved to
  `scripts/assets/boxman.glb`, out of the game. The code keeps calling the body the boxman.

## Trade-offs and things left undone

- The first car, a box built in code that only the garage's "Car" brings, goes in a change of its
  own: it is a player mode of its own all through the runtime.
- The ball and blob forms are switched off by a flag, not old models, and stay.

## Verification

```
tsc: clean. ESLint: 0 errors, 483 warnings.
Vitest: 489 files, 5344 passed, 3 skipped.
@lean: 13 passed (6.3 m).
far-start.spec.ts: 1 passed, after it was changed to open the map from the menu (2027-01-02).
Not run: the full Playwright suite.
```

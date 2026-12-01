# A start screen that asks how to play, and the rest of the rename to onana

Date: 2026-11-06
Branch: `ccr-56f824e8-tg6p9n` (open)
Worktree: none (in place)

## Scope

1. A start screen where the player chooses how to play.
2. Clean the repository.

The requester was offered options for both and did not answer within five minutes, so the
defaults were taken: the start screen offers ride the bus, walk, drive and fly; the clean is
the rest of the snacka → onana rename and the removal of stale clutter.

## 1. The start screen

The opening film already ended in a start screen of one button, WAKE UP. It is now a column
of four (`ui/components/StartScreen.tsx`): WAKE UP (ride the bus, as before), WALK, DRIVE and
FLY. WAKE UP keeps its name, its pulse and its X key because it is the story's way in, and
the e2e helpers (`startFromOpening`) find it by that name.

The other three need the player off the bus, and the only way off was B, which brakes over
the bus's own stopping distance and walks the rider down the aisle: tens of seconds of a
ride the player just said they did not want. So the runtime gained `leaveOpeningRide`,
which retires the bus on the spot the way the lifecycle's `hidden` phase does, and stands
the player at the kerb end of the alight walk the rider would have taken from there
(`planAlightRoute` → `sampleAlightRoute(route, 1)`), so they are on the pavement rather than
in the lane. It only acts while the film holds: once the player is in the cabin, getting
off is B's job, and an instant exit there would skip the stop the world is built around.
The hold is set to released before the camera moves, so no later X finds a hold to end.

DRIVE and FLY then call `boardNewVehicle`, which parks a sedan or helicopter through the
ordinary spawn and puts the player through E's own entry. The player is set down at the
driver's entrance rather than walked to it: the spawn point is several metres ahead (5.5 m
for the sedan) and outside the 2.4 m door reach, and a walk there could be blocked by the
kerb furniture the player was just placed beside. Being the same entry as E, it is the same
animation and leaves the same state.

With the bus gone, the old problem `gta-vehicle-interaction.spec.ts` works around (a sedan
spawned against the bus's flank, its exit refused) cannot arise here.

## 2. The clean

- `snacka` → `onana` in code comments, `package.json`, `wrangler.jsonc`'s comments and URL,
  `index.html` (whose title read `onada`, taken as a typo for onana), the manifest, the 404
  page, the doctor's banner, the service worker's cache name, and the docs. The session logs
  are left as written: they record what the project was called at the time. The GitHub
  repository is still `12ants/snacka`.
- The service worker's cache is now `onana-shell-v1`. Its activate step deletes every other
  cache, so a returning player's browser drops the old shell and refetches it once.
- `docs/superpowers/plans/2026-10-31-gta-vehicle-integration.md` removed: all fifteen of its
  steps were checked off and the work is described in PROGRESS. Its design spec stays.
- The local `test-results/` (2.1 MB, already ignored) deleted.

## Trade-offs and things left undone

- The choices still wait 11 s into the film before they appear, as WAKE UP did. That delay
  is the film's design; a player who wants to drive waits for it too.
- WALK, DRIVE and FLY leave the player wherever the film has got to on the route, not at
  the start location. That is where the world is loaded and where the camera is.
- The switched-off blob and ball were left in place; they are kept to be switched back on.

## Verification

See the PR for the counts from `pnpm test:all`.

## Follow-ups

- The Workers Builds check and the live URL follow the Worker's new name,
  `onana.12ants.workers.dev`, once a deploy from `main` has run.

## Later the same day: a cleanup sweep

Asked to "clean up project", with options offered and no answer in five minutes, so the
defaults were taken: a dead-code sweep, a docs tidy and local build output.

- **Dead code.** 242 exports were referenced nowhere outside their own file. All lost their
  `export`; the ten that turned out to be unused inside it too were deleted (tsc's
  unused-local check found them once they were private). Made private rather than left
  exported because an export is a promise someone outside depends on it, and none did.
- **TODO.md.** Eight struck-through items that were wholly done or stale are gone; their
  outcomes are already in PROGRESS or the logs. Struck items that still carry an open
  remainder ("still open", "what is left") stay, since the remainder is the live part.
- **Left alone:** `docs/story/` (the requester's own story notes, not project state),
  PROGRESS (condensing it is a judgement call nobody asked for yet), and the switched-off
  blob, ball and horse code.
- **Local only:** the ignored `dist/` build output was deleted.

Verified in a worktree: `tsc --noEmit` and `eslint .` clean, Vitest 193 files, 2397
passed, 3 skipped.

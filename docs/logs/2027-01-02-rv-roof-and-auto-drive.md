# RV roof guns, tail ladder, auto drive from the cabin

Date: 2027-01-02
Branch: `claude/project-thread-ylnmj4` (open)
Worktree: none (in place)

## Scope

"Make it possible to fire weapons from the roof. Label the interaction buttons inside the RV.
Make it possible to climb up the RV from outside. Make it possible to self drive even if not in
the driver's seat."

## Decisions

- Guns only on the roof. Shots skip the RV's own body. No scope up there.
- The touch button read EXIT for everything aboard; it now names the action (LOCKER, COOK,
  CRAFT, ROOF, DRIVE, TV, STEP OUT), from the runtime's `onAboard`.
- The tail ladder that was already modelled is the way up. Only while the RV stands.
- With auto drive on, the seat can be left at speed and the cabin and roof walked. Walking keys
  do not cancel it, only a seated driver's do. Stepping out or down the tail waits for a stop.

## Verification

Played in software WebGL with a touch viewport: climbed the tail, fired the AK-47 (188 to 182),
started auto drive from the roof and walked it at 45 km/h. Test counts are in the pull request.

## Follow-ups

- Enemies do not aim at height, so they may hit a walker on the roof from the ground.
- Not measured on a phone.

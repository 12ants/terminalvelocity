# Story

Part of the [progress folder](README.md). 

- `src/story/` defines a versioned closed schema for manual, route-progress, near-place,
  and interaction triggers plus flag and dialogue effects. Validation rejects duplicate
  ids, unknown references, invalid progress, blank dialogue, and conflicting phone/GPS
  outcomes before imported or edited data is trusted.
- `src/story/projects/terminalvelocity-opening.json` transcribes the accepted opening premise and
  existing bonfire dialogue. Runtime story consumption is intentionally separate work.
- `src/story/storyRuntime.ts` (item 15): a minimal flag store, added because item 11's
  runtime does not exist yet (only the authoring/validation schema above does). Holds a
  `Set<string>` of set flags, applies `set-flag` effects, evaluates a beat's
  `requiredFlags`, and serializes to a plain string array for reload persistence.
  Deliberately small — not a trigger evaluator, not wired to game state — and should be
  absorbed into a real item 11 runtime once one exists rather than grown alongside it.
- `src/story/projects/stable-quest.json` (item 15): find-stable / take-tranquilizer /
  mount-horse beats, gated through `storyRuntime`'s flags. The tranquilizer is a flag
  (`stable:tranquilizer-taken`) the stable sets, per the backlog's stated fallback, since
  no inventory/carry system exists.
- The first errand is live: on the opening ride the driver has to be heard before the bus lets
  the rider off, and he sends them to Kaknästornet for a GPS (`driver-errand`, flag
  `errand:buy-gps`), with the way there on screen (`leadTo` in `useLookFor.ts`).
- Objectives (2026-12-27, H or the menu's first button; `quests/objectives.ts`) lists what the
  story's flags make current, with a finder for each that has a place. So far two: the driver,
  and the GPS at Kaknästornet, which is picked up there (`gps:found`).

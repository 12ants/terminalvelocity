# First Story Beats Implementation Guide

Source suggestions: `docs/story/suggestions.md` items 7 through 10 and
`docs/story/sidequests.md`.

## Goal

Turn the current premise into the first playable story beats using systems the engine
already has or is close to having: bus ride, phone text, shop/place names, post boxes,
shelters and the bonfire.

## Current state

- Pill starts on a night bus and can get off.
- The phone exists and can become the message/journal surface.
- The bonfire pills can speak one-way lines.
- Named shops, amenities, bus shelters and post boxes exist in the rendered world.
- There is no inventory, branching dialogue, economy, interiors, combat or persistent
  story flag store yet.

## Content rules

- Story progression stays optional. Ignoring a clue must leave the game playable.
- The phone and GPS are alternatives, not a strict upgrade chain.
- Early sidequests should use exterior world objects. Do not require interiors or moving
  NPCs.
- Flags must be named before prose depends on them.
- Use real place labels when available, but provide authored fallback copy.

## Files

- Create `docs/story/progression.md`
- Create `docs/story/opening-beats.md`
- Create `docs/story/phone-and-gps.md`
- Modify `docs/story/sidequests.md`
- Later implementation will likely touch:
  - `src/game/quests/phone.ts`
  - `openingRideContent.ts` (planned)
  - `journal.ts` (planned)
  - `authoredPlaces.ts` (planned)

## Implementation steps

1. Write `docs/story/progression.md` first.

   Start with this closed flag list:

   - `opening:read-first-message`
   - `opening:left-bus`
   - `bonfire:met`
   - `bonfire:kept-phone`
   - `bonfire:took-gps`
   - `errand:condolence-letter-found`
   - `errand:condolence-letter-posted`
   - `errand:groceries-bought`
   - `procrastination:started`
   - `procrastination:done`

   State that content may not invent a new flag without adding it to this file.

2. Write the opening beat sequence.

   `docs/story/opening-beats.md` should define three beats:

   - first phone message before or during the opening ride
   - bus destination contradiction
   - permission to get off early

   Each beat needs trigger, text, required flag state and resulting flag state. Use route
   progress rather than wall-clock time for bus triggers.

3. Define the phone/GPS trade.

   `docs/story/phone-and-gps.md` should make both choices viable:

   - keep phone: messages, torch, less precise direction
   - take GPS: cleaner bearing, fewer messages, less personal history

   The bonfire scene should set exactly one of `bonfire:kept-phone` or
   `bonfire:took-gps`. Do not let both be true.

4. Convert sidequest notes into a flag-backed chain.

   Keep the funeral/procrastination thread mundane:

   - find or receive condolence letter
   - inspect a post box
   - delay through one bus/shelter/shop action
   - optionally post the letter

   Finishing the procrastination chain changes later text only. It must not block the
   funeral thread or the main search.

5. Add implementation references after the systems exist.

   When the route journal, authored places and opening ride contract guides have been
   implemented, link each beat to the exact content id or event id. Until then, keep the
   story docs system-facing but not code-facing.

## Tests for later runtime work

- progression flags cannot contain duplicates
- phone/GPS state cannot have both mutually exclusive flags
- opening beats are sorted by route progress
- every beat that sets a flag references a flag listed in `progression.md`

These can start as a docs validation test if the story files use a simple Markdown table
or YAML front matter. Avoid ad hoc prose parsing if the format grows.

## Acceptance criteria

- `docs/story/progression.md` exists and names the first story flags.
- Opening bus clues, phone/GPS trade and funeral/procrastination sidequest are described
  as optional, flag-backed beats.
- The docs do not require inventory, interiors, economy, enemies or moving NPCs.
- Accepted runtime work can be planned from the story docs without inventing new flags.

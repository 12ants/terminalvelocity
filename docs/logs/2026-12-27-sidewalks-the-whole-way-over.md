# A bridge has a sidewalk the whole way over, beside its lanes

Date: 2026-12-27
Branch: `claude/project-thread-pmav01` (open)
Worktree: none (in place)

## Scope

leonel: "make them look cleaner and smoother for the sidewalks, don't start a bridge with sidewalks
if they're not going to follow the whole bridge".

## What was wrong

Both sides of every bridge at the 40 survey places were followed from end to end. Of 153 sides
with any sidewalk, 100 had a stop in them. There were five reasons:

- A street's deck that runs on as a trunk road or a slip road had a sidewalk as far as the street
  went, and it began and ended square in the air (Tegelbacken, Gullmarsplan, Stadshuset).
- The sidewalk was the outer 1.6 m of the lanes. So the street's kerb had to come in by that at the
  foot of each ramp, and the sidewalk began 6 to 15 m late, at a slant or as a stub of stone.
- Any deck within 12 m took it away: the tram's at Hammarby cost the street 55 m.
- Where a road splits into its two one-way halves, each half cut the other's outer sidewalk
  (Gamla stan).
- Beside a hole in a deck there was none, as a hole was taken for the median of a divided road. The
  street through the loops of ramps by Stadshuset lost 75 m in the middle of its bridge.

## The rules

They are in [the table](../progress/road-rules.md). A deck that only leads on to a road nobody walks
along has none. The sidewalk lies beside the lanes, 2 m wide, and the deck is wider for it. That made
the wedges that closed the street's kerbs in (`deckKerbs.ts`, the `narrow` layer) needless, and they
are gone.

The first version still let a sidewalk begin at a slant beside the street's own pavement, and the
railing followed the slant across the way in. The pictures of Hötorget and Gullmarsplan showed it.
It begins square there now, and that edge has no railing.

A hole in a deck counts as a median only between the two halves of a one-way road.

A bend between two decks left a dark slot across the sidewalk (Järla, -1436, 200). Each deck lays
half of the wedge.

## Left

- 93 of 151 sides still have a stop. The ones of 10 m and more were looked at from above: they are
  the mouths of joining roads and the inner side of divided roads. Most of the others are 3 to 7 m
  at a junction's corner.
- A one-lane ramp's sidewalk at the start (39, -367) begins only where the road beside it has parted.

## Verification

`pnpm lint` (0 errors), `pnpm typecheck`, Vitest (5,107 passed, 3 skipped, 459 files) and `@lean`
(12 passed). `scripts/road-survey.mjs` at 40 places: 128 jolts (127 before), 0 steps, 52 bumps
(52), 146 leans (145), 34 ledges (34). The full Playwright suite was not run. Not timed on a phone.

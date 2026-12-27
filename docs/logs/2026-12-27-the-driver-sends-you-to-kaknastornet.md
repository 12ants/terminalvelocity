# The driver sends you to Kaknästornet

Date: 2026-12-27
Branch: `claude/project-thread-wpz98e` (open)
Worktree: none (in place)

## Scope

"start to craft the story: the player must talk to the bus driver before exiting the bus and he
gives tells the player to go to kaknästornet to buy a gps. then the search info appears for that
location"

## Nobody gets off before the talk

Only on the opening ride. A ride planned from the map, and the debug board's, let the rider off as
before (`DriverErrand` in `busDriver.ts`: `none`, `due`, `told`).

While the errand is `due`:

- B is refused with "Talk to the driver first.", and GET OFF does not come up on the door.
- The hint reads TALK TO THE DRIVER in place of PRESS B TO GET OFF. It is not one of the key
  legend's hints, so it shows with the HUD hidden too, which is the default.
- The bus stops at the end of its route and stands with the door shut. The end of the route has to
  count as a stop (`waitsAtRouteEnd`): the bus otherwise keeps its creep speed there, and the wheels
  would turn under a bus with no road left. It also waits out a conversation already open, which
  pulling in would cut off in the middle of the question.

The film's MAP and loaded saves still leave the bus at once: those players chose not to ride.

## The errand comes before the question

The driver's four lines and yes or no were written by leonel and are kept. The errand is a page
of its own before them, moved on from with a tap, Enter, Space or E. Moving on is what counts as
having heard it; Escape is walking away, and the bus still holds the rider. The answer does not
matter to the errand: "no" rides on, and B gets off from then on.

## The way there

`leadTo` in `useLookFor` shows one named place through what Look for already has: the bar at the top
and the tag that holds to the edge of the screen. Its coordinates are fixed (`KAKNASTORNET` in
`lookFor.ts`, from OpenStreetMap) rather than searched, so it shows at once and with no tiles read.
Looking for something else, or the bar's cross, ends it. A loaded game with the errand set shows it
again. The errand is also a beat in `terminalvelocity-opening.json`, so it stands in the phone's notes.

## Trade-offs and things left undone

- There is no GPS to buy at the tower yet, and nothing notices the player arriving.
- A game autosaved aboard and loaded resumes on foot, as before, without the errand.

## Verification

```
pnpm check                      # 467 files, 5173 tests passed, 3 skipped; lint 0 errors
playwright test --grep @lean    # 12 passed, before the last merge of main (new bus, night enemies)
```

Ridden from NEW GAME in a production build: B refused after the wake-up, the bus standing at the
end of its route with the talk due, the errand and its bar and tag, "yes", and on foot beside the
road with Kaknästornet 1.2 km off. The talk and getting off again on the new bus after that merge.

## Follow-ups

- The shop at Kaknästornet, the GPS as an item, and what it does (`docs/todo/play.md`).

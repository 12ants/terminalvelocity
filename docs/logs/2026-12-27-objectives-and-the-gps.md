# Objectives, and a GPS that shows the way

Date: 2026-12-27
Branch: `claude/project-thread-wpz98e` (open)
Worktree: none (in place)

## Scope

"wait 10 seconds before prompting "talk to driver". create a new menu button called objectives where
you can read and choose current objectives and activate their finders. create a gettable gps that
displayes a stylized small map on the hud and can be set to guide player to locations."

## Ten seconds

Counted from when the rider is on their feet and can walk, on the animation clock, not from WAKE UP:
standing up takes seconds of its own. Until then there is no hint at all. The door still refuses, and
the driver's own TALK button still shows beside him, so nobody has to wait.

## Objectives

`game/quests/objectives.ts` reads the list off the story's flags, so nothing new is saved but
`opening:boarded`. An objective with a place has a finder, which is `leadTo` in `useLookFor`: one
finder at a time, whoever turned it on. H, or the first button in the menu. The phone on Sergels torg
is not listed: it is meant to be stumbled on.

## The GPS

- It lies in front of the tower's entrance (`gpsPickup.ts`), over the same glow as the phone; the two
  share `pickupModel.ts`. It can be found before the driver has said a word. It is free: there is no
  money in the game.
- `gps:found` is a story flag, as the phone's is, so a saved game keeps it.
- The screen (`game/gps/gpsScreen.ts`) is a 72 pixel 2D canvas, ten frames a second, not a second
  render of the world. The streets go once to a sheet twice as wide, which is only turned and slid
  until the player nears its edge. React renders the empty device and nothing after that.
- It leads to whatever Look for leads to: an objective, a type of place, or a point chosen on the map
  from its own menu (Y, or a press on it). The way along the streets is found by `useGpsRoute` within
  8 km, and found again 60 m off it, at most every ten seconds. Farther than that it points straight.

## Found on the way

- Kaknästornet's own drive joins no other street in the map data, so there was no route from the very
  place the GPS lies. `findRouteAcrossGaps` starts from the nearest street that leads anywhere. Only
  the GPS uses it: a bus would have to drive there over the grass.
- A loaded game showed the finder's bar but no tag over the tower. The targets are set by the first
  effects, before there is a runtime; it is now told of them when it is made.
- The finder's tag stood under the GPS when the place was to the left. Tags now stand beside it.

- The browser tests take the page's one canvas for the world's. The GPS is in the page only while it
  is on screen, so there is still one until the player has it.

## Trade-offs

- Finding a way takes about 0.1 s of the main thread for 3.5 km on a desktop, more on a phone: one
  dropped moment when a goal is set. The auto drive pays the same.
- The menu's first button is now Objectives, so the others moved one place.

## Verification

- `pnpm check`'s parts, with main's boats and landmarks merged in: lint 0 errors, types clean, Vitest
  476 files, 5252 passed, 3 skipped. After the last change only the tests it touches were run again
  (387 passed). The `@lean` Playwright slice: 13 passed.
- The production build in a browser: the hint came 10.1 s after the rider was up. A saved game at the
  tower, at 1280x720 and as a Pixel 7: walked onto the GPS, chose Sergels torg on the map, and the
  way showed in amber, 3.8 km.
- Not tried on a real phone.

## Follow-ups

- A shop and money, if the GPS is to be bought.
- An objective after the GPS.
- The route search in a worker.

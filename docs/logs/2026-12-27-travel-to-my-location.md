# Travel to my location

Date: 2026-12-27
Branch: `claude/project-thread-ss494f` (merged to `main`)
Worktree: none (in place)

## Scope

"add a "travel to my location" function, accessible by url/me or a button". And two things seen
when the first links went live (`2026-12-27-links-that-start-the-game.md`).

## Where the player is (`src/game/myLocation.ts`)

The browser's geolocation: a satellite fix first, and after 12 s without one the network's
guess, since a phone indoors may never get the first. A refusal is final and says where to change
it. The position goes nowhere but into the game's own place: not into the address, and to no
service but the map's, as the tiles around it.

- `/me` leaves it as a resume and reloads, like a place's name does.
- The button (`mylocation` in `quickMenu.ts`, so it can also stand on screen) follows the map's
  rules: refused on the bus, a reload past 50 km with the vehicle along. The mode and the vehicle
  are read after the answer, because the browser's question can be up for as long as it likes.

In a multiplayer room the others see the player there, as they do anywhere.

## From the first links going live

- `/tokyo/` was a 404: Vercel's pattern does not take a closing slash, so it has a second one.
- Nominatim answered some requests from the sandbox with an error that was gone on asking again,
  so a failed search is made once more after 1.5 s.

## Verification

```
eslint, tsc       # clean (no errors)
vitest            # 461 files, 5139 tests: 5135 passed, 3 skipped; threeWorld's "clamps
                  # nearLodRadius" ran past its 5 s beside a browser and passed alone
start-links.spec  # /me and the button, 1 passed, with a made-up position
```

## Follow-ups

- `clamps nearLodRadius` takes 4 to 8 s here against a limit of 5: it fails on a busy machine.

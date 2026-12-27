# Links that start the game

Date: 2026-12-27
Branch: `claude/project-thread-ss494f` (merged to `main`)
Worktree: none (in place)

## Scope

"implement url specific modes like url/new starts a new game with the default settings and
url/place starts you at the location guessed by nominatim. url/test starts the automated test."
"place" is read as any place's name, `/tokyo`, not the word itself.

## Reading the address (`src/game/startLink.ts`, `src/main.tsx`)

- **A link is used once.** The address goes back to the game's own as soon as the link has
  started something. Left there, a reload (or a phone reloading a tab it had put away) would
  erase the new game, run the test again, or undo a far jump or a loaded save, both of which
  reload the page.
- `/new` erases the progress and the settings before the app reads them, and presses NEW GAME by
  itself: no title and no character picker. The save slots and the autosave stay, as with NEW
  GAME. The erased settings are gone for good, which is what "the default settings" was taken to
  mean.
- A place and `/test` leave a resume and reload, as a far jump does. The origin is read from the
  resume when the modules load (`worldOrigin.ts`), before there is an answer from Nominatim, so
  it takes a second page. The first one builds no world, and the start area is not preloaded for
  it (`startPreloadScript`).
- A speed test from a link left no game, so its way back is the title: `readSpeedTestRun` gives
  `{ back: null }` for it.
- A room in the query goes along to a place only. The intro and the test are played alone.

## The search (`src/game/placeLookup.ts`)

Nominatim's first answer is taken as it is, with no pull towards Stockholm. Its policy
(https://operations.osmfoundation.org/policies/nominatim/) allows at most one request a second
for the whole game, asks for credit, and forbids asking as one types. So: one request per link
opened, `force-cache`, no automatic retry, and the credit on the page that searches. Players ask
from their own browser rather than through a proxy with a cache, which would be the next step if
the links are used a lot.

## Vercel

`vercel.json` had no rewrites on purpose: a missing tile must be a 404. The one added takes only
a single name without a dot, so `/worldcache/...` and missing files are as before. "St. Moritz"
has to be written without its dot. GitHub Pages has no rewrites, so the links do not work there.

## Verification

```
eslint, tsc       # clean (no errors)
vitest            # 461 files, 5134 tests: 5130 passed, 3 skipped; 1 timed out with three jobs at
                  # once (threeWorld, clamps nearLodRadius) and passed alone
playwright @lean  # 12 passed
start-links.spec  # 3 passed, with Nominatim's answer stubbed
```

Nominatim itself was asked by hand: Slussen and New York came back right; two other requests
were answered with a server error, which is what "Try again" is for.

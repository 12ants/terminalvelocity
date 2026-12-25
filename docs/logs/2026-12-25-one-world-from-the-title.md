# One world from the title on

Date: 2026-12-25
Branch: `claude/project-thread-fsymgo`
Worktree: none (in place)

## Scope

"make sure the game utilizes the world that is loaded under the intro menu, both for
multiplayer and new game mode".

## One start

NEW GAME's bus left from Isbladskärret, 844 m east of where the title stood, and the page was
reloaded to build that world. A road trip already played in the title's world. Now the title,
rooms and the bus share `START_PLACE`, and `OPENING_RIDE.from` is that very object.

- The bus could not leave from the old title place: the ride was 1.1 km and the horse came out
  on the wrong side of the bus.
- The title could have moved to Isbladskärret, but that has 7 buildings within 200 m and 42
  within 450 m, and the start was asked to be sparse. A point 450 m along the same ride has 4
  and 25, and keeps the ride's end as it was. The ride is 1.6 km instead of 2.1.
- Of the verges there, this one is clear of trees near the camera, which is the title's
  backdrop. The first one picked had two crowns filling the view.

## No reload

- `startOpeningRide` boards in the running world. Pressed before the first world is up, it is
  remembered (`openingRideAsked`) and the ride boards as that load ends.
- The bus's route is found behind the title once its world stands, and a failed one is asked for
  again on the press.
- The screen stays black until `onOpeningReady`: the bus, the rider and the street round them
  are in. A boarding slower than the black's hold shows the loading curtain.
- Over a save, the reload used to be what forgot it. `eraseProgress` in App and
  `resetProgress` in the runtime now empty the story, inbox, stamina, collected items, places
  and inventory in the page. Anything new that is saved as progress has to be added there.
- Gone with the reload: the straight-to-intro flag, the second precomputed area and its
  surfaces, and the download of them behind the title (some 2 MB).

## Trade-offs and things left undone

- The ride is about 40 seconds shorter.
- Road trips start some 750 m south-east of where they did.
- The junk-SMS clock runs from the page's load, so time spent on the title counts.

## Verification

In the production build under software WebGL: boarded 5 s after the press, where the reload
meant building a world again (about 20 s there). No page load and no request for a world area
after the press, for NEW GAME, NEW GAME over a save, and joining a room.

```
pnpm lint        # 0 errors
pnpm typecheck   # clean
pnpm test        # 429 files, 4806 passed, 3 skipped
playwright @lean, plus the bus and start-screen specs   # 18 passed
```

## Follow-ups

None.

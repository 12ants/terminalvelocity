# Four main characters to choose from

Date: 2026-12-26
Branch: `claude/project-thread-2qoybh` (merged to `main`)
Worktree: none (in place)

## Scope

"Create a few main characters to choose from." There were eight bodies already, listed by
name three presses into the game menu, none of them anybody. Read as: a handful of people of
the game's own, chosen before a new game starts.

## The people

Maja (bike courier), Elias (mechanic), Signe (retired map maker) and Amir (night radio host).
They differ in looks only: no stats, no lines of dialogue.

`scripts/lib/mainCharacters.mjs` holds each as numbers and paint, `characterBody.mjs` lofts the
mesh (about 2,400 to 2,700 triangles), and `build-main-characters.mjs` writes a GLB skinned to bones with
the boxman's names. `rig-characters.mjs` then bakes his skeleton and 34 clips onto it like
any other body, from `--source`. Built rather than downloaded, so there is no licence to keep
and a coat can be recoloured by a number.

- Paint is a function of the angle round the body and the height in metres, not of the pixel,
  so a pocket stays put when the sheet's layout changes.
- `grade` fades every colour by a fifth: straight dyes stood out against the worn city.
- A coat's skirt goes with the thigh on its side (`weighSkirt`). At a lesser weight the
  thighs came through it sitting down.
- The bun sits low: a body is scaled to 1.75 m by its highest point, so a high one would have
  shrunk her.

## Choosing

NEW GAME opens "Choose your character" (`CharacterPicker.tsx`) with START under it; the ride
begins, and saved progress is erased, only on START. Others unfolds the eight older bodies.
MULTIPLAYER has a Character row, and the game menu's Character section shows the same pictures.

The pictures are stills (`scripts/photograph-characters.mjs`, 8 to 11 KB each): a live model
would be a second WebGL canvas over a world that is still loading, on a phone.

The default is Maja, was the diver. A saved choice is kept, but NEW GAME opens on Maja when
the saved one is not a main character, since its row is folded away.

## In a room

Each state carries the sender's body (`PeerState.b`); an unknown one is dropped and the default
drawn. The body is loaded at the first state rather than on joining, which would have fetched
the default only to throw it away.

## Trade-offs and things left undone

- Hands are mittens and the faces do not move, as on every other body here.
- Everyone is 1.75 m tall (see `docs/todo/player-forms.md`).
- Sitting, the front of Maja's and Signe's coats stands up off the thighs a little.
- Seeing each other's characters was tested with fake peers, not in a live room.

## Verification

Built game in headless Chromium: the chooser on a Pixel 7 upright and on its side, Signe
aboard the opening bus, Maja on foot and on a horse.

```
pnpm check                       # 0 errors; 435 files, 4,880 passed, 3 skipped
playwright --grep @lean          # 12 passed
start-screen "only NEW GAME ..." # fails on an areas/manifest.json request, on main as well
```

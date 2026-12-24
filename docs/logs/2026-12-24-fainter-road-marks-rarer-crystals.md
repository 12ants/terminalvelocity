# Fainter road marks, rarer stamina crystals

Date: 2026-12-24
Branch: `claude/project-thread-ps4q5f` (open)
Worktree: none (in place)

## Scope

Leonel: "make stamina upgrades extremely rare and make road gravel, dirt and tire marks very
subtle and a bit random".

## Road marks (`roads/roadStyle.ts`, the shader alone)

| | At its strongest, before | After |
| --- | --- | --- |
| Gravel along an edge | 0.9 | 0.34 |
| Dirt against a kerb | 0.5 | 0.18 |
| Wheel tracks | 0.2 | 0.09 |
| Kerb grime on a ribbon | a quarter darker | a tenth |

All of them are also scaled by `leftHere`, a slow noise over the ground that is 0 along much of
a street, so they come and go. The tracks wander up to 15 cm from side to side.

`UNPAINTED_WEAR`, what the flat road surface gives up to match the ribbons' grime, went down
with it (0.032 to 0.005), or every bridge end would show a step in grey.

The sloping side of a low deck wore the verge's pale gravel at full strength, the most visible
gravel of all once the rest was faint. It is a duller earth now.

## Stamina crystals (`player/staminaItems.ts`)

`ITEM_CELL_CHANCE` 0.4 to 0.004: 1.7 to a square kilometre instead of 174. The square size
stays, since saves know an item by its square, and the draw is the same, so the ones left are
among those that were there. What a save has collected and its maximum are kept. Drinks and
food refill stamina as before.

## Trade-offs and things left undone

- Six crystals reach the maximum's cap, which is now a long hunt with nothing pointing to one.
- With less gravel over it, the asphalt's edge against the grass is a sharper line again.

## Verification

```
eslint           # 0 errors
tsc --noEmit     # clean
vitest run       # 4428 passed, 3 skipped, with main merged
playwright @lean # 11 passed, before the last merge of main (#138)
```

Photographed at Vikdal and Folkungagatan, at 13:00 and 23:00. Not measured on a phone; no
geometry changed.

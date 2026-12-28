# Hazmat men at night

Date: 2026-12-28
Branch: `claude/project-thread-wsfkkn` (merged to `main`)
Worktree: none (in place)

## Scope

leonel: "make the hazmat model a new enemy". The model, `assets/models/props/hazmat.glb`, was used
by nothing and was never one of the player's looks.

## What he does

Chosen here, not asked for: at most three at night, with Enemies on, on the ground the zombies share
(industry, railways, hospitals, quarries, building sites) but not among graves. He walks his round
and stands looking about as the wolf does (`nightMinds.ts` runs both on the same rules, with their
own numbers), until the walker is within 17 m or hurts him. Then he comes on at 3.6 m/s, faster than
a walk and slower than a run, and unlike the stalker and the wolf does not back off after a blow; he
gives up at 38 m. 120 hit points, 18 a blow. One breath through the mask is heard as he sets off. By
day he walks away.

## How he is drawn

The file has no bones. Its corners are shared out to the zombies' ten joints by where they are, and
its triangles kept whole, so one that spans a joint stretches instead of opening a gap
(`hazmatShape.ts`). He then goes in the night's one mesh: no draw of his own, no skinning.

- The file is fetched when the first one is up. Until then, or if it never comes, he is drawn as one
  of the dead, since an enemy that hits and cannot be seen is worse.
- The mesh is made before the file is read, so it keeps room for six (`HAZMAT_ROOM`); a bigger model
  is refused with an error that says so.
- The night's material draws both sides. The file winds many of its faces inwards and has open cuffs;
  culled, he had holes at the armpit and seat and hollow gloves.
- The lenses are the night's unlit eyes, as the others have.

## Trade-offs and things left undone

- 1,811 corners a man, several times a zombie's, turned on the CPU each frame. Not measured on a phone.
- He throws and carries nothing.

## Verification

In the running game at 23:00: one up within 3 s at Södersjukhuset (18.0555, 59.3095), and one among
three zombies within 9 s at Tomteboda's rails (18.0165, 59.3470). One put down 9 m ahead came and
took the walker from 100 to 28.

```
pnpm check           # 0 errors, 482 warnings; tsc clean; 485 files, 5332 passed, 3 skipped, with main merged in
playwright @lean     # 13 passed
```

## Follow-ups

Mirrored in `docs/todo/combat.md`.

# Gutters over the bridges

Date: 2026-12-24
Branch: `claude/project-thread-pmav01` (merged to `main`, PR 140)
Worktree: none (in place)

## Scope

Roads and bridges that read as one: a street lost the dirt along its kerbs at every abutment, and
the ramp at Sickla had 2 m of its edge with no railing.

## Gutters

On the ground a gutter follows the outline of the carriageway (`roadEdges.ts`). A deck is not in
that outline. By the time paint is laid, though, its kerbs and railings have been placed, openings
and joints and all, so `deckEdges.ts` runs the gutter along those: the kerb where there is a
sidewalk, the foot of the parapet where there is none. It is the same strip in the same shader, so
whatever the ground's gutter looks like, the bridge's does.

- Which side of a kerb is the road cannot be read off the direction of its face, which goes either
  way. It is told by where the kerb stone reaches, into the paving.
- Heights are the deck's own under the strip, and a point is left out only where the strip stays
  within 1 cm of the deck without it. More, and it was under the asphalt on a hump.

## The railing at Sickla

Where a deck is cut in two, a railing's foot near the joint is allowed to stand though the next
deck begins there. That held within 0.5 m of the joint. In a bend the next deck's round end laps a
metre back over this one, and the railing stopped where that began. It holds within 1.5 m now.
Wherever the next deck lies all round the foot it is still an opening.

## Trade-offs and things left undone

- Just under a metre is still open at Sickla, on the other deck's side of the joint, where a piece
  shorter than half a metre is left out.

## Verification

At 40 places as played: 278 087 m of railing before, 278 131 m after, and the same 5.8 m of it
standing in a road. Deck gutters lie 0 to 2 cm over their decks at Hornstull and Gullmarsplan, and
are 3% of the triangles of the edges on the ground. Photographed by day and by night.

```
pnpm check       # 0 errors, 387 files, 4432 passed, 3 skipped
playwright @lean # 11 passed
```

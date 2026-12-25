# Forest trees never dissolve

**Asked:** "make sure they don't dissolve and nothing is replacing it, also make the dark
ground beneath the trees smaller and more subtle"

## What was wrong

A wood's trees were already one model near and far, but still two sets dithered into each
other by distance alone. The far set stepped aside at the edge whether or not the near one
had arrived, and the near one is built a cell at a time: a player who outran it, or walked
in where a tree had given way to a lamp, saw trees dissolve with nothing in their place.
Trees also started shrinking away at 140 m, inside where the near set can reach.

## What changed

- Each tree has a key, from where it was planted (`treeKey`). The far set leaves out a tree
  only when the near set is drawing that very one, so a wood's tree is drawn exactly once at
  every distance and has no dither at all.
- A tree outside a wood still changes from a simple model to a detailed one and dissolves
  between the two, but only once its detailed model is there.
- Trees taken out for lamps and benches are left out of the far set too.
- A wood is whole as far out as the near set can reach, whatever the view distance setting.
- Bushes and root shade grow up out of the ground at the edge instead of dithering in.
- Root shade: about half as wide and half as dark. The forest floor is also lighter
  (`CANOPY_SHADE` 0.8 to 0.88).

## Checked

Camera held on a wood in Nacka while the player walked up to it from 150 m: before, trees
were shrunken at first and grew; after, the trees are the same in every picture.
Unit tests cover "drawn once, before and after the near trees come".

`tsc` clean, ESLint 0 errors, Vitest 4,849 passed and 3 skipped, Playwright `@lean` 12 passed.
The full Playwright suite was not run.

## Left

Past the near set's reach (50 m beyond the props' edge) far woods are still thinned, trees
shrinking into the ground with distance. Not looked at on a phone.

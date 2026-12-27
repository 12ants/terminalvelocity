# Landmarks can be inspected, searched for and seen whole

Date: 2026-12-27
Branch: `claude/project-thread-qni2p8`
Worktree: none (in place)

## Scope

"make the inspector able to get landmark info and make landmarks searchable. try to flatten
the ground around landmarks so the whole model is visible." The boats asked for in the same
message are another thread's.

## One written list of landmarks

`src/world/landmarks/landmarkPlaces.ts` lists 113 landmarks of greater Stockholm: name, kind,
middle, size, a street point beside it, and year and architect where known. It is written down
because the models carry no name, and arrive only round the player and after the ground is
laid. The search needs all of them, and the ground needs them first. It holds no model data.

All 113 match a loaded model by its middle, within 25 m or 0.3 of the shorter side; the share
is for Stockholmsmässan, whose modelled halls lie 91 m from the middle of the fair.

## Inspector

Each landmark carries a record, so it lights up as one thing and says its kind, street, year,
architect, height and other names. One that is not on the list, as in another city, is named
from the map's places inside its footprint.

## Search

"Look for" has a landmark type and a search field, which ignores case and accents and also
matches other names ("Globen"). The same field is on the teleport map, and goes to the street
point rather than into the model. Outside greater Stockholm the type lists the map's sights.

## Level ground

A model stands at the lowest ground under it, so on a slope the hill covered its uphill side.
`landmarkGround.ts` levels the elevation nodes under each landmark and eases out over 30 m.

- It runs after the street tiers. Before them it left churches up to 11 m over their streets
  and raised the leaning road stretches from 32 to 165.
- The settling sweeps that follow average each pad again, or they tilt it back.
- Baked grounds (`scripts/prefetch-world.mjs`), the worker and the main thread all do it.

Range of ground height under the 114 models, default 64 m grid:

| | Before | After |
|---|---|---|
| Median | 0.96 m | 0 m |
| Over 1 m | 55 | 1 |
| Over 0.1 m | 109 | 4 |

The one over 1 m is Katarinahissen, left alone on purpose: it stands against a 25 m cliff, and
levelling that bent the roads at Slussen. Af Chapman is a ship and floats at the water surface.

## Trade-offs and things left undone

- Roads at four central places (Slussen, Skeppsbron, Medborgarplatsen, Gamla stan) lean over
  1257 m instead of 1309 m, but have more short bends: 28 jolts instead of 12, 33 leaning
  stretches instead of 20. Ten other places were measured on the version before
  Katarinahissen was exempted, and were about as before.
- The default grid has 64 m cells, so the slope beside a landmark can be steeper than in life.
- Only greater Stockholm is levelled.
- One model, two thin towers at 18.07580, 59.32429, could not be identified and is not listed.
- Some well known years and architects were filled in by hand and not looked up.

## Verification

```
pnpm check                  # 470 files, 5227 tests passed, 3 skipped; lint 0 errors
playwright --grep @lean     # 12 of 13 specs passed, as two shards; the boats one is below
prefetch-world --offline    # 6 areas and 18 grounds written
```

The boats spec failed there and in 1 of 4 reruns, and passed 4 of 4 on `main`. Traced on both,
the boat makes the same short hop of about 2 m when it is put astern, so the spec fails
whenever its one reading of the height falls within the hop. Not caused by the level ground.

Looked at in the built game with software WebGL: Katarina kyrka and Naturhistoriska
riksmuseet before and after, the inspector, "Look for" and the teleport map at 1280x720 and
390x844.

## Follow-ups

- Level the ground in other cities, which needs the footprints before the ground is laid.

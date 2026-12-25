# Road edges in the ground's colour

Date: 2026-12-25
Branch: `claude/project-thread-ps4q5f` (open)
Worktree: none (in place)

## Scope

"make roads without sidewalks, blend in smoother with the grass", the evening after the forest
roads. Read as every paved road with no pavement, in town as well as in the woods. The grass that
crept over their edges was one colour for the whole region: a dark fringe by day beside pale
ground, and a pale line along the whole road by night.

## The ground's own colour

The strip along an edge now reads the build's map of the ground (`groundLook` in
`surfacePattern.ts`, off `groundBlend.ts`), at the same place and with the same patches as the
ground beside it. So it can cover the asphalt's edge wholly, and that clean line is gone: it
thickens over some 0.7 m, more in some places than others.

It is lit and wetted as ground too: none of the night's flat fill, half of a lamp's pool, no shine
in rain. Lit as the road, the same colour drew the pale line at night. The grass between a gravel
road's ruts takes the same colour and light.

## Trade-offs and things left undone

- The colour is the open ground's; a pitch or a playground right at a road's edge keeps its own,
  and the strip does not match it.
- The strips end 155 m from the camera, as before, and the clean line is back beyond that.
- Roads look a little narrower. Nothing about driving on them changes.
- Not seen or timed on a phone.

## Verification

Photographed at 13:00 and 23:00 in Nacka and on Djurgarden, and there in rain.

Software WebGL on Djurgarden, old and new in turn: 102.7 and 94.4 ms before, 88.5 and 92.1 after,
no slower within what one build varies by; the same draws and triangles.

```
eslint          # 0 errors, 384 warnings
tsc --noEmit    # clean
vitest run      # 433 files, 4850 passed, 3 skipped (with main merged)
@lean           # 12 passed
```

## Follow-ups

- `docs/todo/rendering.md`: the line past 150 m.

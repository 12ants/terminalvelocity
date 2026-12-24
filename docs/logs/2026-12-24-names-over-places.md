# Names hover over their places

Date: 2026-12-24
Branch: `claude/project-thread-uqmqoq` (open)
Worktree: none (in place)

## Scope

"Improve the area info display so it hovers on the poi that it is showing", on a phone that
runs at about 14 frames a second.

## Tags over the places

- **DOM, not sprites.** The phone's limit is its graphics chip, and automatic quality draws
  the scene at a third of its size there, which would make text in the scene unreadable. A
  tag is a small element moved by transform; its words change only when the rounded distance
  does, and it is measured only then, since measuring forces a layout.
- **Past React.** The runtime used to send the ranked list to App four times a second, a new
  array each time, which rendered App again each time. `onNearby` is gone; the runtime writes
  the tags itself, as it does the floating ENTER button. The bus's strip keeps the old ranking
  and only asks for it while the bus is shown.
- **What gets a tag.** Up to three names on screen, within 160 m (streets 90 m). Streets, bus
  stops, offices and the like rank behind a real place somewhat farther off. A tag already up
  counts as nearer than it is, so two places do not take turns.
- **Overlap.** A tag that would cover a better-ranked one is raised over it on a longer line,
  which passes behind it.
- **The street you are on** stays a line at the top that fades: it has no one spot to be over.

## Trade-offs and things left undone

- Tags show through buildings. The map's points lie inside their buildings, so a
  line-of-sight test would hide nearly every one of them.
- A tag points 4.5 m over the ground, about a shop sign, whatever the building's height.
- Tags are hidden from screen readers, which used to hear the two nearest names.
- As before, they show only with the HUD on, which every session starts without.

## Verification

```
pnpm lint       # 0 errors
pnpm typecheck  # clean
vitest          # 392 files, 4478 tests passed, 3 skipped
@lean specs and nearby-panel.spec.ts  # 12 passed (before the radio was merged in from main)
```

Looked at on Medborgarplatsen in a 392x855 touch window and in Gamla stan at 1280x720, in
software rendering. Not measured on a phone.

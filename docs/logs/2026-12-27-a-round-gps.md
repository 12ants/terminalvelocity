# A round GPS in black and white

Date: 2026-12-27
Branch: `claude/project-thread-wpz98e` (open)
Worktree: none (in place)

## Scope

"the gps should be monochrome and follow the ui style, but it's round and semi transparent."

## What changed

- The dial is a half black circle with the menus' thin border. The canvas holds only the lines, on
  nothing, so what shows through is the page's to decide (`gps.css`).
- One hue in steps for water, paths and streets. The way is told from them by weight and a dark edge,
  since there is no colour to do it. The goal is a ring and the player a solid arrow.
- The lines are drawn at two canvas pixels to one of the page's, smooth like the menus' icons, and no
  longer in blocks like the world.
- The finder buttons, the panels and the GPS lying at Kaknästornet lost their amber too.

## Trade-offs

- The canvas is 264 pixels a side where it was 72. It is still drawn ten times a second, and the
  streets only when the player nears the edge of the sheet, which the round dial makes rarer.
- Over a bright sky the thinnest paths are faint.

## Verification

- Lint 0 errors, types clean, Vitest 479 files, 5284 passed, 3 skipped. The `@lean` Playwright
  slice: 13 passed.
- The production build in a browser at 1280x720 by day and as a Pixel 7 at night, guiding to Sergels
  torg. Not tried on a real phone.

## Follow-ups

- None.

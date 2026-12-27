# A weather and time menu

Date: 2026-12-27
Branch: `claude/project-thread-uyipsj` (merged to `main`)
Worktree: none (in place)

## Scope

A weather and time menu, reached from the quick menu or by tapping the time of day.

## The menu

- `SkyOptions.tsx` holds the rows once: Settings > Game > Sky and the new panel (`SkyPanel`)
  both draw them, so they cannot drift apart. `SwitchRow` left `SettingsPanel.tsx` for that.
- New in both: Morning, Midday, Evening and Night (06, 12, 19, 00), and symbols on the weathers.
  Setting an hour stops the clock there, as the slider always has.
- The clock on screen is a button now, with a dark pill round it so it looks like one. On a phone
  its target reaches past the pill, down and right, away from the fullscreen button.
- The menu's list (`quickMenu.ts`) has `sky`, so it can be put on screen like the others. It is
  not there by default: the clock already is.
- On an upright phone the panel stands 20 px lower than the others, clear of the clock that
  closes it again. Not under 640 px of height, where it would reach the stick.

## Trade-offs and things left undone

- On a phone on its side the panel scrolls some 45 px.
- The panel says what the weather is set to, not what Changing has brought just now.

## Verification

```
pnpm check                              # 0 lint errors, types clean, 449 files, 4990 passed, 3 skipped
playwright --grep "@lean|touch layouts" # 15 passed
```

Opened both ways and used at 1280x720 and as a Pixel 7 both ways up, in Chromium. Not tried on a
real phone, and the whole Playwright suite was not run.

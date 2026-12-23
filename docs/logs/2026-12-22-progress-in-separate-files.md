# Progress is a folder of separate files

Date: 2026-12-22
Branch: `claude/project-thread-a7nhw4` (open)
Worktree: none (in place)

## Scope

"Always write progress to separate files in a folder instead of one big file."

## The split

`docs/PROGRESS.md` was 2,150 lines, and every branch added its entry at the top of the same
section, so parallel branches conflicted there. It is now `docs/progress/`:

- `changes/`, a file per dated entry, named like the log it links. New progress goes here.
- A file per area for the standing summary. Rendering, 577 lines, is four files, and its
  street objects moved to `street-furniture.md`.
- `README.md`, the rule and an index of the areas. It does not list the changes, because a
  shared list would conflict as the old file did.

`docs/logs/` was not enough alone: a log is the reasoning of one session, and the entries
are the short statement of what is different now. The entries keep their wording; only the
date prefix, indentation and relative links changed.

## Trade-offs and things left undone

- There is no `docs/PROGRESS.md` left as a pointer. Older logs name it in plain text and
  are left as history, as was done when `docs/TODO.md` was split.
- A branch that still edits `docs/PROGRESS.md` gets a conflict once: move its entry to a
  file in `changes/` and delete the old file again.

## Verification

```
pnpm check                       # 0 errors, 349 files, 4113 passed, 3 skipped
playwright test --grep @lean     # 11 of 11 passed (9, then the last 2 in a second run)
```

Every line of the old file was checked by script to be in the new folder, and every relative
link in the repository's Markdown resolves except one that was already dead
(`logs/2026-12-15-code-health.md` to `suggestions/code-health.md`).

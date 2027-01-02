# The housefronts put back

Date: 2027-01-02
Branch: `claude/project-thread-3p2npr` (open)
Worktree: none (in place)

## Scope

"Revert all": pull requests 304 (brick, second colours, shutters, curtains, wider wall colours,
more window modules) and 306 (the same, quieter).

## What changed

Both are reverted whole: code, tests and docs. What came after them in the same files stays,
such as Paris's pale walls from the big cities work. Facades are
plaster with the ornament of their period again, and take the wall colours of 2026-12-24.

## Trade-offs and things left undone

- Anyone trying this again: it was asked for, then asked to be subtler, then turned down as a
  whole. Ask what should vary before building it. The code is in the history of 304 and 306.

## Verification

```
eslint           # 0 errors
tsc --noEmit     # clean
vitest run       # 499 files, 5401 passed, 3 skipped
playwright @lean # 13 passed, in two halves (7 and 6)
```

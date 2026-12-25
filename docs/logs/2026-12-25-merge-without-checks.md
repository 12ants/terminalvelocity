# Pull requests merge without waiting for the check

Date: 2026-12-25
Branch: `claude/project-thread-ifuvrf` (merged to `main` in #179)
Worktree: none (in place)

## Scope

"don't run automated check on github before merging".

## What changed

The `merge` job moved out of `check.yml` into `merge.yml` and no longer needs `check`. It
does not bring the branch up to date first either: that was only there to test what lands.
`check.yml` lost its `pull_request` trigger, so drafts are not checked any more.

Check still runs on `main`, after the merge. A merge made with a workflow's token starts no
push run, so the merge job starts it.

## Trade-offs and things left undone

- Two pull requests that pass alone and break together (#85 and #87) reach the live game
  again. The run on `main` shows it afterwards. Vercel does not wait for it.
- A pull request that changes a workflow is still merged by hand.

## Verification

```
merge step against a stubbed gh   # merges, retries, conflict, draft, stale, closed, workflow change
```

No game code changed.

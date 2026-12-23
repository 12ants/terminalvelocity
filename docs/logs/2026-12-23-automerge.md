# Pull requests merge themselves when the check passes

Date: 2026-12-23
Branch: `claude/project-thread-ifuvrf` (merged to `main` in #96)
Worktree: none (in place)

## Scope

"automerge if checks passes in the workflow".

## Why the action that was there never merged

`pascalgn/automerge-action` skipped every pull request ("required label missing:
automerge") and failed every push to `main` ("No open PRs for main", "invalid result!"),
which turned `main` red with all tests passing. It is replaced by a `merge` job that calls
the GitHub API itself. The job is separate so that the token that can write to the
repository is never in the job that runs the pull request's code.

## Testing what lands

The job merges only a branch that contains the newest `main`. Otherwise it merges `main`
into the branch and starts Check on it by `workflow_dispatch`, because a push made with the
workflow's own token starts no run. That run merges it, or goes round again.

## Trade-offs and things left undone

- A merge made with that token starts no push run on `main`. What landed was just tested.
- `main` can move in the second between the comparison and the merge.
- GitHub refuses workflow changes from that token, so such a pull request is merged by hand.
- Only Check counts. A failing Vercel preview does not stop the merge.

## Verification

```
merge step against a stubbed gh   # merges, updates and rechecks, conflict, draft, stale, workflow change
```

On #96 itself the job ran on GitHub and left it alone, as a workflow change. The correction
to this log is the first pull request it has to merge, from a branch one commit behind.

No game code changed; lint, typecheck and Vitest run in the pull request's own check.

# The tests run on pull requests again

Date: 2026-12-23
Branch: `claude/project-thread-ifuvrf` (open)
Worktree: none (in place)

## Scope

Run the repository's tests before each merge rather than only after it, and test a pull
request together with the newest `main`.

## The workflow

`check.yml` has its `pull_request` trigger back, which 3919e61 removed on 2026-12-22. #85
and #87 each passed alone and broke the trees once both were in, so what matters is what is
tested: on `pull_request` the checkout is GitHub's merge of the branch into `main`, not the
branch. That merge is made when the run starts, and nothing runs again when `main` moves.
Only a rule on `main` that requires branches to be up to date closes that gap; it is a
repository setting, not a file here. leonel chose to have it on 2026-12-23, and it has to be added
by hand under Settings, Rules: "Tests pass before merging to main". It requires the `check` job by name, so renaming that job blocks every merge
until the ruleset is changed too. Direct pushes to `main` are refused with it.

## The road test that timed out

`roadElevationProfile.test.ts`' "yields more often on more roads" profiles 700 roads: 2.6 s
in a full run on four idle cores, over the default 5 s in a busy one. It has 20 s now, as
the slow test in `mergeGeometriesJob.test.ts` does. It counts yields, not time, so the
longer limit hides nothing.

## Trade-offs and things left undone

- The Playwright suite stays out of the workflow: too slow under software WebGL.

## Verification

```
pnpm lint         # clean
pnpm typecheck    # clean
pnpm test         # 4244 passed, 3 skipped, before the time limit changed
vitest run tests/world/roads/roadElevationProfile.test.ts   # 106 passed, after it
playwright test --grep @lean   # 11 passed
```

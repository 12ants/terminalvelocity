# Only `main` deploys

Date: 2026-12-24
Branch: `claude/project-thread-cw9rba` (open)
Worktree: none (in place)

## Scope

Turn off the preview deployments of unfinished work, so that finished work reaches the live
game sooner. Vercel's free plan allows 100 deployments a day, and pushes to `main` were being
refused with "Deployment rate limited".

## `git.deploymentEnabled` in `vercel.json`

- **Not an Ignored Build Step.** Vercel's
  [documentation](https://vercel.com/docs/project-configuration/project-settings#ignored-build-step)
  says builds it cancels still count towards the deployment quota.
  [`git.deploymentEnabled`](https://vercel.com/docs/project-configuration/git-configuration)
  keeps the commit from triggering a deployment at all.
- **`**`, not `*`.** The keys are minimatch patterns, where `*` stops at a slash, and the
  working branches are named `claude/...`. `main` matches both rules, and Vercel deploys a
  branch when any matching rule is true.

Merging does not depend on Vercel: the `merge` job in `check.yml` needs only the `check` job,
`main` has no required checks, and pull requests have merged with Vercel's status failed.

## Trade-offs and things left undone

- A pull request has no preview to try. Run the branch locally instead.
- A branch from before this change still deploys until it takes in `main`.

## Verification

CHECKS

## Follow-ups

None.

# <One-line title: what changed, in plain words>

Date: YYYY-MM-DD
Branch: `<branch>` (merged to `main` / open)
Worktree: `<path>` / none (in place)

## Scope

What was asked for, in the requester's terms. Numbered if it was several things, so the
sections below can refer back to them.

## <One section per change>

What you changed and, more importantly, **why that way**. The diff already says what.
This is where the reasoning that is not in the code goes:

- the constraint that ruled out the obvious approach
- the measurement that justified the constant you picked
- the failure mode the workaround exists for

If you changed a number, say what it was before and what moved.

## Trade-offs and things left undone

Anything you knowingly did not do, and why. Anything that got worse to make something
else better. This section is what stops the next person from "fixing" a deliberate
choice.

## Verification

The commands you actually ran and what they said. Not "tests pass" — the counts.

```
pnpm lint      # clean
pnpm test      # N files, M tests
pnpm build     # ok
pnpm test:e2e  # N specs
```

## Follow-ups

Bullet list. Mirror anything durable into its topic file in `docs/todo/` rather than leaving it only here.

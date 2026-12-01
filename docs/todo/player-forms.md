# Ball and stamina

The ball and blob forms, stamina, and colliding with the parked bus. Part of the
[backlog](README.md); anything finished moves to [`PROGRESS.md`](../PROGRESS.md) and gets
a `logs/` entry.

- ~~Stamina and crystals not saved; jump-climb free and passing into buildings; player
  left inside the bus after B.~~ Done 2026-10-24, see
  `docs/logs/2026-10-24-open-issues-alight-climb-save.md`. The alight fix was made twice,
  there and in `docs/logs/2026-10-25-phone-pickup-and-opening-fixes.md`; the merge keeps
  the 2026-10-24 helper (`alightWalkProgress`) with the 2026-10-25 kerb height, so the
  walk ends on the ground under the kerb, deck or not. Still open from it:
  - No e2e drives the pill's jump-climb in the real world (no marked building is
    guaranteed beside a stop).
  - Topping out on a concave building's perimeter wall can drop the climber inside it.
- Neither on-foot form collides with a parked bus from outside; the cockpit eye stays at
  standing height while curled up; the pill can stand up under a ceiling the ball rolled
  under.

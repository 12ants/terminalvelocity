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

# Characters

The walker's selectable bodies (`characterCatalog.ts`, baked by `scripts/rig-characters.mjs`).
See `docs/logs/2026-12-05-character-chooser.md`.

- Every body is scaled to the boxman's 1.75 m, so the old man is as tall as the diver. A
  per-character height would need the seat, door and GET UP offsets (sized to the boxman)
  to follow it.
- The hands are mittens: the boxman's skeleton has no hand or finger bones, so a body's
  hands turn only with its forearm. A grip on the wheel or a weapon is the forearm's angle.
- The janitor and the T-shirt man have no usable rig of their own, so their joints were
  placed by hand from renders and their weights are geometric. They bend a little less
  cleanly at the shoulder and hip than the four rigged bodies.
- No preview: the menu lists names. A turntable of each body would want an offscreen
  render.
- No e2e covers the swap in the running game; the unit tests check the baked files' bones
  and clips and the menu, and the bodies were checked by render.

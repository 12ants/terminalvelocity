# Known gaps

Structural debts: the runtime file, the e2e sandbox, heuristics. Part of the
[backlog](README.md); anything finished moves to [`progress/`](../progress/README.md) and gets
a `logs/` entry.

- **`terminalVelocityRuntime.tsx` is still the largest file in the project.** The frame loop mixes
  bus autopilot, on-foot movement, car physics, camera rigs, the inspector raycast, the
  render budget and the streaming state machine. Camera placement per rig/mode
  (`cameraRig.ts`), the nearby-places ranking (`nearbyPlaces.ts`), the blob's 'blobby'
  input scheme (`blobControls.ts`), the freecam flight maths (`freecamFlight.ts`, since
  2026-12-03) and the camera easing (`followCamera.ts`'s `stepFollowCamera`/
  `orientFollowCamera`, `cameraBlend.ts`'s `stepCameraBlend`) are extracted, pure, and
  tested. What is still inline is the imperative orchestration that calls them and mutates
  `state.camera` in place — the active-body/rig selection and the bus-cockpit-seat
  placement — which is not pure and needs a different shape of change.
- **`pnpm test:e2e` cannot run in the Claude-on-the-web sandbox**, for two reasons stacked
  on each other, both now diagnosed (see
  `docs/logs/2026-09-03-bridge-decks-railings-and-deck-lighting.md`): Playwright's pinned
  Chromium revision is absent (the machine ships 1194, Playwright wants 1234) — covered by
  the existing `TERMINALVELOCITY_E2E_CHROMIUM` escape hatch — and the browser has no route to
  `tiles.openfreemap.org`, so the world never loads. Pointing Chromium at the sandbox's
  HTTP proxy via `TERMINALVELOCITY_E2E_CHROMIUM_ARGS` clears the fetch errors but the curtain still
  does not lift inside `WORLD_READY_TIMEOUT` under software WebGL. Verified identical on a
  pre-change commit, so it is the host, not any one change. Whether the remaining gap is
  the timeout or something else about the proxied tile path is not yet established.
  **Update 2026-10-10:** in a later sandbox the full suite ran and passed (19/19, 5.1 min)
  with `TERMINALVELOCITY_E2E_CHROMIUM=/opt/pw-browsers/chromium` and
  `TERMINALVELOCITY_E2E_CHROMIUM_ARGS="--proxy-server=$HTTPS_PROXY"`, so the gap depends on the
  sandbox, not on the suite.
- **The HUD startup race is fixed:** `hud-mobile.spec.ts` and `world-surfaces.spec.ts`
  now wait for the HUD visibility button before pressing `z`. All affected browser
  tests passed on 2026-09-05. (The dog companion's spec, which raced the host's frame
  rate, went with the dog on 2026-10-21.)
- **The blob's 'direct' scheme still has a hard-edged pointer dead zone** — a jump from 0
  to 0.08 rather than a ramp off the centre. The same defect was fixed for 'blobby' (see
  `docs/logs/2026-08-15-blobby-controls.md`); left alone here because 'direct' is the
  default scheme and changing its feel deserves its own change. The blobby feel constants
  (`BLOBBY.cameraYawRateRadPerS` especially) also want a few minutes of actual play, which
  this sandbox cannot give them.
- **`resolveCurrentStreet` is a heuristic.** Vector tiles carry no link from a road's
  geometry to its label, so the answer is "nearest plausible name". It is now held
  between label points rather than blanking, but a road whose label sits in an
  unfetched tile still reads as unnamed.

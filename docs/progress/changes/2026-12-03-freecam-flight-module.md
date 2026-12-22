# Freecam flight maths in a module of its own

Date: 2026-12-03

The freecam's flight maths moved out of `terminalVelocityRuntime.tsx`'s frame loop into
`game/freecamFlight.ts` (pure, unit-tested), the same pattern as `cameraRig.ts` /
`nearbyPlaces.ts`; the runtime keeps only the imperative shell.

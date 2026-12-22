# Bring the tests up to the game as it stands

Date: 2026-12-10

The test suite brought up to the game as it stands: unit tests for the
surfaces that had none (multiplayer wire protocol, physics broadphase/raycast,
helicopter/airplane flight, spawnable-vehicle catalogue and doors, pavements and
the road-ribbon frame, ground draw-distance and landuse colours, Satie piano
pitches and score data), the blob's 'direct' drag dead zone ramped and extracted
into `blobControls.ts` with its own tests, a lean e2e that boards an ambient
parked car, drives it and leaves it, and the full-suite `findBy` timeout raised
in the test setup after the App map test flaked at 1 s under parallel load
([log](../../logs/2026-12-10-tests-reflect-game.md)).

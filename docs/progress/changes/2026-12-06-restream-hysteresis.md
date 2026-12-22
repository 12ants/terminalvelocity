# Turning round no longer replaces the whole world

Date: 2026-12-06

Restream hysteresis (`src/game/streamRestream.ts`): the world is streamed
afresh only once the player has moved 300 m from where the last restream was decided (or
is 700 m from its centre), so turning round or lapping a block no longer replaces it.
([log](../../logs/2026-12-06-restream-hysteresis.md))

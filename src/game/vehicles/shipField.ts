/**
 * Where the ships lie: one at each place the map has one (world/mappedShips.ts), far larger
 * than the real one, moored on the same side of the same quay.
 *
 * leonel asked for the mapped boats to be huge, so each is the largest of the ships that is no
 * more than MOST_TIMES its length and finds water for the whole of itself there, moved out from
 * the quay as its beam needs and along it past what else is moored.
 */
import type { WorldShip } from '@/world/types';
import { BOAT_MODELS } from './boatCatalog';
import type { BoatSpot } from './boatField';
import { boatFloatsAt, type BoatWorld } from './boatMotion';
import { TANKS } from './fuel';
import { trafficHash } from './trafficVehicles';

/** How near one is brought in and how far off it is let go, metres: seen across a bay. */
export const SHIP_SPAWN_RADIUS = 650;
export const SHIP_DESPAWN_RADIUS = 760;

const MOST_TIMES = 2.4;
/** Metres a step out from where the mapped one lies, and along the quay. */
const STEP_OUT = 1.5;
const STEPS_OUT = 14;
const ALONG = [0, 12, -12, 26, -26, 42, -42] as const;
/** Kept between two ships, metres. */
const APART = 3;

const SHIPS = BOAT_MODELS.map((model, index) => ({ model, index })).filter(({ model }) => model.ship)
  .sort((a, b) => b.model.length - a.model.length);

/** Whether two ships would lie in one another: by the first one's own axes, the second as the
 * box round it there. */
function overlap(a: BoatSpot, b: BoatSpot): boolean {
  const one = BOAT_MODELS[a.modelIndex];
  const two = BOAT_MODELS[b.modelIndex];
  const sin = Math.sin(a.heading);
  const cos = Math.cos(a.heading);
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const turn = Math.abs(Math.sin(b.heading - a.heading));
  const same = Math.abs(Math.cos(b.heading - a.heading));
  return Math.abs(dx * sin + dz * cos) < (one.length + two.length * same + two.beam * turn) / 2 + APART
    && Math.abs(dx * cos - dz * sin) < (one.beam + two.beam * same + two.length * turn) / 2 + APART;
}

/** The berth of one mapped ship clear of `moored`, or null where not even the smallest fits. */
export function shipBerth(ship: WorldShip, moored: readonly BoatSpot[], waterAt: BoatWorld['waterAt']): BoatSpot | null {
  const roll = (salt: number) => trafficHash(Math.round(ship.x), Math.round(ship.z), 900 + salt) / 4294967296;
  const heading = ship.heading + (roll(0) < 0.5 ? Math.PI : 0);
  const sin = Math.sin(heading);
  const cos = Math.cos(heading);
  const fitting = SHIPS.filter(({ model }) => model.length <= ship.length * MOST_TIMES);
  for (const { model, index: modelIndex } of fitting.length ? fitting : SHIPS.slice(-1)) {
    for (let out = 0; out <= STEPS_OUT; out += 1) {
      for (const along of ALONG) {
        for (const side of out ? [1, -1] : [1]) {
          const away = side * out * STEP_OUT;
          const x = ship.x + sin * along + cos * away;
          const z = ship.z + cos * along - sin * away;
          const surface = boatFloatsAt(model, x, z, heading, waterAt, 0.1);
          if (surface === null) continue;
          const spot: BoatSpot = {
            key: `ship:${Math.round(ship.x)}:${Math.round(ship.z)}`, x, z, heading, surface, modelIndex,
            paint: Math.floor(roll(1) * model.colors.length), fuel: TANKS.boat.litres,
          };
          if (!moored.some((other) => overlap(spot, other))) return spot;
        }
      }
    }
  }
  return null;
}

/**
 * What a place is built of, worked out from the place alone (placeSites.ts): the shell of
 * its building with a door and windows in it, the abandoned fittings of a filling station's
 * shop, a shop or a diner inside, and a station's canopy and pumps out in front. Every box,
 * every solid the player bumps into, every spot where E does something and every ceiling
 * tube is given here in the shop's own frame (PlaceRect: x across the front, z out of it,
 * y up), for placeMesh.ts to draw and the place layer (game/places) to make solid.
 *
 * Pure and seeded by the place's id: the same place is the same mess every time it streams
 * in, and a fridge someone emptied is the same fridge after a reload.
 */
import type { LocalPoint, WorldPlace } from '@/world/types';
import { rectToLocal, rectToWorld } from './placeRect';

/** The colours a place is painted in (placeMesh.ts's palette). */
export type PlaceTone =
  | 'wall' | 'wallInside' | 'dado' | 'trim' | 'floor' | 'plinth' | 'ceiling' | 'roof'
  | 'metal' | 'shelf' | 'goods0' | 'goods1' | 'goods2' | 'goods3' | 'goods4' | 'goods5'
  | 'fridge' | 'counter' | 'dark' | 'screen' | 'debris' | 'paper' | 'cardboard' | 'plank'
  | 'canopy' | 'accent' | 'pump' | 'concrete' | 'steel' | 'wood' | 'seat' | 'tile' | 'rust';

/** What a box's height is measured from: the shop's floor, the ground under the box itself,
 * or the highest ground under the canopy. */
export type PlaceBase = 'floor' | 'ground' | 'canopy';

/** Which of a place's meshes a box is merged into: the outside walls, the roof and ceiling
 * (cut away while the player is inside), the fittings (drawn only near), the glass, and the
 * forecourt. */
export type PlaceLayer = 'shell' | 'roof' | 'inside' | 'glass' | 'forecourt';

export interface PlaceBox {
  layer: PlaceLayer;
  tone: PlaceTone;
  base: PlaceBase;
  /** Centre: x across the front, z out of it, y up from `base`. */
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  /** Turn about the vertical, as THREE's rotation.y in the shop's frame. */
  yaw?: number;
  /** Tipped about its own z axis, then its own x: what has fallen over. */
  roll?: number;
  pitch?: number;
  /** The shell's walls and plinth reach down to the lowest ground under the building, and a
   * canopy's pillars up to its underside, whatever the ground does in between. */
  stretch?: 'down' | 'canopy';
  /** Lighter or darker than its tone, for dirt and fading: about 0.75 to 1.1. */
  shade?: number;
  /** Lies along the ground's slope rather than level (base 'ground' only): a mark on the
   * tarmac a few centimetres thick, which level on a slope sank into the ground at one end
   * and stood off it at the other. */
  onSlope?: boolean;
}

/** A box the player and the vehicles collide with, in the same frame as PlaceBox. */
export interface PlaceSolid {
  /** A wall or a fitting stops a body; the floor and the canopy's slab hold one up; the
   * roof does both, and is left out of the camera's walls so the camera can look in. */
  kind: 'wall' | 'floor' | 'roof' | 'fixture' | 'canopy';
  base: PlaceBase;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  stretch?: 'down' | 'canopy';
}

export type PlaceSpotKind = 'door' | 'lights' | 'shelves' | 'fridge' | 'till' | 'kitchen' | 'pump';

/** Where E does something, and what. */
export interface PlaceSpot {
  /** Unique in the place: what the layer remembers a searched spot by. */
  id: string;
  kind: PlaceSpotKind;
  x: number;
  z: number;
  base: PlaceBase;
  /** How near the player must stand, on the ground. A stride or so: a spot that came up
   * only with the walker on top of it read as nothing to do there. Spots inside the shell,
   * all but the door, are used from inside only (placeLayer's spotAt), so a reach this long
   * does not carry through a wall. */
  reach: number;
}

/** A fluorescent fitting: in the ceiling, or under the canopy. */
export interface PlaceTube {
  x: number;
  y: number;
  z: number;
  base: 'floor' | 'canopy';
  length: number;
  /** Turned to run along z rather than x. */
  alongZ: boolean;
  /** Dead tubes never light; the rest flicker on with the power, each to its own beat. */
  dead: boolean;
  /** A fitting hanging off one chain, tipped down at one end. */
  hanging: boolean;
}

export interface PlaceDoor {
  /** The middle of the doorway along the front wall. */
  x: number;
  width: number;
  height: number;
  /** Closed and whole; stuck half open; or one leaf smashed out, which no one can close. */
  state: 'closed' | 'ajar' | 'smashed';
}

export interface PlaceLayout {
  /** The top of the shell's walls over the floor. */
  height: number;
  ceiling: number;
  /** The room inside the walls: half its width and depth. */
  room: { halfWidth: number; halfDepth: number };
  door: PlaceDoor;
  /** Where the canopy is in the shop's frame, and how high its underside stands over the
   * highest ground under it. */
  canopy: { z: number; halfWidth: number; halfDepth: number; clearance: number; thickness: number } | null;
  boxes: PlaceBox[];
  solids: PlaceSolid[];
  spots: PlaceSpot[];
  tubes: PlaceTube[];
  /** The colour the place's signs and canopy band are painted, as 0xRRGGBB. Picked from
   * the id among plain colours, never a brand's. */
  accent: number;
  /** The wall colour outside, 0xRRGGBB. */
  wallColor: number;
}

const WALL = 0.22;
const FLOOR_SLAB = 0.15;
/** How far one box's face is kept from another's that would otherwise lie in the same
 * plane: two coplanar faces of different colours flicker against each other. A centimetre
 * is thousands of depth units up close and still dozens at the edge of the draw distance. */
const COPLANAR_GAP = 0.01;
const DOOR = { width: 1.8, height: 2.3 };
const SHOPFRONT = { sill: 0.45, head: 2.55 };
const SIDE_WINDOW = { sill: 0.95, head: 2.2, width: 2.2 };
/** A canopy's underside: clear of a lorry's cab, as a real one is. */
const CANOPY_CLEARANCE = 4.6;
const CANOPY_THICKNESS = 0.7;
const ISLAND = { length: 5.2, depth: 1.2, height: 0.2 };
const PUMP = { w: 0.95, h: 1.75, d: 0.55 };
const GONDOLA = { depth: 0.9, height: 1.5, aisle: 1.45 };
const FRIDGE = { w: 1, h: 2.1, d: 0.8 };
const COUNTER = { depth: 0.7, height: 1 };

/** Plain accent colours: a red, a blue, a green, an orange, a teal, a yellow, a purple. */
const ACCENTS = [0xb8322c, 0x2f5fa8, 0x2f8a4a, 0xd9762b, 0x2a8c8c, 0xd8b52a, 0x6a3f8f];
const WALL_COLORS: Record<WorldPlace['kind'], readonly number[]> = {
  fuel: [0xe4e2dc, 0xd9dcdf, 0xe8e1d2],
  shop: [0xd8cfbd, 0xcfd5cf, 0xe0d6c4, 0xb9a48a],
  diner: [0xc8b08c, 0xa95b43, 0xd8c9a6, 0xe2dccd],
};

/** mulberry32 over an FNV-1a hash of the id. */
function seeded(id: string): () => number {
  let state = 2_166_136_261;
  for (let index = 0; index < id.length; index += 1) state = Math.imul(state ^ id.charCodeAt(index), 16_777_619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** The top of a place's walls: its building's height, held to what a single-storey shell
 * with a ceiling under it can be. */
function wallHeight(place: WorldPlace): number {
  return Math.min(8.5, Math.max(3.2, place.height));
}

/** Where along the front the door is: the middle, or off to one side of a long front, so a
 * station's till can stand beside it. The same answer for the layout and for the door path
 * the street is paved up to (placeDoorway). */
function doorOffset(place: WorldPlace): number {
  const room = place.shop.halfWidth - WALL;
  if (room < 4.5) return 0;
  const random = seeded(`${place.id}:door`);
  const side = random() < 0.5 ? -1 : 1;
  return side * Math.min(room - 2, room * 0.35);
}

/** The door in the world: the middle of its threshold on the front of the footprint, the
 * way out of it, and the front wall's two ends. What the street's paving runs up to. */
export function placeDoorway(place: WorldPlace): {
  point: LocalPoint;
  outward: LocalPoint;
  wallStart: LocalPoint;
  wallEnd: LocalPoint;
} {
  const shop = place.shop;
  return {
    point: rectToWorld(shop, doorOffset(place), shop.halfDepth),
    outward: { x: -Math.sin(shop.angle), z: Math.cos(shop.angle) },
    wallStart: rectToWorld(shop, -shop.halfWidth, shop.halfDepth),
    wallEnd: rectToWorld(shop, shop.halfWidth, shop.halfDepth),
  };
}

/** Whether a world point is inside a place's room, its walls excluded. */
export function insidePlace(place: WorldPlace, x: number, z: number, margin = 0): boolean {
  const local = rectToLocal(place.shop, x, z);
  return Math.abs(local.x) <= place.shop.halfWidth - WALL + margin
    && Math.abs(local.z) <= place.shop.halfDepth - WALL + margin;
}

interface Occupied {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

class Builder {
  readonly boxes: PlaceBox[] = [];
  readonly solids: PlaceSolid[] = [];
  readonly spots: PlaceSpot[] = [];
  readonly tubes: PlaceTube[] = [];
  /** Floor taken by fittings, which the litter keeps out of. */
  readonly occupied: Occupied[] = [];

  constructor(readonly random: () => number) {}

  box(layer: PlaceLayer, tone: PlaceTone, x: number, y: number, z: number, w: number, h: number, d: number, extra: Partial<PlaceBox> = {}): void {
    this.boxes.push({ layer, tone, base: 'floor', x, y, z, w, h, d, ...extra });
  }

  solid(kind: PlaceSolid['kind'], x: number, y: number, z: number, w: number, h: number, d: number, extra: Partial<PlaceSolid> = {}): void {
    this.solids.push({ kind, base: 'floor', x, y, z, w, h, d, ...extra });
  }

  occupy(x: number, z: number, w: number, d: number): void {
    this.occupied.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2 });
  }

  isFree(x: number, z: number, radius: number): boolean {
    return !this.occupied.some((rect) => x + radius > rect.minX && x - radius < rect.maxX
      && z + radius > rect.minZ && z - radius < rect.maxZ);
  }

  shade(spread = 0.2): number {
    return 1 - spread / 2 + this.random() * spread;
  }

  pick<T>(values: readonly T[]): T {
    return values[Math.floor(this.random() * values.length) % values.length];
  }

  goodsTone(): PlaceTone {
    return this.pick(['goods0', 'goods1', 'goods2', 'goods3', 'goods4', 'goods5'] as const);
  }
}

interface Opening {
  from: number;
  to: number;
  sill: number;
  head: number;
  /** Glass, smashed out, boarded over, or a door's doorway (filled by its leaves). */
  fill: 'glass' | 'broken' | 'boarded' | 'door';
}

/**
 * One wall of the shell, along x (front or back) or z (the sides), at `at` across it, with
 * its openings: piers between them, a sill under and a lintel over each, solid wherever it
 * stands. Outside it is the wall's colour to the roof; inside, a tiled dado and painted
 * plaster to the ceiling, as far as `lined` either way: the room's own width, not the
 * wall's, whose ends are in the side walls' and whose lining would have stood out of their
 * outer faces at every corner.
 */
function wall(
  b: Builder,
  axis: 'x' | 'z',
  at: number,
  half: number,
  height: number,
  ceiling: number,
  inward: number,
  openings: Opening[],
  lined = half,
): void {
  const place = (along: number, y: number, length: number, h: number, thick: number, offset: number) => (axis === 'x'
    ? { x: along, y, z: at + offset, w: length, h, d: thick }
    : { x: at + offset, y, z: along, w: thick, h, d: length });
  const piece = (from: number, to: number, bottom: number, top: number, solid = true) => {
    if (to - from < 0.01 || top - bottom < 0.01) return;
    const along = (from + to) / 2;
    const length = to - from;
    const shellBox = place(along, (bottom + top) / 2, length, top - bottom, WALL, 0);
    b.box('shell', 'wall', shellBox.x, shellBox.y, shellBox.z, shellBox.w, shellBox.h, shellBox.d, {
      ...(bottom === 0 ? { stretch: 'down' as const } : {}),
    });
    if (solid) {
      b.solid('wall', shellBox.x, shellBox.y, shellBox.z, shellBox.w, shellBox.h, shellBox.d, bottom === 0 ? { stretch: 'down' } : {});
    }
    // The lining inside: dado tiles to 1.1m, plaster above, up to the ceiling.
    const liningFrom = Math.max(from, -lined);
    const liningTo = Math.min(to, lined);
    if (liningTo - liningFrom < 0.01) return;
    const liningAlong = (liningFrom + liningTo) / 2;
    const liningLength = liningTo - liningFrom;
    const liningTop = Math.min(top, ceiling);
    const offset = inward * (WALL / 2 + 0.01);
    if (bottom < 1.1) {
      const dado = place(liningAlong, (bottom + Math.min(1.1, liningTop)) / 2, liningLength, Math.min(1.1, liningTop) - bottom, 0.02, offset);
      b.box('inside', 'dado', dado.x, dado.y, dado.z, dado.w, dado.h, dado.d, { shade: b.shade(0.12) });
    }
    if (liningTop > Math.max(bottom, 1.1)) {
      const low = Math.max(bottom, 1.1);
      const plaster = place(liningAlong, (low + liningTop) / 2, liningLength, liningTop - low, 0.02, offset);
      b.box('inside', 'wallInside', plaster.x, plaster.y, plaster.z, plaster.w, plaster.h, plaster.d, { shade: b.shade(0.15) });
    }
  };
  const sorted = [...openings].sort((p, q) => p.from - q.from);
  let cursor = -half;
  for (const opening of sorted) {
    piece(cursor, opening.from, 0, height);
    piece(opening.from, opening.to, 0, opening.sill);
    piece(opening.from, opening.to, opening.head, height);
    const along = (opening.from + opening.to) / 2;
    const length = opening.to - opening.from;
    const tall = opening.head - opening.sill;
    // A frame round the opening, proud of the wall outside.
    const frameOut = -inward * (WALL / 2 + 0.02);
    for (const [y, h] of [[opening.sill + 0.03, 0.06], [opening.head - 0.03, 0.06]] as const) {
      const frame = place(along, y, length, h, 0.06, frameOut);
      b.box('shell', 'trim', frame.x, frame.y, frame.z, frame.w, frame.h, frame.d);
    }
    if (opening.fill === 'glass') {
      const pane = place(along, opening.sill + tall / 2, length - 0.04, tall - 0.04, 0.03, 0);
      b.box('glass', 'trim', pane.x, pane.y, pane.z, pane.w, pane.h, pane.d);
      b.solid('wall', pane.x, pane.y, pane.z, Math.max(pane.w, 0.12), pane.h, Math.max(pane.d, 0.12));
    } else if (opening.fill === 'boarded') {
      // Planks nailed across outside, at a slant each.
      const planks = Math.max(2, Math.round(tall / 0.45));
      for (let index = 0; index < planks; index += 1) {
        const y = opening.sill + (index + 0.5) * (tall / planks);
        const plank = place(along, y, length + 0.2, 0.22, 0.04, frameOut - inward * 0.02);
        b.box('shell', 'plank', plank.x, plank.y, plank.z, plank.w, plank.h, plank.d, {
          shade: b.shade(0.3),
          ...(axis === 'x' ? { roll: (b.random() - 0.5) * 0.18 } : { pitch: (b.random() - 0.5) * 0.18 }),
        });
      }
      const board = place(along, opening.sill + tall / 2, length, tall, 0.12, 0);
      b.solid('wall', board.x, board.y, board.z, board.w, board.h, board.d);
    } else if (opening.fill === 'broken') {
      // Jagged remains in the frame, and the rest on the floor both sides of it.
      const shards = 2 + Math.floor(b.random() * 3);
      for (let index = 0; index < shards; index += 1) {
        const t = b.random();
        const h = 0.15 + b.random() * 0.4;
        const edge = b.random() < 0.5 ? opening.sill + h / 2 : opening.head - h / 2;
        const shard = place(opening.from + t * length, edge, 0.12 + b.random() * 0.3, h, 0.02, 0);
        b.box('glass', 'trim', shard.x, shard.y, shard.z, shard.w, shard.h, shard.d, { roll: (b.random() - 0.5) * 0.8 });
      }
      for (let index = 0; index < 8; index += 1) {
        const side = (b.random() < 0.6 ? 1 : -1) * inward;
        const reach = 0.2 + b.random() * 1.4;
        const bit = place(opening.from + b.random() * length, 0.012, 0.08 + b.random() * 0.15, 0.01, 0.06 + b.random() * 0.12, side * (WALL / 2 + reach));
        b.box('glass', 'trim', bit.x, bit.y, bit.z, bit.w, bit.h, bit.d, { yaw: b.random() * Math.PI });
      }
    }
    cursor = opening.to;
  }
  piece(cursor, half, 0, height);
}

function windowFill(b: Builder): Opening['fill'] {
  const roll = b.random();
  return roll < 0.45 ? 'glass' : roll < 0.8 ? 'broken' : 'boarded';
}

/** The shell: floor, walls with the door and windows, the ceiling, the roof, the sign. */
function shell(b: Builder, place: WorldPlace, layout: Omit<PlaceLayout, 'boxes' | 'solids' | 'spots' | 'tubes'>): void {
  const hw = place.shop.halfWidth;
  const hd = place.shop.halfDepth;
  const { height, ceiling } = layout;
  const ix = layout.room.halfWidth;
  const iz = layout.room.halfDepth;
  // The floor slab, standing on the highest ground under the building, its sides the plinth:
  // a hair inside the walls, which reach as far down and whose outer faces it would
  // otherwise share, flickering wall and plinth along the foot of every wall.
  b.box('shell', 'plinth', 0, -FLOOR_SLAB / 2, 0, hw * 2 - COPLANAR_GAP * 2, FLOOR_SLAB, hd * 2 - COPLANAR_GAP * 2, { stretch: 'down' });
  b.box('inside', 'floor', 0, 0.004, 0, ix * 2, 0.008, iz * 2, { shade: b.shade(0.1) });
  b.solid('floor', 0, -FLOOR_SLAB / 2, 0, hw * 2, FLOOR_SLAB, hd * 2, { stretch: 'down' });
  // Grime: darker patches trodden into the floor.
  for (let index = 0; index < 6; index += 1) {
    const w = 0.8 + b.random() * 2.2;
    const d = 0.6 + b.random() * 1.8;
    b.box('inside', 'floor', (b.random() - 0.5) * (ix * 2 - w), 0.009, (b.random() - 0.5) * (iz * 2 - d), w, 0.002, d, {
      shade: 0.72 + b.random() * 0.12, yaw: b.random() * Math.PI,
    });
  }

  // The front: the door, and the shopfront either side of it.
  const door = layout.door;
  const front: Opening[] = [{
    from: door.x - door.width / 2, to: door.x + door.width / 2, sill: 0, head: door.height, fill: 'door',
  }];
  const head = Math.min(SHOPFRONT.head, ceiling - 0.25);
  for (const [from, to] of [[-ix + 0.35, door.x - door.width / 2 - 0.45], [door.x + door.width / 2 + 0.45, ix - 0.35]]) {
    if (to - from < 0.8) continue;
    // A long shopfront is glazed in bays, each its own pane.
    const bays = Math.max(1, Math.round((to - from) / 2.4));
    const bay = (to - from) / bays;
    for (let index = 0; index < bays; index += 1) {
      front.push({ from: from + index * bay + 0.06, to: from + (index + 1) * bay - 0.06, sill: SHOPFRONT.sill, head, fill: windowFill(b) });
    }
  }
  wall(b, 'x', hd - WALL / 2, hw, height, ceiling, -1, front, ix);
  // The back, blank but for a back door that was never going to open.
  wall(b, 'x', -hd + WALL / 2, hw, height, ceiling, 1, [], ix);
  const backDoorX = (door.x <= 0 ? 1 : -1) * Math.max(0, ix - 1.2);
  if (ix > 2) {
    b.box('shell', 'steel', backDoorX, 1.05, -hd - 0.02, 1, 2.1, 0.06, { shade: b.shade(0.25) });
    // The kick plate, a little wider than the door so its ends are not the door's.
    b.box('shell', 'rust', backDoorX, 0.15 + COPLANAR_GAP, -hd - 0.03, 1 + COPLANAR_GAP * 2, 0.3, 0.05);
  }
  // The sides: a window each where there is the room.
  for (const side of [-1, 1]) {
    const openings: Opening[] = [];
    if (iz * 2 >= 4.5) {
      const width = Math.min(SIDE_WINDOW.width, iz * 2 - 2.4);
      const centre = iz * 0.25;
      openings.push({ from: centre - width / 2, to: centre + width / 2, sill: SIDE_WINDOW.sill, head: Math.min(SIDE_WINDOW.head, ceiling - 0.25), fill: windowFill(b) });
    }
    wall(b, 'z', side * (hw - WALL / 2), hd - WALL, height, ceiling, -side, openings);
  }

  // The ceiling, a grid of tiles with some fallen out, and the roof over it.
  b.box('roof', 'ceiling', 0, ceiling + 0.02, 0, ix * 2, 0.04, iz * 2, { shade: b.shade(0.08) });
  const tile = 0.6;
  const holes = Math.floor(ix * iz * 0.25);
  for (let index = 0; index < holes; index += 1) {
    const x = Math.round(((b.random() - 0.5) * (ix * 2 - tile)) / tile) * tile;
    const z = Math.round(((b.random() - 0.5) * (iz * 2 - tile)) / tile) * tile;
    b.box('roof', 'dark', x, ceiling - 0.001, z, tile - 0.02, 0.004, tile - 0.02);
    // The tile itself, on the floor below where it fell.
    if (b.isFree(x, z, 0.4)) {
      b.box('inside', 'ceiling', x + (b.random() - 0.5) * 0.6, 0.03, z + (b.random() - 0.5) * 0.6, tile, 0.02, tile, {
        yaw: b.random() * Math.PI, roll: (b.random() - 0.5) * 0.2, shade: 0.8,
      });
    }
  }
  // Inside the walls' outer faces, which run up past it, and its top under theirs.
  b.box('roof', 'roof', 0, height - 0.12 - COPLANAR_GAP / 2, 0, hw * 2 - COPLANAR_GAP * 2, 0.24 - COPLANAR_GAP, hd * 2 - COPLANAR_GAP * 2, { shade: b.shade(0.1) });
  b.solid('roof', 0, height - 0.12, 0, hw * 2, 0.24, hd * 2);
  // A parapet round the roof's edge, the band a shop's sign hangs on.
  b.box('shell', 'trim', 0, height + 0.15, hd - 0.1, hw * 2, 0.3, 0.2);
  b.box('shell', 'trim', 0, height + 0.15, -hd + 0.1, hw * 2, 0.3, 0.2);
  // The sides between the front and back, not under their ends.
  b.box('shell', 'trim', -hw + 0.1, height + 0.15, 0, 0.2, 0.3, hd * 2 - 0.4);
  b.box('shell', 'trim', hw - 0.1, height + 0.15, 0, 0.2, 0.3, hd * 2 - 0.4);
  // The fascia over the shopfront, in the place's own colour, which the name is lettered on.
  const fasciaHeight = Math.min(0.7, Math.max(0.35, height - head - 0.35));
  b.box('shell', 'accent', door.x * 0.3, Math.min(height - fasciaHeight / 2 - 0.1, head + 0.25 + fasciaHeight / 2), hd + 0.06, Math.min(hw * 2 - 0.6, 6), fasciaHeight, 0.08, { shade: b.shade(0.25) });

  // The door's spot, outside and in alike: reached from either side.
  b.spots.push({ id: 'door', kind: 'door', x: door.x, z: hd, base: 'floor', reach: 2.4 });
  // The switches, on the wall beside the door, inside.
  const switchX = door.x + (door.x > 0 ? -1 : 1) * (door.width / 2 + 0.35);
  if (Math.abs(switchX) < ix - 0.2) {
    b.box('inside', 'metal', switchX, 1.35, iz - 0.03, 0.3, 0.4, 0.06);
    b.box('inside', 'dark', switchX, 1.35, iz - 0.07, 0.2, 0.25, 0.02);
    b.spots.push({ id: 'lights', kind: 'lights', x: switchX, z: iz - 0.5, base: 'floor', reach: 1.6 });
  }

  // Tubes in the ceiling, every few metres each way.
  const rows = Math.max(1, Math.round((iz * 2) / 2.6));
  const columns = Math.max(1, Math.round((ix * 2) / 3.2));
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const x = -ix + (column + 0.5) * ((ix * 2) / columns);
      const z = -iz + (row + 0.5) * ((iz * 2) / rows);
      const roll = b.random();
      b.tubes.push({
        x, z, y: ceiling - 0.05, base: 'floor', length: Math.min(1.5, (ix * 2) / columns - 0.4), alongZ: false,
        dead: roll < 0.35, hanging: roll > 0.85,
      });
    }
  }
}

/** Along a wall, shelving to the ceiling's height, mostly emptied. */
function wallShelving(b: Builder, x: number, z: number, length: number, alongZ: boolean, facing: number): void {
  const depth = 0.45;
  const height = 1.9;
  const [w, d] = alongZ ? [depth, length] : [length, depth];
  b.box('inside', 'shelf', x, height / 2, z, w, height, d, { shade: b.shade(0.15) });
  b.solid('fixture', x, height / 2, z, w, height, d);
  b.occupy(x, z, w + 0.2, d + 0.2);
  for (const y of [0.45, 0.85, 1.25, 1.65]) {
    let along = -length / 2 + 0.1;
    while (along < length / 2 - 0.15) {
      const size = 0.12 + b.random() * 0.25;
      if (b.random() < 0.28) {
        const h = 0.12 + b.random() * 0.2;
        const at = along + size / 2;
        const out = facing * (depth / 2 + 0.01 - 0.15);
        b.box('inside', b.goodsTone(), alongZ ? x + out : x + at, y + h / 2, alongZ ? z + at : z + out, alongZ ? 0.22 : size, h, alongZ ? size : 0.22, {
          shade: b.shade(0.35), yaw: (b.random() - 0.5) * 0.4,
        });
      }
      along += size + 0.05;
    }
  }
}

/** A gondola of shelves running along z, goods left on a few of them, or lying where it fell. */
function gondola(b: Builder, x: number, z: number, length: number, fallen: boolean, room: PlaceLayout['room']): void {
  const { depth, height } = GONDOLA;
  if (fallen) {
    const side = b.random() < 0.5 ? -1 : 1;
    const yaw = (b.random() - 0.5) * 0.25;
    b.box('inside', 'shelf', x + side * height / 2, depth / 2, z, depth, height, length, { roll: side * (Math.PI / 2 - 0.06), yaw, shade: b.shade(0.15) });
    b.solid('fixture', x + side * height / 2, depth / 2, z, height, depth, length);
    b.occupy(x + side * height / 2, z, height + 0.2, length + 0.2);
    // What was on it, everywhere.
    for (let index = 0; index < Math.round(length * 6); index += 1) {
      const clampTo = (value: number, half: number) => Math.max(-half + 0.2, Math.min(half - 0.2, value));
      const px = clampTo(x + side * (height + 0.2 + b.random() * 1.4) - side * b.random() * 0.3, room.halfWidth);
      const pz = clampTo(z + (b.random() - 0.5) * (length + 1), room.halfDepth);
      const size = 0.1 + b.random() * 0.22;
      b.box('inside', b.goodsTone(), px, size * 0.3, pz, size, size * 0.6, size * 0.8, {
        yaw: b.random() * Math.PI, roll: (b.random() - 0.5) * 1.2, shade: b.shade(0.4),
      });
    }
    return;
  }
  b.box('inside', 'shelf', x, 0.08, z, depth, 0.16, length, { shade: b.shade(0.1) });
  // The spine a little shorter than the shelves, whose ends it would otherwise share.
  b.box('inside', 'metal', x, height / 2, z, 0.06, height, length - COPLANAR_GAP * 2);
  b.box('inside', 'accent', x, height + 0.08, z, 0.08, 0.16, length, { shade: 0.8 });
  b.solid('fixture', x, height / 2, z, depth, height, length);
  b.occupy(x, z, depth + 0.2, length + 0.2);
  for (const y of [0.45, 0.85, 1.25]) {
    b.box('inside', 'shelf', x, y, z, depth, 0.03, length, { shade: b.shade(0.1) });
    for (const side of [-1, 1]) {
      let along = -length / 2 + 0.08;
      while (along < length / 2 - 0.1) {
        const size = 0.1 + b.random() * 0.2;
        if (b.random() < 0.22) {
          const h = 0.1 + b.random() * 0.22;
          b.box('inside', b.goodsTone(), x + side * (depth / 4), y + 0.015 + h / 2, z + along + size / 2, 0.3, h, size, {
            shade: b.shade(0.35), yaw: (b.random() - 0.5) * 0.5,
          });
        }
        along += size + 0.04;
      }
    }
  }
  // A shelf end hanging off its brackets.
  if (b.random() < 0.4) {
    const end = (b.random() < 0.5 ? -1 : 1) * (length / 2 - 0.3);
    b.box('inside', 'shelf', x + (b.random() < 0.5 ? -1 : 1) * depth / 4, 0.6, z + end, depth / 2, 0.03, 0.6, { roll: 0.5 });
  }
}

/** A row of drinks fridges against the back wall, doors gone or hanging open. */
function fridges(b: Builder, from: number, to: number, z: number): number[] {
  const count = Math.floor((to - from) / FRIDGE.w);
  const xs: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const x = from + (index + 0.5) * FRIDGE.w;
    xs.push(x);
    b.box('inside', 'fridge', x, FRIDGE.h / 2, z, FRIDGE.w - 0.04, FRIDGE.h, FRIDGE.d, { shade: b.shade(0.12) });
    b.box('inside', 'dark', x, FRIDGE.h / 2 + 0.05, z + FRIDGE.d / 2 - 0.04, FRIDGE.w - 0.16, FRIDGE.h - 0.4, 0.04);
    b.solid('fixture', x, FRIDGE.h / 2, z, FRIDGE.w, FRIDGE.h, FRIDGE.d);
    for (const y of [0.55, 0.95, 1.35, 1.75]) {
      if (b.random() < 0.3) {
        b.box('inside', b.goodsTone(), x + (b.random() - 0.5) * 0.5, y, z + FRIDGE.d / 2 - 0.12, 0.08, 0.2, 0.08, { shade: b.shade(0.3) });
      }
    }
    const door = b.random();
    if (door < 0.4) {
      b.box('glass', 'trim', x, FRIDGE.h / 2 + 0.05, z + FRIDGE.d / 2 + 0.01, FRIDGE.w - 0.12, FRIDGE.h - 0.35, 0.02);
    } else if (door < 0.75) {
      // Swung open on its hinge.
      const swing = 0.9 + b.random() * 0.6;
      const hinge = x - FRIDGE.w / 2 + 0.05;
      b.box('glass', 'trim', hinge + Math.cos(swing) * (FRIDGE.w / 2), FRIDGE.h / 2 + 0.05, z + FRIDGE.d / 2 + Math.sin(swing) * (FRIDGE.w / 2), FRIDGE.w - 0.12, FRIDGE.h - 0.35, 0.02, { yaw: -swing });
    }
  }
  b.occupy((from + to) / 2, z, to - from, FRIDGE.d + 0.4);
  return xs;
}

/** The till: a counter with a register on it, and the shelf of cigarettes behind. */
function tillCounter(b: Builder, x: number, z: number, length: number, alongZ: boolean, backX: number | null): void {
  const [w, d] = alongZ ? [COUNTER.depth, length] : [length, COUNTER.depth];
  b.box('inside', 'counter', x, COUNTER.height / 2, z, w, COUNTER.height, d, { shade: b.shade(0.15) });
  b.box('inside', 'dark', x, COUNTER.height + 0.02, z, w + 0.04, 0.04, d + 0.04);
  b.solid('fixture', x, COUNTER.height / 2, z, w, COUNTER.height, d);
  b.occupy(x, z, w + 0.3, d + 0.3);
  // The register, its drawer out.
  const rx = alongZ ? x : x - length * 0.25;
  const rz = alongZ ? z - length * 0.25 : z;
  b.box('inside', 'dark', rx, COUNTER.height + 0.15, rz, 0.4, 0.22, 0.35, { yaw: 0.2 });
  b.box('inside', 'screen', rx, COUNTER.height + 0.33, rz, 0.3, 0.18, 0.03, { yaw: 0.2, pitch: -0.3 });
  b.box('inside', 'metal', rx + (alongZ ? -0.3 : 0), COUNTER.height - 0.08, rz + (alongZ ? 0 : 0.3), 0.36, 0.08, 0.3);
  if (backX !== null && alongZ) {
    b.box('inside', 'counter', backX, 1.5, z, 0.35, 1.6, length * 0.8, { shade: 0.5 + b.random() * 0.15 });
    // In slots along each shelf, one packet a slot: two of one size where they overlapped
    // shared their faces, and flickered between their colours.
    const taken = new Set<string>();
    for (let index = 0; index < 14; index += 1) {
      if (b.random() < 0.5) continue;
      const shelf = Math.floor(b.random() * 5);
      const slot = Math.round(((b.random() - 0.5) * length * 0.7) / 0.08);
      if (taken.has(`${shelf}:${slot}`)) continue;
      taken.add(`${shelf}:${slot}`);
      b.box('inside', b.goodsTone(), backX + 0.2 * Math.sign(x - backX), 0.9 + shelf * 0.28, z + slot * 0.08, 0.05, 0.1, 0.06, { shade: 0.9 });
    }
  }
}

/** Litter: cardboard, paper, cans and baskets wherever the floor is free. */
function litter(b: Builder, ix: number, iz: number, count: number): void {
  for (let index = 0; index < count; index += 1) {
    const x = (b.random() - 0.5) * (ix * 2 - 0.6);
    const z = (b.random() - 0.5) * (iz * 2 - 0.6);
    if (!b.isFree(x, z, 0.15)) continue;
    const roll = b.random();
    if (roll < 0.35) {
      b.box('inside', 'paper', x, 0.012, z, 0.21 + b.random() * 0.1, 0.004, 0.3, { yaw: b.random() * Math.PI, shade: b.shade(0.3) });
    } else if (roll < 0.6) {
      const size = 0.3 + b.random() * 0.35;
      b.box('inside', 'cardboard', x, size * 0.35, z, size, size * 0.7, size * 0.8, { yaw: b.random() * Math.PI, roll: b.random() < 0.3 ? 1.2 : 0, shade: b.shade(0.3) });
    } else if (roll < 0.85) {
      b.box('inside', b.goodsTone(), x, 0.035, z, 0.07, 0.07, 0.12, { yaw: b.random() * Math.PI, shade: b.shade(0.4) });
    } else {
      b.box('inside', 'accent', x, 0.12, z, 0.45, 0.24, 0.3, { yaw: b.random() * Math.PI, roll: b.random() < 0.5 ? 1.5 : 0, shade: 0.7 });
    }
  }
}

/** A filling station's shop, or any shop: the till by the door, fridges at the back, gondolas
 * between, and for a station the coffee machine and the hot dog grill. */
function shopInterior(b: Builder, place: WorldPlace, layout: Omit<PlaceLayout, 'boxes' | 'solids' | 'spots' | 'tubes'>): void {
  const ix = layout.room.halfWidth;
  const iz = layout.room.halfDepth;
  const door = layout.door;
  // Keep the way in clear.
  b.occupy(door.x, iz - 0.6, door.width + 0.6, 1.8);
  const small = ix * 2 < 4.2 || iz * 2 < 3.6;
  if (small) {
    // A kiosk: a counter across the room behind the door, shelving on the walls behind it.
    const counterZ = Math.max(-iz + 1.2, iz - 1.9);
    tillCounter(b, 0, counterZ, ix * 2 - 1.2, false, null);
    wallShelving(b, 0, -iz + 0.25, ix * 2 - 0.4, false, 1);
    b.spots.push({ id: 'till', kind: 'till', x: 0, z: counterZ + 0.8, base: 'floor', reach: 1.8 });
    b.spots.push({ id: 'shelves', kind: 'shelves', x: 0, z: counterZ - 0.7, base: 'floor', reach: 2 });
    litter(b, ix, iz, Math.round(ix * iz * 2));
    return;
  }
  // The till beside the door, along the side wall on the door's side of the room.
  const tillSide = door.x > 0 ? 1 : door.x < 0 ? -1 : (b.random() < 0.5 ? -1 : 1);
  const tillLength = Math.min(3.6, iz * 2 - 2.8);
  const tillX = tillSide * (ix - 1.25);
  const tillZ = iz - 1.5 - tillLength / 2;
  if (tillLength > 1.2) {
    tillCounter(b, tillX, tillZ, tillLength, true, tillSide * (ix - 0.2));
    b.occupy(tillSide * (ix - 0.6), tillZ, 1.2, tillLength);
    b.spots.push({ id: 'till', kind: 'till', x: tillX - tillSide * 0.75, z: tillZ, base: 'floor', reach: 1.8 });
  }
  // Fridges along the back, clear of the back door (shell's backDoorX).
  const backDoorSide = door.x <= 0 ? 1 : -1;
  const fridgeFrom = backDoorSide < 0 && ix > 2 ? -ix + 1.9 : -ix + 0.1;
  const fridgeTo = backDoorSide > 0 && ix > 2 ? ix - 1.9 : ix - 0.1;
  if (fridgeTo - fridgeFrom >= FRIDGE.w && iz * 2 > 4) {
    const xs = fridges(b, fridgeFrom, fridgeTo, -iz + FRIDGE.d / 2 + 0.02);
    const middle = xs[Math.floor(xs.length / 2)];
    b.spots.push({ id: 'fridge', kind: 'fridge', x: middle, z: -iz + FRIDGE.d + 0.6, base: 'floor', reach: 1.8 });
  }
  // The station's corner: coffee and a grill on a low counter by the other wall.
  if (place.kind === 'fuel' && iz * 2 > 5) {
    const x = -tillSide * (ix - 0.4);
    const length = Math.min(2, iz - 1);
    const z = iz - 1.4 - length / 2;
    b.box('inside', 'counter', x, 0.45, z, 0.6, 0.9, length, { shade: b.shade(0.2) });
    b.box('inside', 'steel', x, 1.2, z - length * 0.25, 0.45, 0.6, 0.4);
    b.box('inside', 'dark', x + tillSide * 0.2, 1.25, z - length * 0.25, 0.04, 0.2, 0.25);
    b.box('inside', 'steel', x, 0.98, z + length * 0.25, 0.5, 0.12, 0.6, { roll: 0.05 });
    b.solid('fixture', x, 0.45, z, 0.6, 0.9, length);
    b.occupy(x, z, 0.9, length + 0.3);
  }
  // Gondolas in rows between, running back from the front, one of them over on its side.
  const tillEdge = tillSide * (ix - (tillLength > 1.2 ? 3.05 : 1.4));
  const otherEdge = -tillSide * (ix - 1.4);
  const from = Math.min(tillEdge, otherEdge);
  const to = Math.max(tillEdge, otherEdge);
  const back = -iz + (iz * 2 > 4 ? FRIDGE.d + 1.4 : 0.8);
  const front = iz - 2.4;
  const length = front - back;
  if (length > 1.4 && to - from > GONDOLA.depth) {
    const count = Math.max(1, Math.floor((to - from + GONDOLA.aisle) / (GONDOLA.depth + GONDOLA.aisle)));
    const pitch = count > 1 ? (to - from - GONDOLA.depth) / (count - 1) : 0;
    const fallen = count > 1 ? Math.floor(b.random() * count) : -1;
    for (let index = 0; index < count; index += 1) {
      const x = count > 1 ? from + GONDOLA.depth / 2 + index * pitch : (from + to) / 2;
      const z = (back + front) / 2;
      gondola(b, x, z, length, index === fallen, layout.room);
      if (index !== fallen) b.spots.push({ id: `shelves:${index}`, kind: 'shelves', x, z: front + 0.6, base: 'floor', reach: 1.6 });
    }
  }
  litter(b, ix, iz, Math.round(ix * iz * 1.6));
}

/** Somewhere to eat: the counter and kitchen across the back, tables and chairs, some over. */
function dinerInterior(b: Builder, layout: Omit<PlaceLayout, 'boxes' | 'solids' | 'spots' | 'tubes'>): void {
  const ix = layout.room.halfWidth;
  const iz = layout.room.halfDepth;
  const door = layout.door;
  b.occupy(door.x, iz - 0.6, door.width + 0.6, 1.8);
  const deep = iz * 2 > 5.5;
  const counterZ = deep ? -iz + 2.3 : -iz + 1.2;
  const counterFrom = -ix + 0.3;
  const counterTo = ix - 1.3;
  if (counterTo - counterFrom > 1) {
    const length = counterTo - counterFrom;
    const x = (counterFrom + counterTo) / 2;
    b.box('inside', 'counter', x, 0.525, counterZ, length, 1.05, COUNTER.depth, { shade: b.shade(0.15) });
    b.box('inside', 'steel', x, 1.07, counterZ, length + 0.04, 0.04, COUNTER.depth + 0.06);
    b.solid('fixture', x, 0.525, counterZ, length, 1.05, COUNTER.depth);
    b.occupy(x, counterZ, length + 0.3, COUNTER.depth + 0.3);
    for (let index = 0; index < Math.max(1, Math.floor(length / 2.2)); index += 1) {
      const rx = counterFrom + 0.6 + index * 2.2;
      b.box('inside', 'dark', rx, 1.2, counterZ, 0.4, 0.24, 0.35, { yaw: (b.random() - 0.5) * 0.6 });
    }
    b.spots.push({ id: 'till', kind: 'till', x: counterFrom + 0.6, z: counterZ + 0.9, base: 'floor', reach: 1.8 });
    if (deep) {
      // The kitchen: fryers and a grill along the back wall, steel worktops, a hood.
      for (let at = -ix + 0.5; at < ix - 0.5; at += 1) {
        const tone: PlaceTone = b.random() < 0.6 ? 'steel' : 'dark';
        b.box('inside', tone, at, 0.45, -iz + 0.4, 0.95, 0.9, 0.7, { shade: b.shade(0.25) });
      }
      b.box('inside', 'steel', 0, layout.ceiling - 0.5, -iz + 0.45, ix * 2 - 1, 0.5, 0.9);
      b.solid('fixture', 0, 0.45, -iz + 0.4, ix * 2 - 0.8, 0.9, 0.7);
      b.occupy(0, -iz + 0.4, ix * 2, 1);
      // The menu over the counter, its lights long out.
      b.box('inside', 'dark', 0, Math.min(2.5, layout.ceiling - 0.45), -iz + 0.82, Math.min(ix * 2 - 1, 5), 0.7, 0.05);
      b.spots.push({ id: 'kitchen', kind: 'kitchen', x: ix - 0.65, z: -iz + 1.4, base: 'floor', reach: 1.8 });
    }
  }
  // Tables in the front of the room, with their chairs, a few kicked over.
  const tableFrom = counterZ + 1.6;
  const tableTo = iz - 2.0;
  for (let z = tableFrom; z <= tableTo; z += 2.1) {
    for (let x = -ix + 1.1; x <= ix - 1.1; x += 2.2) {
      if (!b.isFree(x, z, 0.9)) continue;
      const tipped = b.random() < 0.2;
      if (tipped) {
        b.box('inside', 'wood', x, 0.4, z, 0.8, 0.04, 0.8, { roll: Math.PI / 2 - 0.1, yaw: b.random() * Math.PI });
        b.box('inside', 'metal', x + 0.35, 0.05, z, 0.7, 0.06, 0.06, { yaw: b.random() * Math.PI });
      } else {
        b.box('inside', 'wood', x, 0.74, z, 0.8, 0.04, 0.8, { shade: b.shade(0.2) });
        b.box('inside', 'metal', x, 0.37, z, 0.07, 0.72, 0.07);
        b.box('inside', 'metal', x, 0.02, z, 0.5, 0.04, 0.5);
        b.solid('fixture', x, 0.37, z, 0.8, 0.76, 0.8);
        if (b.random() < 0.5) b.box('inside', 'paper', x + 0.1, 0.77, z - 0.1, 0.25, 0.02, 0.18, { yaw: b.random() });
      }
      b.occupy(x, z, 1, 1);
      for (const [cx, cz] of [[-0.6, 0], [0.6, 0], [0, -0.6], [0, 0.6]]) {
        if (b.random() < 0.25) continue;
        const over = b.random() < 0.3;
        b.box('inside', 'seat', x + cx + (b.random() - 0.5) * 0.2, over ? 0.2 : 0.44, z + cz, 0.42, 0.05, 0.42, {
          yaw: b.random() * 0.6, ...(over ? { roll: Math.PI / 2 } : {}), shade: b.shade(0.25),
        });
        if (!over) b.box('inside', 'metal', x + cx, 0.22, z + cz, 0.04, 0.44, 0.04);
      }
    }
  }
  litter(b, ix, iz, Math.round(ix * iz * 1.2));
}

/** A station's forecourt: the canopy, its pillars and lights, the islands and their pumps. */
function forecourt(b: Builder, canopy: NonNullable<PlaceLayout['canopy']>): void {
  const { z: cz, halfWidth: cw, halfDepth: cd, clearance, thickness } = canopy;
  b.box('forecourt', 'canopy', 0, clearance + thickness / 2, cz, cw * 2, thickness, cd * 2, { base: 'canopy', shade: b.shade(0.1) });
  b.solid('canopy', 0, clearance + thickness / 2, cz, cw * 2, thickness, cd * 2, { base: 'canopy' });
  // The band round it, in the place's colour; the front one carries the name.
  const band = thickness * 0.7;
  for (const [x, z, w, d] of [[0, cz + cd + 0.03, cw * 2 + 0.1, 0.06], [0, cz - cd - 0.03, cw * 2 + 0.1, 0.06], [cw + 0.03, cz, 0.06, cd * 2], [-cw - 0.03, cz, 0.06, cd * 2]]) {
    b.box('forecourt', 'accent', x, clearance + thickness / 2, z, w, band, d, { base: 'canopy', shade: b.shade(0.2) });
  }
  // Light panels in its underside, some dropped out of it.
  for (let row = -1; row <= 1; row += 2) {
    for (let column = -2; column <= 2; column += 1) {
      const x = column * (cw / 2.6);
      const z = cz + row * (cd / 2);
      const roll = b.random();
      if (roll < 0.2) {
        b.box('forecourt', 'dark', x, clearance - 0.002, z, 1.2, 0.01, 0.6, { base: 'canopy' });
      } else {
        b.tubes.push({ x, y: clearance - 0.02, z, base: 'canopy', length: 1.2, alongZ: false, dead: roll < 0.5, hanging: roll > 0.92 });
      }
    }
  }
  // The islands, one or two, each with a pillar at either end and two pumps between.
  const islands = cw >= 7 ? [-cw / 2, cw / 2] : [0];
  islands.forEach((ix, islandIndex) => {
    b.box('forecourt', 'concrete', ix, ISLAND.height / 2, cz, ISLAND.length, ISLAND.height, ISLAND.depth, { base: 'ground', shade: b.shade(0.15) });
    b.box('forecourt', 'accent', ix, ISLAND.height + 0.01, cz, ISLAND.length - 0.1, 0.02, ISLAND.depth - 0.1, { base: 'ground', shade: 0.7 });
    b.solid('fixture', ix, ISLAND.height / 2, cz, ISLAND.length, ISLAND.height, ISLAND.depth, { base: 'ground' });
    for (const end of [-1, 1]) {
      const px = ix + end * (ISLAND.length / 2 - 0.35);
      b.box('forecourt', 'steel', px, clearance / 2, cz, 0.42, clearance, 0.42, { base: 'ground', stretch: 'canopy' });
      b.solid('fixture', px, clearance / 2, cz, 0.42, clearance, 0.42, { base: 'ground', stretch: 'canopy' });
    }
    for (const at of [-1, 1]) {
      const px = ix + at * 1;
      const over = b.random() < 0.25;
      const y = ISLAND.height;
      if (over) {
        // Knocked off the island and lying on the forecourt, its hoses everywhere.
        const side = b.random() < 0.5 ? -1 : 1;
        b.box('forecourt', 'pump', px, PUMP.d / 2, cz + side * (ISLAND.depth / 2 + PUMP.h / 2), PUMP.w, PUMP.h, PUMP.d, {
          base: 'ground', pitch: side * (Math.PI / 2 - 0.08), yaw: (b.random() - 0.5) * 0.5,
        });
        b.solid('fixture', px, PUMP.d / 2, cz + side * (ISLAND.depth / 2 + PUMP.h / 2), PUMP.w, PUMP.d, PUMP.h, { base: 'ground' });
        b.box('forecourt', 'rust', px, 0.08, cz - side * 0.2, 0.8, 0.12, 0.5, { base: 'ground' });
        for (let hose = 0; hose < 3; hose += 1) {
          b.box('forecourt', 'dark', px + (b.random() - 0.5) * 2, 0.03, cz + side * (1.2 + b.random() * 2), 1.4, 0.05, 0.05, { base: 'ground', yaw: b.random() * Math.PI, onSlope: true });
        }
      } else {
        b.box('forecourt', 'pump', px, y + PUMP.h / 2, cz, PUMP.w, PUMP.h, PUMP.d, { base: 'ground', shade: b.shade(0.15) });
        // Its band stands a centimetre over the pump's top as well as out of its sides.
        b.box('forecourt', 'accent', px, y + PUMP.h - 0.11, cz, PUMP.w + 0.02, 0.24, PUMP.d + 0.02, { base: 'ground' });
        for (const face of [-1, 1]) {
          b.box('forecourt', 'screen', px, y + 1.25, cz + face * (PUMP.d / 2 + 0.005), 0.42, 0.3, 0.01, { base: 'ground' });
          b.box('forecourt', 'dark', px + 0.32, y + 0.95, cz + face * (PUMP.d / 2 + 0.05), 0.12, 0.22, 0.1, { base: 'ground' });
          // A hose down to the island, and one cut and lying across it.
          if (b.random() < 0.6) {
            b.box('forecourt', 'dark', px + 0.32, y + 0.5, cz + face * (PUMP.d / 2 + 0.12), 0.04, 0.9, 0.04, { base: 'ground' });
          } else {
            b.box('forecourt', 'dark', px + 0.6, 0.03, cz + face * (ISLAND.depth / 2 + 0.6), 1.2, 0.04, 0.04, { base: 'ground', yaw: b.random() * Math.PI, onSlope: true });
          }
        }
        b.solid('fixture', px, y + PUMP.h / 2, cz, PUMP.w, PUMP.h, PUMP.d, { base: 'ground' });
      }
      b.spots.push({ id: `pump:${islandIndex}:${at}`, kind: 'pump', x: px, z: cz + ISLAND.depth / 2 + 0.7, base: 'ground', reach: 2 });
    }
    // A bin and a bucket for the windscreens, both empty.
    b.box('forecourt', 'steel', ix, ISLAND.height + 0.4, cz - 0.3, 0.35, 0.8, 0.35, { base: 'ground', shade: 0.7 });
  });
  // Oil on the tarmac, where the cars stood: along its slope, and higher over it than the
  // landuse under the station is pulled toward the camera (LANDUSE_PULL: under 3 cm within
  // a few hundred metres), or the ground drew over the stain from a few tens of metres off.
  for (let index = 0; index < 6; index += 1) {
    const x = (b.random() - 0.5) * cw * 1.6;
    const z = cz + (b.random() < 0.5 ? -1 : 1) * (ISLAND.depth / 2 + 1 + b.random() * 1.2);
    b.box('forecourt', 'concrete', x, 0.03, z, 0.4 + b.random() * 0.9, 0.004, 0.3 + b.random() * 0.6, {
      base: 'ground', yaw: b.random() * Math.PI, shade: 0.45 + b.random() * 0.15, onSlope: true,
    });
  }
}

/** The place's layout: see the module comment. */
export function placeLayout(place: WorldPlace): PlaceLayout {
  const random = seeded(place.id);
  const b = new Builder(random);
  const height = wallHeight(place);
  const ceiling = Math.min(3.4, Math.max(2.6, height - 0.5));
  const room = { halfWidth: place.shop.halfWidth - WALL, halfDepth: place.shop.halfDepth - WALL };
  const doorRoll = random();
  const door: PlaceDoor = {
    x: doorOffset(place),
    width: Math.min(DOOR.width, room.halfWidth * 2 - 0.6),
    height: Math.min(DOOR.height, ceiling - 0.15),
    state: doorRoll < 0.45 ? 'closed' : doorRoll < 0.75 ? 'ajar' : 'smashed',
  };
  const canopyRect = place.canopy;
  const canopy = canopyRect ? {
    z: rectToLocal(place.shop, canopyRect.center.x, canopyRect.center.z).z,
    halfWidth: canopyRect.halfWidth,
    halfDepth: canopyRect.halfDepth,
    clearance: CANOPY_CLEARANCE,
    thickness: CANOPY_THICKNESS,
  } : null;
  const accent = ACCENTS[Math.floor(random() * ACCENTS.length) % ACCENTS.length];
  const walls = WALL_COLORS[place.kind];
  const wallColor = walls[Math.floor(random() * walls.length) % walls.length];
  const base = { height, ceiling, room, door, canopy, accent, wallColor };
  shell(b, place, base);
  if (place.kind === 'diner') dinerInterior(b, base);
  else shopInterior(b, place, base);
  if (canopy) forecourt(b, canopy);
  return { ...base, boxes: b.boxes, solids: b.solids, spots: b.spots, tubes: b.tubes };
}

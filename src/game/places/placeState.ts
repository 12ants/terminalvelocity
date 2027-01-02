/**
 * What playing in a place does, apart from drawing it (placeLayer.ts): how its door and its
 * tubes stand at a moment, what E is offered at each spot, and what the player finds there.
 *
 * Everything that moves is a pure function of the one animation clock and the moment the
 * player last did something, never an accumulator, as the world's signals and neon are: a
 * dropped frame or a place streamed in again changes nothing about what it shows.
 */
import type { PlaceLayout, PlaceSpot, PlaceSpotKind, PlaceTube } from '@/world/places/placeLayout';
import type { PlaceKind } from '@/world/types';
import type { PlaceMemory } from './placeSave';
import type { ItemId } from '@/game/inventory/items';
import type { ItemStack } from '@/game/inventory/inventory';

/** Seconds a door takes to slide. */
const DOOR_SLIDE_SECONDS = 0.9;
/** How far open a door stuck ajar stands: wide enough to squeeze through (the walker is
 * 0.84m across, CHARACTER.radius). */
export const DOOR_AJAR = 0.55;
/** The share of places with any power left. */
const MAINS_SHARE = 0.35;
/** Of those, the share found with their lights already on. */
const LIT_SHARE = 0.4;
/** Seconds the tubes stutter before they catch, after the power is put on. */
const STARTUP_SECONDS = 1.6;

/** 0..1 from a string and a number, stable. */
function hash(text: string, salt: number): number {
  let state = 2_166_136_261 ^ Math.imul(salt | 0, 0x9e3779b1);
  for (let index = 0; index < text.length; index += 1) state = Math.imul(state ^ text.charCodeAt(index), 16_777_619);
  state ^= state >>> 13;
  state = Math.imul(state, 0x5bd1e995);
  state ^= state >>> 15;
  return (state >>> 0) / 4_294_967_296;
}

export interface PlaceState {
  /** Where the door is going, 0 shut to 1 open, and from where, since when. */
  doorFrom: number;
  doorTo: number;
  doorSince: number;
  /** Whether the lights are on, and since when. */
  power: boolean;
  powerSince: number;
  /** Whether there is any power to put on: most places' is long cut off. */
  mains: boolean;
  /** The spots searched already. */
  searched: Set<string>;
  /** Whether the one thing worth having here has been had. */
  found: boolean;
}

/**
 * A place as it is found: its door as the layout left it, its lights on in a few. Or, where
 * the player has been before (placeSave.ts), as they left it: a smashed door stays open
 * whatever was saved, and lights stay off where there is no power to have left them on.
 */
export function initialPlaceState(id: string, layout: PlaceLayout, memory?: PlaceMemory): PlaceState {
  const found = layout.door.state === 'closed' ? 0 : layout.door.state === 'ajar' ? DOOR_AJAR : 1;
  const door = memory && layout.door.state !== 'smashed' ? memory.door : found;
  const mains = hash(id, 1) < MAINS_SHARE;
  return {
    doorFrom: door,
    doorTo: door,
    doorSince: -Infinity,
    // A few are lit already, flickering, which is what draws a player across the road.
    power: mains && (memory ? memory.power : hash(id, 2) < LIT_SHARE),
    powerSince: -Infinity,
    mains,
    searched: new Set(memory?.searched),
    found: memory?.found ?? false,
  };
}

/** What is remembered of a place in this state. */
export function placeMemoryOf(state: PlaceState): PlaceMemory {
  return { door: state.doorTo, power: state.power, searched: [...state.searched], found: state.found };
}

function smooth(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return clamped * clamped * (3 - 2 * clamped);
}

/** How far open the door is at clock `t`, 0 shut to 1 open. */
export function doorOpenness(state: PlaceState, t: number): number {
  return state.doorFrom + (state.doorTo - state.doorFrom) * smooth((t - state.doorSince) / DOOR_SLIDE_SECONDS);
}

/**
 * How bright tube `index` of a place is at clock `t`: 0 out, 1 full. A dead tube never
 * lights. The rest stutter for a moment after the power comes on, then burn, most of them
 * steadily with a dip now and then, a few of them failing and never steady.
 */
export function tubeLevel(id: string, index: number, tube: PlaceTube, state: PlaceState, t: number): number {
  if (!state.power || tube.dead) return 0;
  const since = t - state.powerSince;
  const salt = index * 7919;
  if (since >= 0 && since < STARTUP_SECONDS) {
    const blink = Math.floor(since * 14);
    // Later in the stutter a tube is more often lit.
    return hash(id, salt + blink) < 0.25 + (since / STARTUP_SECONDS) * 0.6 ? 1 : 0.04;
  }
  const failing = hash(id, salt + 1) < 0.3;
  const beat = Math.floor(t * (failing ? 11 : 2.5));
  const roll = hash(id, salt + 2 + beat * 31);
  if (failing) return roll < 0.4 ? 0.06 : roll < 0.55 ? 0.45 : 0.95;
  return roll < 0.04 ? 0.35 : 0.9 + hash(id, salt + 3 + beat) * 0.1;
}

/** The words of the prompt for a spot, as the HUD's 'E · ...' press. Null where there is
 * nothing to press for: a door smashed open stays open. */
export function spotPrompt(spot: PlaceSpot, layout: PlaceLayout, state: PlaceState, t: number): string | null {
  switch (spot.kind) {
    case 'door':
      if (layout.door.state === 'smashed') return null;
      return state.doorTo >= 0.95 && doorOpenness(state, t) > 0.5 ? 'E · CLOSE THE DOOR' : 'E · OPEN THE DOOR';
    case 'lights':
      return state.power ? 'E · SWITCH THE LIGHTS OFF' : 'E · TRY THE LIGHTS';
    case 'shelves':
      return 'E · SEARCH THE SHELVES';
    case 'fridge':
      return 'E · OPEN THE FRIDGE';
    case 'till':
      return 'E · CHECK THE TILL';
    case 'kitchen':
      return 'E · SEARCH THE KITCHEN';
    case 'pump':
      return 'E · TRY THE PUMP';
  }
}

const LINES: Record<Exclude<PlaceSpotKind, 'door' | 'lights'>, readonly string[]> = {
  shelves: [
    'Empty. Somebody got here first.',
    'A bag of crisps, gone soft. Not that hungry.',
    'Dust, and the price tags still on the edge.',
    'Batteries. All flat.',
    'A tin with no label. Better not.',
    'Car air fresheners. Pine. Hundreds of them.',
  ],
  fridge: [
    'Warm, dark, and it smells.',
    'Nothing but the wire shelves.',
    'A carton of milk, swollen tight. No.',
  ],
  till: [
    'The drawer is open. Not a krona in it.',
    'Receipts. The last one is from a Tuesday.',
    'A lottery ticket, unscratched. Probably nothing.',
  ],
  kitchen: [
    'Grease, gone hard in the fryer.',
    'Cold steel and a smell of old oil.',
    'A stack of paper hats. Nobody coming back for them.',
  ],
  pump: [
    'Dry. This one is empty.',
    'The nozzle clicks. Nothing comes.',
    'The screen is dead. So is the pump.',
  ],
};

interface Find {
  spot: PlaceSpotKind;
  item: ItemId;
  line: string;
}

/** The one thing worth having in each kind of place, and where it is. */
const FIND: Record<PlaceKind, Find> = {
  fuel: { spot: 'fridge', item: 'energy-drink', line: 'One can of energy drink at the back. Still sealed.' },
  shop: { spot: 'fridge', item: 'water', line: 'A bottle of water behind the others. Cold enough.' },
  diner: { spot: 'kitchen', item: 'cola', line: 'A sealed bottle of cola under the counter.' },
};
/** And where a place has none of those, the shelves have it, or failing those the till. */
const FALLBACK_FINDS: readonly Find[] = [
  { spot: 'shelves', item: 'chocolate', line: 'A chocolate bar, wedged at the back of the shelf. Still good.' },
  { spot: 'till', item: 'glucose', line: 'Under the drawer: a packet of glucose tablets, still sealed.' },
];

/** Where in a place its one find is, and what it is: none in a place with nowhere to keep one. */
function findOf(kind: PlaceKind, layout: PlaceLayout): Find | null {
  return [FIND[kind], ...FALLBACK_FINDS].find((find) => layout.spots.some((spot) => spot.kind === find.spot)) ?? null;
}

/**
 * Chances of a gun in a spot, by kind of place. Tuned so a player who searches a few
 * places has one within ten minutes: on the shipped tiles there are 25 stations and 195
 * diners, and a station's till is where a night clerk would have kept one.
 */
const GUN_CHANCE: Partial<Record<PlaceKind, Partial<Record<PlaceSpotKind, { item: 'pistol' | 'shotgun'; chance: number }>>>> = {
  fuel: { till: { item: 'pistol', chance: 0.3 } },
  shop: { till: { item: 'pistol', chance: 0.15 } },
  diner: { kitchen: { item: 'shotgun', chance: 0.25 } },
};
/** Spots that can hold ammunition, and the chances of rounds, and else of shells, and else of
 * something for the AK-47. */
const AMMO_SPOTS: ReadonlySet<PlaceSpotKind> = new Set(['till', 'kitchen', 'shelves']);
const ROUNDS_CHANCE = 0.3;
const SHELLS_CHANCE = 0.2;
const RIFLE_ROUNDS_CHANCE = 0.1;

const GUN_LOOT = {
  pistol: {
    stacks: [{ item: 'pistol', count: 1 }, { item: 'pistol-rounds', count: 6 }] as ItemStack[],
    line: 'A pistol, wrapped in a tea towel. Six rounds in it.',
  },
  shotgun: {
    stacks: [{ item: 'shotgun', count: 1 }, { item: 'shotgun-shells', count: 4 }] as ItemStack[],
    line: 'A sawn-off shotgun under the counter, and four shells.',
  },
};

/**
 * What a spot holds besides its place's find: a gun now and then, or a little
 * ammunition, or nothing. Decided by the place and the spot alone, as the find and the
 * lines are, so a place is the same on every visit and in every session.
 */
export function spotLoot(id: string, kind: PlaceKind, spot: PlaceSpot): { stacks: ItemStack[]; line: string } | null {
  const roll = hash(`${id}:${spot.id}`, 7);
  const gun = GUN_CHANCE[kind]?.[spot.kind];
  if (gun && roll < gun.chance) return { stacks: GUN_LOOT[gun.item].stacks.map((stack) => ({ ...stack })), line: GUN_LOOT[gun.item].line };
  if (!AMMO_SPOTS.has(spot.kind)) return null;
  // A second draw for the ammunition, so a till that missed its gun is not more likely to
  // hold rounds for having rolled high.
  const ammo = hash(`${id}:${spot.id}`, 9);
  const count = hash(`${id}:${spot.id}`, 8);
  if (ammo < ROUNDS_CHANCE) {
    return { stacks: [{ item: 'pistol-rounds', count: 6 + Math.floor(count * 7) }], line: 'A box of pistol rounds.' };
  }
  if (ammo < ROUNDS_CHANCE + SHELLS_CHANCE) {
    return { stacks: [{ item: 'shotgun-shells', count: 4 + Math.floor(count * 5) }], line: 'A handful of shotgun shells.' };
  }
  if (ammo < ROUNDS_CHANCE + SHELLS_CHANCE + RIFLE_ROUNDS_CHANCE) {
    return { stacks: [{ item: 'rifle-rounds', count: 15 + Math.floor(count * 16) }], line: 'A magazine, taped to the underside. For an AK-47.' };
  }
  return null;
}

/** Where a station's gas is certain to be: its first pump, or with no forecourt its shelves,
 * or its till. A player who limps in on a dry tank must not leave as they came. */
function sureGasSpot(layout: PlaceLayout): PlaceSpot | null {
  for (const kind of ['pump', 'shelves', 'till'] as const) {
    const spot = layout.spots.find((candidate) => candidate.kind === kind);
    if (spot) return spot;
  }
  return null;
}
/** The chance of any other pump having some left, and of a can on a shelf elsewhere. */
const PUMP_GAS_CHANCE = 0.45;
const SHELF_GAS_CHANCE = 0.03;

/** The gas in a spot: cans filled at a station's pumps, and once in a while one on a shelf
 * in a shop or a diner. As fixed as the rest of the loot. */
export function gasLoot(id: string, kind: PlaceKind, spot: PlaceSpot, layout: PlaceLayout): { stacks: ItemStack[]; line: string } | null {
  const roll = hash(`${id}:${spot.id}`, 11);
  if (kind === 'fuel') {
    if (sureGasSpot(layout)?.id === spot.id) {
      return {
        stacks: [{ item: 'gas-can', count: 2 }],
        line: spot.kind === 'pump' ? 'The pump coughs, and runs. Two cans full.' : 'Two gas cans in the corner. Both full.',
      };
    }
    if (spot.kind !== 'pump' || roll >= PUMP_GAS_CHANCE) return null;
    return { stacks: [{ item: 'gas-can', count: 1 }], line: 'A trickle, and then nothing. One can full.' };
  }
  if (spot.kind !== 'shelves' || roll >= SHELF_GAS_CHANCE) return null;
  return { stacks: [{ item: 'gas-can', count: 1 }], line: 'A gas can on the bottom shelf. It sloshes.' };
}

/** The chance of something for an RV's workbench on the shelves, a station's being half
 * workshop, and of cloth in a kitchen. */
const SCRAP_CHANCE: Record<PlaceKind, number> = { fuel: 0.6, shop: 0.25, diner: 0.15 };
const CLOTH_CHANCE = 0.3;

/** What there is to make things of in a spot, as fixed as the rest. */
export function partsLoot(id: string, kind: PlaceKind, spot: PlaceSpot): { stacks: ItemStack[]; line: string } | null {
  const roll = hash(`${id}:${spot.id}`, 13);
  const count = hash(`${id}:${spot.id}`, 14);
  if (spot.kind === 'shelves' && roll < SCRAP_CHANCE[kind]) {
    return { stacks: [{ item: 'scrap', count: 2 + Math.floor(count * 3) }], line: 'Pipe, brackets, a tin of screws. Worth keeping.' };
  }
  if ((spot.kind === 'shelves' || spot.kind === 'kitchen') && roll > 1 - CLOTH_CHANCE) {
    return { stacks: [{ item: 'cloth', count: 1 + Math.floor(count * 3) }], line: 'Clean towels, still folded.' };
  }
  return null;
}

/** Everything a spot holds besides its place's find. */
function spotHoldings(id: string, kind: PlaceKind, spot: PlaceSpot, layout: PlaceLayout) {
  const held = [gasLoot(id, kind, spot, layout), spotLoot(id, kind, spot), partsLoot(id, kind, spot)].filter((loot) => loot !== null);
  return held.length ? { stacks: held.flatMap(({ stacks }) => stacks), line: held.map(({ line }) => line).join(' ') } : null;
}

/** Puts what was found in the player's pockets, all of it or none: whether it went in. */
export type TakeItems = (stacks: readonly ItemStack[]) => boolean;

export interface PlaceUse {
  /** What the player says to themselves, if anything. */
  line: string | null;
  /** What went into the player's pockets. */
  took: readonly ItemStack[];
}

const NO_ROOM = 'No room to carry it.';
const NOTHING: readonly ItemStack[] = [];

/**
 * Pressing E at a spot at clock `t`: the door slides, the lights are tried, a spot is
 * searched. Changes `state`, and says what came of it.
 */
export function pressSpot(
  id: string,
  kind: PlaceKind,
  spot: PlaceSpot,
  layout: PlaceLayout,
  state: PlaceState,
  t: number,
  take: TakeItems,
): PlaceUse {
  if (spot.kind === 'door') {
    if (layout.door.state === 'smashed') return { line: null, took: NOTHING };
    const now = doorOpenness(state, t);
    state.doorFrom = now;
    state.doorTo = state.doorTo >= 0.95 && now > 0.5 ? 0 : 1;
    state.doorSince = t;
    return { line: null, took: NOTHING };
  }
  if (spot.kind === 'lights') {
    if (!state.mains) return { line: 'Nothing. The power is off.', took: NOTHING };
    state.power = !state.power;
    state.powerSince = t;
    return { line: state.power ? 'The tubes stutter, and catch.' : null, took: NOTHING };
  }
  const again = state.searched.has(spot.id);
  const find = findOf(kind, layout);
  // Taken before the place is told anything: a find with no room for it stays where it
  // is, its spot unsearched, so the player can come back for it with a pocket free.
  if (find && spot.kind === find.spot && !state.found) {
    // The find's spot keeps whatever else it holds too, handed over with the find: a diner's
    // kitchen is both where its cola is and the one place a shotgun can be, and a find spot
    // that rolled nothing else left the shotgun nowhere to be found.
    const extra = spotHoldings(id, kind, spot, layout);
    const stacks = [{ item: find.item, count: 1 }, ...(extra?.stacks ?? [])];
    if (!take(stacks)) return { line: NO_ROOM, took: NOTHING };
    state.found = true;
    state.searched.add(spot.id);
    return { line: extra ? `${find.line} ${extra.line}` : find.line, took: stacks };
  }
  if (again) return { line: 'Nothing else here.', took: NOTHING };
  const loot = spotHoldings(id, kind, spot, layout);
  if (loot) {
    if (!take(loot.stacks)) return { line: NO_ROOM, took: NOTHING };
    state.searched.add(spot.id);
    return { line: loot.line, took: loot.stacks };
  }
  state.searched.add(spot.id);
  const lines = LINES[spot.kind];
  return { line: lines[Math.floor(hash(`${id}:${spot.id}`, 5) * lines.length) % lines.length], took: NOTHING };
}

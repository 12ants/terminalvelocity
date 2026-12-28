/**
 * Health: the walker's, and the ledger of what the weapons have done to the world's
 * property.
 *
 * The walker is never killed outright. At zero it is knocked down: the enemies round it
 * are cleared, its health comes back, and nothing spawns for a moment. There is no save
 * to lose and no checkpoint to return to, so a game over would only mean a reload.
 */
import type { PropKind } from '@/world/props/propProfiles';
import type { GtaVehicleKind } from '@/game/vehicles/gtaVehicleCatalog';

export const PLAYER_HEALTH = {
  max: 100,
  /** Seconds unhurt before health starts to come back. */
  regenDelay: 4,
  regenPerSecond: 8,
  /** Seconds after a knock-down before enemies spawn again. */
  downedPause: 6,
} as const;

export interface PlayerHealth {
  hp: number;
  max: number;
  /** Clock seconds of the last hit taken. */
  hurtAt: number;
  /** Times knocked down this session. */
  downs: number;
}

export function createPlayerHealth(): PlayerHealth {
  return { hp: PLAYER_HEALTH.max, max: PLAYER_HEALTH.max, hurtAt: Number.NEGATIVE_INFINITY, downs: 0 };
}

/** Takes `amount` off, and returns true if that knocked the walker down. A knock-down
 * refills health at once, so the caller only has to clear the enemies. */
export function hurtPlayer(health: PlayerHealth, amount: number, now: number): boolean {
  if (amount <= 0) return false;
  health.hurtAt = now;
  health.hp -= amount;
  if (health.hp > 0) return false;
  health.hp = health.max;
  health.downs += 1;
  return true;
}

export function stepPlayerHealth(health: PlayerHealth, now: number, dt: number): void {
  if (health.hp >= health.max || now - health.hurtAt < PLAYER_HEALTH.regenDelay) return;
  health.hp = Math.min(health.max, health.hp + PLAYER_HEALTH.regenPerSecond * dt);
}

/**
 * Hit points of each kind of street furniture before it is knocked over. Roughly in
 * line with how hard each is to knock over with a car (propProfiles.ts), so a post box
 * goes in two crowbar hits and a tree takes a magazine. A fountain is masonry, and the
 * prop layer already keeps it static whatever hits it.
 */
export const PROP_HEALTH: Record<PropKind, number> = {
  tree: 160,
  'street-light': 70,
  'traffic-signal': 60,
  mailbox: 45,
  'bus-stop': 110,
  fountain: Number.POSITIVE_INFINITY,
  bench: 50,
  'small-furniture': 35,
  mast: 90,
  'no-sign': 55,
  railing: 80,
  'park-fence': 30,
  goal: 80,
  hoop: 70,
};

/** Hit points of each spawnable vehicle before it is wrecked. */
export const VEHICLE_HEALTH: Record<GtaVehicleKind, number> = {
  sedan: 150,
  helicopter: 120,
  airplane: 100,
  winnebago: 260,
  // The ambient cars are ordinary saloons.
  traffic: 150,
  boat: 160,
};

/** What a hit did to something with hit points. */
export type DamageOutcome = 'hit' | 'destroyed' | 'immune' | 'spent';

export interface DamageLedger {
  /** Takes `amount` off the thing called `id`, which starts at `maxHp`. */
  hit(id: string, maxHp: number, amount: number): DamageOutcome;
  remaining(id: string, maxHp: number): number;
  /** How many things have been destroyed. */
  destroyedCount(): number;
}

/**
 * Remembers damage by id. Prop ids are stable across rebuilds (propLayer.ts keys its
 * knocked-over poses the same way), so a lamp shot twice, walked away from and come back
 * to still needs only the third shot.
 */
export function createDamageLedger(): DamageLedger {
  const remaining = new Map<string, number>();
  let destroyed = 0;
  return {
    hit(id, maxHp, amount) {
      if (!Number.isFinite(maxHp)) return 'immune';
      const before = remaining.get(id) ?? maxHp;
      if (before <= 0) return 'spent';
      const after = Math.max(0, before - amount);
      remaining.set(id, after);
      if (after > 0) return 'hit';
      destroyed += 1;
      return 'destroyed';
    },
    remaining: (id, maxHp) => remaining.get(id) ?? maxHp,
    destroyedCount: () => destroyed,
  };
}

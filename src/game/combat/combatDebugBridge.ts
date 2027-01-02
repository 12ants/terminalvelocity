/**
 * window.__TERMINALVELOCITY_COMBAT__: the fight's state and a way to put an enemy in front of the
 * walker, for the Playwright check that a weapon kills one (e2e/combat.spec.ts). Spawning
 * is otherwise on a ring 24-40 m out, which under software WebGL is a minute of walk.
 *
 * Installed only under ?dev=1, like the bus rider bridge, so a player never receives it.
 */
import { isDevModeRequested } from '@/game/devMode';
import type { CombatReading } from './combatSystem';
import type { EnemyKind } from './enemies';
import type { Inventory } from '@/game/inventory/inventory';
import type { ItemId } from '@/game/inventory/items';

export interface TerminalVelocityCombatSnapshot extends CombatReading {
  /** Each enemy still up, and how far it is from the walker. */
  enemyList: Array<{ id: number; kind: EnemyKind; x: number; z: number; hp: number; distance: number }>;
  /** Attacks made so far, with any weapon. */
  shots: number;
  /** The zombie horde: how many are up, and how far off the ground the highest stands. */
  horde: { alive: number; highest: number };
  /** What the last attack landed on (CombatSystem.lastHit). */
  lastHit: { what: string | null; distance: number; pitch: number } | null;
}

export interface TerminalVelocityCombatBridge {
  schemaVersion: 1;
  get(): TerminalVelocityCombatSnapshot | null;
  /** Puts an enemy `distance` metres ahead of the walker. False when not on foot. */
  spawnAhead(distance: number, kind?: EnemyKind): boolean;
  /** Puts items in the inventory, as a find would: false when they do not fit. */
  give(item: ItemId, count: number): boolean;
  /** What is carried now. */
  inventory(): Inventory;
}

declare global {
  interface Window {
    __TERMINALVELOCITY_COMBAT__?: TerminalVelocityCombatBridge;
  }
}

interface InstallCombatDebugBridgeOptions {
  target?: Window & { __TERMINALVELOCITY_COMBAT__?: TerminalVelocityCombatBridge };
  search?: string;
  get: TerminalVelocityCombatBridge['get'];
  spawnAhead: TerminalVelocityCombatBridge['spawnAhead'];
  give: TerminalVelocityCombatBridge['give'];
  inventory: TerminalVelocityCombatBridge['inventory'];
}

/** Installs the bridge under ?dev=1 and returns what removes it, or null without. */
export function installCombatDebugBridge({
  target = window,
  search = target.location.search,
  get,
  spawnAhead,
  give,
  inventory,
}: InstallCombatDebugBridgeOptions): (() => void) | null {
  if (!isDevModeRequested(search)) return null;
  const bridge: TerminalVelocityCombatBridge = {
    schemaVersion: 1,
    get: () => get(),
    spawnAhead: (distance, kind) => spawnAhead(distance, kind),
    give: (item, count) => give(item, count),
    inventory: () => inventory(),
  };
  target.__TERMINALVELOCITY_COMBAT__ = bridge;
  return () => {
    if (target.__TERMINALVELOCITY_COMBAT__ === bridge) delete target.__TERMINALVELOCITY_COMBAT__;
  };
}

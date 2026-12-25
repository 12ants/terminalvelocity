import { expect, type Page } from '@playwright/test';

import type { TerminalVelocityBusRiderSnapshot } from '../src/game/vehicles/busRiderDebugBridge';

/** Half the bus body's width in the world: busGeometry's HALF_WIDTH (1.34) through the
 * body's scale (BUS_SCALE, 1.12). Duplicated, like the walk speeds in the other specs, so
 * the check is against the number rather than with it. */
export const BUS_HALF_WIDTH = 1.34 * 1.12;

/** The on-foot player's position in the parked bus's own frame, the same transform the
 * runtime's shell clamp uses: +x is the bus's left, the door is on -x. */
export function busLocal(state: TerminalVelocityBusRiderSnapshot): { x: number; z: number } {
  const cos = Math.cos(state.bus.rotationY);
  const sin = Math.sin(state.bus.rotationY);
  const dx = state.person.x - state.bus.x;
  const dz = state.person.z - state.bus.z;
  return { x: dx * cos - dz * sin, z: dx * sin + dz * cos };
}

/**
 * The moment the ride hands the player to foot, they must stand outside the door on the
 * kerb side, not in the aisle. Read at the first snapshot that says `foot`, while the
 * bus is still waiting at the stop, so its pose is the one the walk was laid out in.
 */
export async function expectSetDownOutsideTheBus(page: Page): Promise<TerminalVelocityBusRiderSnapshot> {
  const state = await page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__!.get()!);
  expect(state.mode).toBe('foot');
  expect(state.insideBus).toBe(false);
  const local = busLocal(state);
  console.log(`set down at bus-local (${local.x.toFixed(2)}, ${local.z.toFixed(2)}), phase ${state.phase}`);
  // Kerb side and clear of the body.
  expect(local.x).toBeLessThan(-BUS_HALF_WIDTH);
  return state;
}

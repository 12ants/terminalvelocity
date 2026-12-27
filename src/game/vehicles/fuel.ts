/**
 * Gas: how much a vehicle's tank holds, what driving it burns, and what is left of the
 * controls once it is dry. Pure, so the runtime only has to call it once a tick for the one
 * vehicle being driven; a parked vehicle burns nothing.
 *
 * The rates are a game's, not an engine's: a full car crosses the city about once (some
 * 15 km, ten minutes flat out), so filling stations matter within a session.
 */
import type { GtaVehicleControls } from './gtaFlight';
import type { GtaVehicleKind } from './gtaVehicleCatalog';

interface Tank {
  /** What it holds, litres. */
  litres: number;
  /** Litres a second with the engine turning over, and on top of that at full throttle. */
  idle: number;
  throttle: number;
}

/** 'car' is the game's own car, which is not one of the spawned vehicles. */
export type FuelKind = GtaVehicleKind | 'car';

const CAR_TANK: Tank = { litres: 45, idle: 0.006, throttle: 0.07 };

export const TANKS: Readonly<Record<FuelKind, Tank>> = {
  car: CAR_TANK,
  sedan: CAR_TANK,
  traffic: CAR_TANK,
  winnebago: { litres: 100, idle: 0.012, throttle: 0.15 },
  // Always working to stay up, so most of what it burns it burns hovering.
  helicopter: { litres: 120, idle: 0.12, throttle: 0.08 },
  airplane: { litres: 90, idle: 0.01, throttle: 0.14 },
  boat: { litres: 60, idle: 0.006, throttle: 0.08 },
};

/** Shift burns this many times what full throttle does. */
const BOOST_BURN = 2;
/** What one gas can pours in, litres: two and a half minutes of road. */
export const GAS_CAN_LITRES = 10;
/** Share of a tank under which the gauge warns. */
export const LOW_FUEL_SHARE = 0.15;
/** Faster than this, m/s, nobody is standing at the filler with a can. */
export const REFUEL_MAX_SPEED = 2;

/** What an ambient car, or a moored boat, was left with, litres, from a 0..1 roll: never full, never dry. */
export function leftoverFuel(roll: number, kind: 'traffic' | 'boat' = 'traffic'): number {
  return TANKS[kind].litres * (0.15 + Math.min(1, Math.max(0, roll)) * 0.5);
}

/** The tank after `dt` seconds of these controls. */
export function burnFuel(kind: FuelKind, litres: number, controls: Pick<GtaVehicleControls, 'forward' | 'boost' | 'climb'>, dt: number): number {
  const tank = TANKS[kind];
  // The airplane's throttle is Shift alone, its stick only pitches; the rest burn by the stick.
  const effort = kind === 'airplane' ? (controls.boost ? 1 : 0)
    : Math.min(1, Math.max(Math.abs(controls.forward), Math.max(0, controls.climb))) * (controls.boost ? BOOST_BURN : 1);
  return Math.max(0, litres - (tank.idle + tank.throttle * effort) * dt);
}

/**
 * What a dry vehicle still does. A car steers, brakes and rolls: the stick held against the
 * way it is rolling is its brake (gtaSedanPhysics.ts), so that much of it stays. An airplane
 * glides. A helicopter comes down under its turning rotor, steerable, rather than dropping
 * out of the sky with the player in it.
 */
export function dryControls(kind: FuelKind, controls: GtaVehicleControls, forwardSpeed: number): GtaVehicleControls {
  if (kind === 'helicopter') return { ...controls, boost: false, climb: -1 };
  if (kind === 'airplane') return { ...controls, boost: false };
  const braking = controls.forward * forwardSpeed < 0 && Math.abs(forwardSpeed) > 0.5;
  return { ...controls, boost: false, forward: braking ? controls.forward : 0 };
}

/** The tank with a can poured in, or null when there is not room for most of one: a can is
 * poured whole, and one lost into a full tank would be a can thrown away. */
export function pourCan(kind: FuelKind, litres: number): number | null {
  const { litres: full } = TANKS[kind];
  if (full - litres < GAS_CAN_LITRES / 2) return null;
  return Math.min(full, litres + GAS_CAN_LITRES);
}

/** What the gauge shows. */
export interface FuelReading {
  /** 0..100, whole. */
  percent: number;
  low: boolean;
  empty: boolean;
  /** Gas cans carried. */
  cans: number;
  /** Whether a can would go in. */
  room: boolean;
}

export function fuelReading(kind: FuelKind, litres: number, cans: number): FuelReading {
  const share = litres / TANKS[kind].litres;
  return {
    // Up, so a gauge at 0 is a dry tank and never a nearly dry one.
    percent: Math.ceil(share * 100),
    low: share <= LOW_FUEL_SHARE,
    empty: litres <= 0,
    cans,
    room: pourCan(kind, litres) !== null,
  };
}

export function sameFuelReading(a: FuelReading | null, b: FuelReading | null): boolean {
  if (!a || !b) return a === b;
  return a.percent === b.percent && a.empty === b.empty && a.low === b.low && a.cans === b.cans && a.room === b.room;
}

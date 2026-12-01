export type BusPhase =
  | 'hidden'
  | 'driving'
  | 'braking'
  | 'door-opening'
  | 'alighting'
  | 'waiting'
  | 'departing';

export interface BusLifecycleState {
  phase: BusPhase;
  phaseSeconds: number;
  alightProgress: number;
  departureMeters: number;
}

interface BusLifecycleInput {
  dt: number;
  speed: number;
  doorOpenFraction: number;
  stopReached: boolean;
  requestedStop: boolean;
  busOffscreen: boolean;
  requestedStart?: boolean;
  /** How long this walk off takes: it is timed by its route (alightPath.ts), since a rider
   * at the door has less far to go than one at the front. ALIGHT_SECONDS when not given. */
  alightSeconds?: number;
}

/** Whether getting off has been asked for and the rider is not off yet: from the request,
 * through pulling in and the doors, to the end of alighting. What the stop lamp shows. */
export function isStopRequestedPhase(phase: BusPhase): boolean {
  return phase === 'braking' || phase === 'door-opening' || phase === 'alighting';
}

const ALIGHT_SECONDS = 2.2;
const WAIT_SECONDS = 2.5;
const DEPARTURE_DISTANCE = 80;

export function createBusLifecycle(): BusLifecycleState {
  return {
    phase: 'hidden',
    phaseSeconds: 0,
    alightProgress: 0,
    departureMeters: 0,
  };
}

/**
 * Whether the ride has let go of the player: there is no bus, or the bus has set them down
 * at the kerb and is only waiting or pulling away. Until then the ride writes the player's
 * pose every tick, so teleporting, a random spawn, summoning the car or boarding another
 * ride would be undone or fight it. After it, the departing bus is scenery: waiting for it
 * to drive eighty metres off left every one of those silently dead for several seconds
 * after getting off.
 */
export function canRelocateWorld(state: BusLifecycleState): boolean {
  return state.phase === 'hidden' || state.phase === 'waiting' || state.phase === 'departing';
}

function enterPhase(state: BusLifecycleState, phase: BusPhase): BusLifecycleState {
  return { ...state, phase, phaseSeconds: 0 };
}

export function advanceBusLifecycle(
  state: BusLifecycleState,
  input: BusLifecycleInput,
): BusLifecycleState {
  const dt = Math.max(0, input.dt);

  switch (state.phase) {
    case 'hidden':
      return input.requestedStart
        ? { ...createBusLifecycle(), phase: 'driving' }
        : createBusLifecycle();
    case 'driving':
      if (input.requestedStop || input.stopReached) return enterPhase(state, 'braking');
      return { ...state, phaseSeconds: state.phaseSeconds + dt };
    case 'braking':
      if (input.stopReached && input.speed <= 0.02) return enterPhase(state, 'door-opening');
      return { ...state, phaseSeconds: state.phaseSeconds + dt };
    case 'door-opening':
      if (input.doorOpenFraction >= 0.95) return enterPhase(state, 'alighting');
      return { ...state, phaseSeconds: state.phaseSeconds + dt };
    case 'alighting': {
      const seconds = input.alightSeconds !== undefined && input.alightSeconds > 0 ? input.alightSeconds : ALIGHT_SECONDS;
      const alightProgress = Math.min(1, state.alightProgress + dt / seconds);
      if (alightProgress >= 1) {
        return {
          ...enterPhase(state, 'waiting'),
          alightProgress: 1,
        };
      }
      return {
        ...state,
        phaseSeconds: state.phaseSeconds + dt,
        alightProgress,
      };
    }
    case 'waiting': {
      const phaseSeconds = state.phaseSeconds + dt;
      if (phaseSeconds >= WAIT_SECONDS) return enterPhase(state, 'departing');
      return { ...state, phaseSeconds };
    }
    case 'departing': {
      const departureMeters = state.departureMeters + Math.max(0, input.speed) * dt;
      if (departureMeters >= DEPARTURE_DISTANCE || input.busOffscreen) {
        return createBusLifecycle();
      }
      return {
        ...state,
        phaseSeconds: state.phaseSeconds + dt,
        departureMeters,
      };
    }
  }
}

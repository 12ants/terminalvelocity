/**
 * A remote player's recent positions, and where to draw them at a given moment.
 *
 * States arrive ten times a second with network jitter on top, so drawing the latest one
 * would move a peer in visible 100ms hops, and late packets would make it stutter back.
 * Instead each peer is drawn INTERPOLATION_DELAY_MS in the past, between the two samples
 * either side of that moment, which is almost always a pair that has already arrived.
 *
 * `sampleAt` is a pure function of the buffer and the clock it is given, never an
 * accumulator, like everything else that animates (setAnimationTime): a dropped frame
 * changes nothing about where a peer is drawn.
 */

export interface Snapshot {
  /** Local receive time, ms. The sender's clock is never trusted or compared. */
  t: number;
  x: number;
  y: number;
  z: number;
  h: number;
  /** PlayerMode and vehicle kind as of this state. Optional so a sample from before they
   * were carried still reads; the reader keeps what it had. */
  m?: string;
  k?: string | null;
  /** Pitch and roll of the vehicle, radians; blended like the heading. */
  p?: number;
  l?: number;
  /** Which ambient-car model a 'traffic' ride is: a step, like the mode. */
  v?: number | null;
}

/** Two send intervals (125 ms) and a bit: one late event still finds a sample past the moment. */
export const INTERPOLATION_DELAY_MS = 300;
/** Past the newest sample a peer coasts on its last velocity for this long, then stops.
 * Longer, and a peer whose tab went into the background glides off through a building. */
const MAX_EXTRAPOLATION_MS = 250;
/** Enough to cover the delay at the send rate with room for bursts; older ones are dead. */
const MAX_SNAPSHOTS = 16;
/** A jump this far between samples is a teleport, not motion: draw it as a cut instead of
 * a streak across the city. */
export const TELEPORT_METERS = 60;

export function wrapAngle(radians: number): number {
  return Math.atan2(Math.sin(radians), Math.cos(radians));
}

function lerp(a: number, b: number, f: number): number {
  return a + (b - a) * f;
}

export class SnapshotBuffer {
  private readonly snapshots: Snapshot[] = [];

  get size(): number {
    return this.snapshots.length;
  }

  get latest(): Snapshot | null {
    return this.snapshots[this.snapshots.length - 1] ?? null;
  }

  push(snapshot: Snapshot): void {
    const last = this.latest;
    // Out of order or a duplicate timestamp: dropping it is cheaper than sorting, and the
    // next one is a tenth of a second away.
    if (last && snapshot.t <= last.t) return;
    if (last && Math.hypot(snapshot.x - last.x, snapshot.z - last.z) > TELEPORT_METERS) {
      this.snapshots.length = 0;
    }
    this.snapshots.push(snapshot);
    if (this.snapshots.length > MAX_SNAPSHOTS) this.snapshots.shift();
  }

  /** Where the peer is drawn at local time `now`, written into `out`; false while the
   * buffer is empty. */
  sampleAt(now: number, out: Omit<Snapshot, 't'>): boolean {
    const list = this.snapshots;
    if (list.length === 0) return false;
    const at = now - INTERPOLATION_DELAY_MS;
    const first = list[0];
    if (list.length === 1 || at <= first.t) {
      copy(first, out);
      return true;
    }
    for (let i = list.length - 1; i > 0; i--) {
      const a = list[i - 1];
      const b = list[i];
      if (at >= a.t && at <= b.t) {
        const f = (at - a.t) / (b.t - a.t);
        out.x = lerp(a.x, b.x, f);
        out.y = lerp(a.y, b.y, f);
        out.z = lerp(a.z, b.z, f);
        out.h = wrapAngle(a.h + wrapAngle(b.h - a.h) * f);
        // A mode is a step, not a blend: it changes when the position that goes with it
        // is reached, so a box never appears before the peer is at the car.
        out.m = a.m;
        out.k = a.k;
        out.v = a.v;
        out.p = lerp(a.p ?? 0, b.p ?? 0, f);
        out.l = lerp(a.l ?? 0, b.l ?? 0, f);
        return true;
      }
    }
    const a = list[list.length - 2];
    const b = list[list.length - 1];
    const span = b.t - a.t;
    const ahead = Math.min(at - b.t, MAX_EXTRAPOLATION_MS);
    const f = span > 0 ? ahead / span : 0;
    out.x = b.x + (b.x - a.x) * f;
    out.y = b.y + (b.y - a.y) * f;
    out.z = b.z + (b.z - a.z) * f;
    out.h = b.h;
    out.m = b.m;
    out.k = b.k;
    out.v = b.v;
    out.p = b.p ?? 0;
    out.l = b.l ?? 0;
    return true;
  }
}

function copy(from: Snapshot, out: Omit<Snapshot, 't'>): void {
  out.x = from.x;
  out.y = from.y;
  out.z = from.z;
  out.h = from.h;
  out.m = from.m;
  out.k = from.k;
  out.v = from.v;
  out.p = from.p ?? 0;
  out.l = from.l ?? 0;
}

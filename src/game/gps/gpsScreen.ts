/**
 * The GPS's screen: a small round map in the menus' own black and white, the way the player
 * faces up, with the way to go as its one bright line. Only the lines are drawn here, on
 * nothing: the page puts the see-through dial behind them (ui/components/gps.css).
 *
 * A 2D canvas beside the scene, not a second render of it: another pass over the world is
 * what a phone's graphics chip has no room for. The streets are drawn once to a sheet wider
 * than the screen and only turned and slid from then on, until the player nears its edge.
 */
import type { LocalPoint, WorldData, WorldRoad } from '@/world/types';
import type { LookTarget, LookTargets } from '@/game/lookFor';
import { distanceWords } from '@/game/placeTags';
import { alongRoute } from './gpsRoute';

/** The dial's width in the units everything here is drawn in, which are the page's pixels at
 * its largest. */
const DIAL = 132;
/** Canvas pixels to a unit, so its thin lines are as sharp as the menus on a phone. */
const DENSITY = 2;
/** The canvas's own pixels a side. */
export const GPS_PIXELS = DIAL * DENSITY;
/** Metres from the middle of the dial to its edge. */
export const GPS_SPANS = { near: 150, mid: 350, far: 800 } as const;
export type GpsSpan = keyof typeof GPS_SPANS;

const REDRAW_MS = 100;
/** The sheet's half-width in spans: the dial takes one, the rest is slack to move in. */
const SHEET_REACH = 2;
const SHEET_SLACK = SHEET_REACH - 1;
const GOAL_MARGIN = 10;

/** One hue in steps, the menus' text (--game-ui-text) and black. The way is told from the
 * streets by weight and by its dark edge, since there is no colour to tell it by. */
const INK = {
  water: 'rgba(238,238,234,.13)', path: 'rgba(238,238,234,.26)', minor: 'rgba(238,238,234,.46)',
  major: 'rgba(238,238,234,.74)', bright: '#ffffff', edge: 'rgba(8,8,8,.85)',
};
const MAJOR = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);

/** The one being led to: the one picked, or else the nearest. */
export function goalOf({ places, pickedId }: LookTargets, x: number, z: number): LookTarget | null {
  const picked = places.find((place) => place.id === pickedId);
  if (picked) return picked;
  let nearest: LookTarget | null = null;
  let least = Infinity;
  for (const place of places) {
    const distance = Math.hypot(place.x - x, place.z - z);
    if (distance < least) [nearest, least] = [place, distance];
  }
  return nearest;
}

/** A world offset from the player as pixels from the middle of the screen, with `heading`
 * (forward is sin, cos) pointing up. */
export function toScreen(dx: number, dz: number, heading: number, scale: number): { x: number; y: number } {
  const sin = Math.sin(heading);
  const cos = Math.cos(heading);
  return { x: (dz * sin - dx * cos) * scale, y: -(dx * sin + dz * cos) * scale };
}

export interface GpsScreen {
  setRoute(path: readonly LocalPoint[] | null): void;
  setSpan(span: GpsSpan): void;
  update(timeMs: number, data: WorldData | null, x: number, z: number, heading: number, look: LookTargets | null): void;
}

function strokeWays(ctx: CanvasRenderingContext2D, ways: readonly WorldRoad[], colour: string, width: number, wanted: (road: WorldRoad) => boolean) {
  ctx.beginPath();
  for (const road of ways) {
    if (road.structure === 'tunnel' || !wanted(road)) continue;
    road.points.forEach((point, index) => (index ? ctx.lineTo(point.x, point.z) : ctx.moveTo(point.x, point.z)));
  }
  ctx.strokeStyle = colour;
  ctx.lineWidth = width;
  ctx.stroke();
}

/** `container` holds the canvas and the two lines of words, by their data attributes. */
export function createGpsScreen(container: HTMLElement): GpsScreen | null {
  const canvas = container.querySelector<HTMLCanvasElement>('[data-gps-map]');
  const ctx = canvas?.getContext('2d');
  const nameLine = container.querySelector<HTMLElement>('[data-gps-name]');
  const noteLine = container.querySelector<HTMLElement>('[data-gps-note]');
  const sheet = document.createElement('canvas');
  sheet.width = sheet.height = GPS_PIXELS * SHEET_REACH;
  const sheetCtx = sheet.getContext('2d');
  if (!canvas || !ctx || !sheetCtx || !nameLine || !noteLine) return null;

  let route: readonly LocalPoint[] | null = null;
  let span: number = GPS_SPANS.mid;
  let drawnAt = -Infinity;
  /** What the sheet shows, and where its middle is. */
  let sheetOf: { data: WorldData; span: number; x: number; z: number } | null = null;
  const words = (line: HTMLElement, text: string) => {
    if (line.textContent !== text) line.textContent = text;
  };

  const drawSheet = (data: WorldData, x: number, z: number) => {
    const scale = sheet.width / 2 / (span * SHEET_REACH);
    sheetCtx.setTransform(1, 0, 0, 1, 0, 0);
    sheetCtx.clearRect(0, 0, sheet.width, sheet.height);
    sheetCtx.setTransform(scale, 0, 0, scale, sheet.width / 2 - x * scale, sheet.height / 2 - z * scale);
    sheetCtx.lineJoin = 'round';
    sheetCtx.fillStyle = INK.water;
    for (const area of data.water) {
      sheetCtx.beginPath();
      for (const ring of area.rings) {
        ring.forEach((point, index) => (index ? sheetCtx.lineTo(point.x, point.z) : sheetCtx.moveTo(point.x, point.z)));
        sheetCtx.closePath();
      }
      sheetCtx.fill('evenodd');
    }
    const reach = span * SHEET_REACH;
    const near = data.roads.filter(({ points }) => {
      let west = Infinity, east = -Infinity, north = Infinity, south = -Infinity;
      for (const point of points) {
        west = Math.min(west, point.x); east = Math.max(east, point.x);
        north = Math.min(north, point.z); south = Math.max(south, point.z);
      }
      return west < x + reach && east > x - reach && north < z + reach && south > z - reach;
    });
    const unit = DENSITY / scale;
    // From far off the footpaths would run together into one grey.
    if (span < GPS_SPANS.far) strokeWays(sheetCtx, near, INK.path, unit, (road) => road.kind === 'path');
    strokeWays(sheetCtx, near, INK.minor, unit * 1.2, (road) => road.kind !== 'path' && !MAJOR.has(road.kind));
    strokeWays(sheetCtx, near, INK.major, unit * 2.2, (road) => MAJOR.has(road.kind));
    sheetOf = { data, span, x, z };
    return sheetOf;
  };

  return {
    setRoute(path) {
      route = path;
    },
    setSpan(next) {
      span = GPS_SPANS[next];
    },
    update(timeMs, data, x, z, heading, look) {
      if (!data) return;
      if (timeMs >= drawnAt && timeMs - drawnAt < REDRAW_MS) return;
      drawnAt = timeMs;
      const slack = span * SHEET_SLACK;
      let shown = sheetOf;
      if (!shown || shown.data !== data || shown.span !== span
        || Math.hypot(x - shown.x, z - shown.z) > slack) shown = drawSheet(data, x, z);

      const middle = GPS_PIXELS / 2;
      const scale = middle / span;
      const unit = DENSITY / scale;
      const sin = Math.sin(heading);
      const cos = Math.cos(heading);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, GPS_PIXELS, GPS_PIXELS);
      // toScreen as a matrix, over world metres.
      ctx.setTransform(-cos * scale, -sin * scale, sin * scale, -cos * scale,
        middle + (x * cos - z * sin) * scale, middle + (x * sin + z * cos) * scale);
      const reach = span * SHEET_REACH;
      ctx.drawImage(sheet, shown.x - reach, shown.z - reach, reach * 2, reach * 2);

      const goal = look && goalOf(look, x, z);
      const along = goal && route ? alongRoute(route, x, z) : null;
      if (along && route) {
        ctx.beginPath();
        ctx.moveTo(x, z);
        ctx.lineTo(along.x, along.z);
        for (let index = along.index + 1; index < route.length; index += 1) ctx.lineTo(route[index].x, route[index].z);
        ctx.lineJoin = 'round';
        ctx.strokeStyle = INK.edge;
        ctx.lineWidth = unit * 6.5;
        ctx.stroke();
        ctx.strokeStyle = INK.bright;
        ctx.lineWidth = unit * 3.2;
        ctx.stroke();
      }
      ctx.setTransform(DENSITY, 0, 0, DENSITY, middle, middle);
      const limit = DIAL / 2 - GOAL_MARGIN;
      const north = toScreen(0, -1, heading, limit);
      ctx.fillStyle = INK.bright;
      ctx.font = '700 10px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('N', north.x, north.y);
      if (goal) {
        const at = toScreen(goal.x - x, goal.z - z, heading, scale / DENSITY);
        // Off the dial it stands on the edge, on the side to turn to.
        const pull = Math.min(1, limit / Math.max(Math.hypot(at.x, at.y), 1e-6));
        ctx.beginPath();
        ctx.arc(at.x * pull, at.y * pull, 5, 0, Math.PI * 2);
        ctx.fillStyle = INK.bright;
        ctx.strokeStyle = INK.edge;
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.fill();
        // A ring, where the player is a solid arrow.
        ctx.beginPath();
        ctx.arc(at.x * pull, at.y * pull, 2, 0, Math.PI * 2);
        ctx.fillStyle = INK.edge;
        ctx.fill();
      }
      ctx.beginPath();
      ctx.moveTo(0, -8);
      ctx.lineTo(6, 7);
      ctx.lineTo(0, 3.5);
      ctx.lineTo(-6, 7);
      ctx.closePath();
      ctx.strokeStyle = INK.edge;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = INK.bright;
      ctx.fill();

      words(nameLine, goal ? goal.name : 'No goal set');
      words(noteLine, goal
        ? distanceWords(along ? along.off + along.remaining : Math.hypot(goal.x - x, goal.z - z))
        : 'Press to set one');
    },
  };
}

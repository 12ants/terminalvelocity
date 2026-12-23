/**
 * Where a square is wide enough to be laid as one: the setts and slabs its own paving is
 * drawn in, inside the pavement's plain slabs (pavements.ts draws both).
 *
 * The map's squares are part of the sidewalk (roadSurface.ts' SurfaceArea), so one the size
 * of a block was the same grey slabs as the pavement round it, whose joints are gone a few
 * metres away: a flat sheet. The rule is one for every square:
 *
 *     inside its edge, wherever it is more than a street's pavement across,
 *     it is laid in a frame of its own, turned to its own longest sides,
 *     and what is left round it stays pavement, as the border real squares have.
 *
 * Nothing here is drawn: the sidewalk's triangles are cut along these outlines
 * (sidewalks.ts), so a square costs the triangles its outline adds and no draw call.
 */
import { pointInFootprint } from '@/world/geo';
import { offsetPaths, polygonArea, polygonPaths, ringsToPaths, toPolygons, type Box, type ClipPaths } from './polygonOps';
import type { SurfaceArea } from './roadSurface';
import type { LocalPoint } from '@/world/types';

/** Two pieces of one square, cut at a map tile's edge, meet along it to the centimetre: moved
 * out by this first, they are one. */
const JOIN = 0.3;
/** Plain pavement left round a square, metres. */
const BORDER = 0.7;
/** A square narrower than twice this inside its border, or an arm of one, stays pavement. */
const HALF_WIDTH = 1.6;
/** So does one smaller than this, square metres: a widening of the pavement at a door. */
const MIN_AREA = 150;
/** Squares smaller than this are laid in setts, as old and small ones are; of the larger,
 * every other one is. */
const SETTS_AREA = 2_500;
/** The frame turns by whole steps of this, so outlines a little apart agree. */
const TURN_STEP = Math.PI / 60;

/** 0: fields of small granite setts between bands of slabs. 1: large slabs, bands darker. */
export type SquareStyle = 0 | 1;

export interface SquareField {
  box: Box;
  rings: LocalPoint[][];
  style: SquareStyle;
  /** The frame it is laid in: its middle, and the way its sides run. */
  x: number;
  z: number;
  cos: number;
  sin: number;
}

export interface SquareFields {
  /** The outlines that reach into the box, to cut the paving along. */
  outlinesIn(box: Box): ClipPaths;
  /** The field at (x, z), or null on plain pavement. */
  at(x: number, z: number): SquareField | null;
  /** A number that differs when what lies in the box does. */
  signatureIn(box: Box): number;
}

/** The way most of an outline runs, by a quarter turn: each side's direction times four, so
 * opposite and square sides count together, weighted by its length. */
function turnOf(ring: readonly LocalPoint[]): number {
  let along = 0;
  let across = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    const angle = 4 * Math.atan2(b.z - a.z, b.x - a.x);
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    along += Math.cos(angle) * length;
    across += Math.sin(angle) * length;
  }
  return Math.round(Math.atan2(across, along) / 4 / TURN_STEP) * TURN_STEP;
}

const meets = (a: Box, b: Box) => a.minX <= b.maxX && a.maxX >= b.minX && a.minZ <= b.maxZ && a.maxZ >= b.minZ;

/** The fields of `areas`; null with none wide enough. */
export function planSquareFields(areas: readonly SurfaceArea[]): SquareFields | null {
  const paths = areas.flatMap((area) => (area.outer.length < 3 ? [] : polygonPaths(area.outer, area.holes)));
  if (!paths.length) return null;
  const inner = offsetPaths(offsetPaths(offsetPaths(paths, JOIN), -(JOIN + BORDER + HALF_WIDTH)), HALF_WIDTH);
  const fields: SquareField[] = [];
  for (const polygon of toPolygons(inner)) {
    const area = polygonArea(polygon);
    if (area < MIN_AREA) continue;
    const box: Box = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
    for (const { x, z } of polygon.outer) {
      box.minX = Math.min(box.minX, x);
      box.maxX = Math.max(box.maxX, x);
      box.minZ = Math.min(box.minZ, z);
      box.maxZ = Math.max(box.maxZ, z);
    }
    const turn = turnOf(polygon.outer);
    fields.push({
      box,
      rings: [polygon.outer, ...polygon.holes],
      style: area >= SETTS_AREA && Math.floor(area) % 2 === 0 ? 1 : 0,
      x: Math.round((box.minX + box.maxX) / 2),
      z: Math.round((box.minZ + box.maxZ) / 2),
      cos: Math.cos(turn),
      sin: Math.sin(turn),
    });
  }
  if (!fields.length) return null;
  const outlines = fields.map((field) => ringsToPaths(field.rings));
  return {
    outlinesIn: (box) => fields.flatMap((field, index) => (meets(field.box, box) ? outlines[index] : [])),
    at: (x, z) => fields.find((field) => x >= field.box.minX && x <= field.box.maxX && z >= field.box.minZ && z <= field.box.maxZ
      && pointInFootprint({ x, z }, field.rings)) ?? null,
    signatureIn(box) {
      let hash = 0;
      const mix = (value: number) => { hash = Math.imul(hash ^ (Math.round(value * 100) | 0), 16_777_619) >>> 0; };
      for (const field of fields) {
        if (!meets(field.box, box)) continue;
        mix(field.style + 1);
        mix(field.sin);
        for (const ring of field.rings) for (const { x, z } of ring) { mix(x); mix(z); }
      }
      return hash;
    },
  };
}

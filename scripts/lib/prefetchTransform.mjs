// scripts/lib/prefetchTransform.mjs

import { createHash } from 'node:crypto';

export function slugify(label) {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * `nacka.1a2b3c4d5e.json`: a precomputed area's file name carries its content. The area is
 * rebuilt from the code on every deploy, and under a fixed name the service worker, which
 * answers it cache-first, kept handing returning players the first copy they ever loaded.
 * The hash is of the bytes, so a deploy that builds the same area keeps the same name and
 * costs nobody a download. vercel.json's immutable header matches this exact shape.
 */
export function areaFileName(slug, body) {
  return `${slug}.${createHash('sha256').update(body).digest('hex').slice(0, 10)}.json`;
}

// Round half to even (banker's rounding): Math.round always rounds .5 up,
// which pushes exact midpoints away from zero in one direction only. That
// breaks symmetry for coordinate data centred near an origin (e.g. 0.005m
// at 1cm precision should land on 0, not 0.01). Round-half-to-even keeps
// midpoints unbiased.
function roundHalfToEven(value) {
  const floorValue = Math.floor(value);
  if (value - floorValue === 0.5) {
    return floorValue % 2 === 0 ? floorValue : floorValue + 1;
  }
  return Math.round(value);
}

function roundPoint(point, precisionMeters) {
  // Divided back rather than multiplied by 0.01: 971 * 0.01 is 9.71000000000000x in
  // floating point, and those digits went into the JSON of every deployed area.
  const perMeter = Math.round(1 / precisionMeters * 1e6) / 1e6;
  return {
    // The `+ 0` normalises -0 (e.g. from rounding a small negative value to
    // zero) to +0, so equality checks against a plain `0` literal hold.
    x: roundHalfToEven(point.x / precisionMeters) / perMeter + 0,
    z: roundHalfToEven(point.z / precisionMeters) / perMeter + 0,
  };
}

/** A unit vector to four decimals, a two-hundredth of a degree: a street's direction, whose
 * sixteen digits were a tenth of an area on the wire. */
function roundDirection({ x, z }) {
  return { x: Math.round(x * 1e4) / 1e4 + 0, z: Math.round(z * 1e4) / 1e4 + 0 };
}

function roundRing(ring, precisionMeters) {
  return ring.map((point) => roundPoint(point, precisionMeters));
}

/** Rounds every LocalPoint in a WorldData to the nearest `precisionCm` centimetres. */
export function roundWorldData(data, precisionCm) {
  const precisionMeters = precisionCm / 100;
  return {
    ...data,
    roads: data.roads.map((road) => ({ ...road, points: roundRing(road.points, precisionMeters) })),
    buildings: data.buildings.map((building) => ({
      ...building,
      rings: building.rings.map((ring) => roundRing(ring, precisionMeters)),
    })),
    water: data.water.map((area) => ({ ...area, rings: area.rings.map((ring) => roundRing(ring, precisionMeters)) })),
    parks: data.parks.map((area) => ({ ...area, rings: area.rings.map((ring) => roundRing(ring, precisionMeters)) })),
    labels: data.labels.map((label) => ({ ...label, point: roundPoint(label.point, precisionMeters) })),
    ...(data.names ? { names: data.names.map((label) => ({ ...label, point: roundPoint(label.point, precisionMeters), ...(label.along ? { along: roundDirection(label.along) } : {}) })) } : {}),
    objects: data.objects.map((object) => ({ ...object, point: roundPoint(object.point, precisionMeters) })),
    ...(data.heights ? { heights: data.heights.map((tag) => ({ ...tag, point: roundPoint(tag.point, precisionMeters) })) } : {}),
    ...(data.railways ? { railways: data.railways.map((rail) => ({ ...rail, points: roundRing(rail.points, precisionMeters) })) } : {}),
    ...(data.plazas ? { plazas: data.plazas.map((plaza) => ({ ...plaza, rings: plaza.rings.map((ring) => roundRing(ring, precisionMeters)) })) } : {}),
  };
}

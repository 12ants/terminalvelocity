#!/usr/bin/env node
/**
 * Models the 90s cars (assets/models/vehicles/car_90s_*, car_saab_9*0, car_lada_*) from the numbers in
 * lib/ninetiesCars.mjs, and writes one GLB each.
 *
 * They are built here rather than in the game so a phone downloads a finished car: the
 * smoothing and the baked shade (ambient occlusion, in the vertex colours) are seconds of
 * work a car, and none of it depends on anything the game knows.
 *
 *   node scripts/build-90s-cars.mjs --out /tmp/cars [name ...]
 *
 * Then compress each for the wire with scripts/compress-models.mjs, whose header says how
 * to get the tools it needs:
 *
 *   node scripts/compress-models.mjs --tools /tmp/gltf-tools \
 *     /tmp/cars/car_90s_saloon.glb src/assets/models/vehicles/car_90s_saloon.glb
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildCar } from './lib/carBody.mjs';
import { writeCarGlb } from './lib/carGlb.mjs';
import { NINETIES_CARS } from './lib/ninetiesCars.mjs';

const argv = process.argv.slice(2);
let out = null;
const names = [];
for (let index = 0; index < argv.length; index += 1) {
  if (argv[index] === '--out') out = argv[++index];
  else names.push(argv[index]);
}
const unknown = names.filter((name) => !NINETIES_CARS[name]);
if (!out || unknown.length) {
  console.error('Usage: node scripts/build-90s-cars.mjs --out <dir> [name ...]');
  if (unknown.length) console.error(`No such car: ${unknown.join(', ')}. Known: ${Object.keys(NINETIES_CARS).join(', ')}`);
  process.exit(1);
}
mkdirSync(out, { recursive: true });
for (const name of names.length ? names : Object.keys(NINETIES_CARS)) {
  const car = buildCar(NINETIES_CARS[name]);
  const { bytes, triangles } = await writeCarGlb(car);
  const file = join(out, `car_${name}.glb`);
  writeFileSync(file, bytes);
  console.log(`${file}: ${triangles} triangles drawn, ${(bytes.length / 1024).toFixed(0)} KB before compression`);
}

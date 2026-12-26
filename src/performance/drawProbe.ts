/**
 * What the graphics chip waits on, found on the player's own device.
 *
 * A phone's browser gives no graphics timings, and the time a frame spends "waiting" says
 * nothing about for what. So after the speed test's minute the same picture is drawn a few
 * times whole and a few times with one part left out, and each time a pixel is read back,
 * which cannot come before the drawing is done. What leaving a part out saves is what it costs.
 *
 * The picture stands still or flickers for some seconds meanwhile: it runs only then.
 */
import * as THREE from 'three';

/** Rounds over all the cases: one after another, so a phone warming up slows them alike. */
const ROUNDS = 4;
/** Of a case's draws in a round, the first is not timed: it may still finish the last case. */
const DRAWS = 3;

export interface DrawCase {
  label: string;
  /** Objects left out, by the name of the nearest named thing they belong to. */
  hides?: (name: string, object: THREE.Object3D) => boolean;
  /** Works out every corner of every triangle and draws none of them. */
  cornersOnly?: boolean;
}

const startsWith = (...prefixes: string[]) => (name: string) => prefixes.some((prefix) => name.startsWith(prefix));

export const DRAW_CASES: readonly DrawCase[] = [
  { label: 'everything' },
  { label: 'an empty world', hides: () => true },
  { label: 'corners only', cornersOnly: true },
  { label: 'without roads and pavements', hides: startsWith('world:road', 'world:pavement', 'world:bridge', 'world:rail', 'world:stairs') },
  { label: 'without ground', hides: startsWith('world:ground', 'world:landuse', 'world:grass', 'world:pitch') },
  { label: 'without water', hides: startsWith('world:water') },
  { label: 'without buildings', hides: startsWith('world:building', 'world:skyline', 'world:facade', 'world:landmark') },
  { label: 'without trees, lamps and props', hides: startsWith('world:tree', 'world:near-trees', 'world:far-trees', 'world:root-shade', 'world:wood-shade', 'world:undergrowth', 'world:street', 'world:prop', 'world:traffic', 'world:bus', 'world:parked', 'world:no-signs', 'world:neon', 'world:ad-', 'world:light') },
  { label: 'without sky', hides: startsWith('world:sky-') },
];

export type DrawTimes = ReadonlyArray<{ label: string; ms: number }>;

function nameOf(object: THREE.Object3D): string {
  for (let at: THREE.Object3D | null = object; at; at = at.parent) if (at.name.startsWith('world:')) return at.name;
  return '';
}

const drawable = (object: THREE.Object3D): boolean => {
  const { isMesh, isPoints, isLine } = object as THREE.Mesh & THREE.Points & THREE.Line;
  return Boolean(isMesh || isPoints || isLine);
};

/** Leaves out what `hides` names, and gives back what puts it back. By layer: visibility is
 * the world's own to set, and it takes an object's children along. */
export function hideFor(scene: THREE.Object3D, hides: NonNullable<DrawCase['hides']>): () => void {
  const hidden: Array<[THREE.Object3D, number]> = [];
  scene.traverse((object) => {
    if (!drawable(object) || !hides(nameOf(object), object)) return;
    hidden.push([object, object.layers.mask]);
    object.layers.mask = 0;
  });
  return () => { for (const [object, mask] of hidden) object.layers.mask = mask; };
}

export interface DrawProbe {
  /** One case, in place of a frame's draw. True once all of them are done. */
  step(draw: () => void): boolean;
  times(): DrawTimes;
}

export function createDrawProbe(
  scene: THREE.Object3D,
  gl: WebGL2RenderingContext,
  cases: readonly DrawCase[] = DRAW_CASES,
  now: () => number = () => performance.now(),
): DrawProbe {
  const samples = cases.map((): number[] => []);
  const pixel = new Uint8Array(4);
  let at = 0;
  return {
    step(draw) {
      if (at >= ROUNDS * cases.length) return true;
      const index = at % cases.length;
      const { hides, cornersOnly } = cases[index];
      at += 1;
      const putBack = hides ? hideFor(scene, hides) : null;
      if (cornersOnly) gl.enable(gl.RASTERIZER_DISCARD);
      try {
        for (let count = 0; count < DRAWS; count += 1) {
          const start = now();
          draw();
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
          if (count) samples[index].push(now() - start);
        }
      } finally {
        if (cornersOnly) gl.disable(gl.RASTERIZER_DISCARD);
        putBack?.();
      }
      return at >= ROUNDS * cases.length;
    },
    times: () => cases.map(({ label }, index) => {
      const sorted = [...samples[index]].sort((a, b) => a - b);
      return { label, ms: sorted[sorted.length >> 1] ?? 0 };
    }),
  };
}

/** The report's lines: the whole picture's time, then what each part's absence leaves of it. */
export function drawTimesReport(times: DrawTimes): string[] {
  return [
    'One picture drawn and waited for, milliseconds',
    ...times.map(({ label, ms }) => `  ${label}: ${ms.toFixed(1)}`),
  ];
}

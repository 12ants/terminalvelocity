/**
 * Spraying the 90s cars: one model file, many cars.
 *
 * A car's sheet (scripts/lib/carWear.mjs) holds the rust, dirt and scratches but no paint.
 * The colour is filled in behind it here, on a canvas, so another colour costs a small
 * texture and neither a download nor a draw. An odd door or bonnet is the same trick: its
 * patch of the sheet is filled with a second colour, and the rust runs on over both.
 */
import * as THREE from 'three';
import { CAR_COLORS } from '@/world/props/carColors';

export interface Livery {
  paint: number;
  /** Panels in another colour, by the names the model gives them. */
  patches: readonly { panel: string; color: number }[];
}

/** The panels each patched-up car had to replace, and with what. A model without a panel
 * (a three-door has no rear doors) keeps its own there. */
const PATCHWORK: readonly (readonly { panel: string; color: number }[])[] = [
  [
    { panel: 'door-left', color: CAR_COLORS.white }, { panel: 'wing-left', color: CAR_COLORS.orange },
    { panel: 'bonnet', color: CAR_COLORS.black }, { panel: 'quarter-right', color: CAR_COLORS.grey },
  ],
  [
    { panel: 'bonnet', color: CAR_COLORS.yellow }, { panel: 'wing-right', color: CAR_COLORS.maroon },
    { panel: 'door-right', color: CAR_COLORS.sky }, { panel: 'rear-door-left', color: CAR_COLORS.brown },
    { panel: 'tail', color: CAR_COLORS.grey },
  ],
  [
    { panel: 'wing-left', color: CAR_COLORS.grey }, { panel: 'door-left', color: CAR_COLORS.red },
    { panel: 'quarter-left', color: CAR_COLORS.white }, { panel: 'boot', color: CAR_COLORS.brown },
    { panel: 'door-right', color: CAR_COLORS.grass },
  ],
];

/** Sheets kept painted at once. Dropping one that is still in the street only uploads it
 * again, so this bounds what a long walk leaves on the graphics chip: 24 are 8 MB. */
const MAX_PAINTED = 24;

/** What a model comes in: its colours, then the patched-up ones. Its place in this list is
 * a car's `paint`, which a room sends (multiplayer/localRide.ts), at most 8 of them. */
export function liveriesOf(model: { colors?: readonly number[] }): readonly Livery[] {
  const { colors } = model;
  if (!colors?.length) return [{ paint: 0xffffff, patches: [] }];
  return [
    ...colors.map((paint) => ({ paint, patches: [] })),
    // The oldest look of a model is its commonest colour gone wrong, so start from the back.
    ...PATCHWORK.map((patches, index) => ({ paint: colors[(colors.length - 1 + index * 2) % colors.length], patches })),
  ];
}

const painted = new Map<string, THREE.Material>();
const css = (color: number) => `#${color.toString(16).padStart(6, '0')}`;

function paintSheet(wear: THREE.Texture, livery: Livery, panels: Record<string, number[]>): THREE.Texture | null {
  const image = wear.image as (CanvasImageSource & { width: number; height: number }) | null;
  if (!image?.width) return null;
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.fillStyle = css(livery.paint);
  context.fillRect(0, 0, canvas.width, canvas.height);
  for (const { panel, color } of livery.patches) {
    const patch = panels[panel];
    if (!patch) continue;
    context.fillStyle = css(color);
    context.fillRect(patch[0], patch[1], patch[2], patch[3]);
  }
  context.drawImage(image, 0, 0);
  // Twice over a patched-up car: whoever fitted that door was not washing it either.
  if (livery.patches.length) context.drawImage(image, 0, 0);
  const sheet = new THREE.CanvasTexture(canvas);
  sheet.flipY = wear.flipY;
  sheet.colorSpace = wear.colorSpace;
  sheet.wrapS = wear.wrapS;
  sheet.wrapT = wear.wrapT;
  sheet.magFilter = wear.magFilter;
  sheet.minFilter = wear.minFilter;
  return sheet;
}

/** Puts a fresh copy of a car in its livery. The painted material is shared by every car of
 * that model and livery, so nothing here is the car's own to dispose. */
export function paintCar(scene: THREE.Object3D, model: { file: string; colors?: readonly number[] }, paint: number): void {
  const liveries = liveriesOf(model);
  const index = paint >= 0 && paint < liveries.length ? paint : 0;
  const key = `${model.file}#${index}`;
  let panels: Record<string, number[]> = {};
  scene.traverse((object) => { if (object.userData.panels) panels = object.userData.panels as Record<string, number[]>; });
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || !(object.material instanceof THREE.MeshStandardMaterial)) return;
    const { map } = object.material;
    if (!map) return;
    let material = painted.get(key);
    if (!material) {
      const sheet = paintSheet(map, liveries[index], panels);
      if (!sheet) return;
      material = object.material.clone();
      (material as THREE.MeshStandardMaterial).map = sheet;
    } else painted.delete(key);
    // Last in the map is latest used, so the first is the one to drop.
    painted.set(key, material);
    object.material = material;
  });
  for (const [oldest, material] of painted) {
    if (painted.size <= MAX_PAINTED) break;
    painted.delete(oldest);
    (material as THREE.MeshStandardMaterial).map?.dispose();
    material.dispose();
  }
}

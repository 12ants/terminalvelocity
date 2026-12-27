/**
 * The road sign the opening film begins on: "point of no return", on two posts at the
 * kerb, a lamp over the plate. It belongs to the ride rather than to the map, so the
 * runtime stands it once the ride is planned, and it stays for whoever walks back to it.
 */
import * as THREE from 'three';

import type { LocalPoint } from '@/world/types';
import { SIGN_LANE_OFFSET, type FilmSign } from './camera/openingFilm';

export const SIGN_TEXT = ['point of', 'no return'] as const;
const PLATE_WIDTH = 2.3;
const PLATE_HEIGHT = 1.05;
/** The plate's middle over the ground. */
const PLATE_CENTRE = 2.3;
const POST_RADIUS = 0.045;
const CANVAS_WIDTH = 1024;
const CANVAS_HEIGHT = Math.round((CANVAS_WIDTH * PLATE_HEIGHT) / PLATE_WIDTH);
/** How much of the plate's own colour the lamp gives back at night. */
const LAMP_LIT = 0.5;

/** How far along the ride the sign may stand, metres. The bus has pulled up to speed and
 * needs about thirteen seconds to reach the nearest: the film's fade and the jib. */
const NEAREST = 88;
const FURTHEST = 150;
const STEP = 3;
/** The road is to run straight past it, radians between this far before and after. */
const STRAIGHT_REACH = 18;
const STRAIGHT = 0.16;

/**
 * Where along the ride the sign stands: the first place on the kerb that `clear` allows on
 * a straight enough stretch. Null when there is none, and the film begins without it.
 */
export function chooseSignPlace(
  at: (metres: number) => { point: LocalPoint; heading: number },
  kerbSide: number,
  clear: (sign: FilmSign) => boolean,
): FilmSign | null {
  for (let metres = NEAREST; metres <= FURTHEST; metres += STEP) {
    const before = at(metres - STRAIGHT_REACH).heading;
    const after = at(metres + STRAIGHT_REACH).heading;
    if (Math.abs(Math.atan2(Math.sin(after - before), Math.cos(after - before))) > STRAIGHT) continue;
    const { point, heading } = at(metres);
    const sign = {
      x: point.x + Math.cos(heading) * kerbSide * SIGN_LANE_OFFSET,
      z: point.z - Math.sin(heading) * kerbSide * SIGN_LANE_OFFSET,
      heading,
    };
    if (clear(sign)) return sign;
  }
  return null;
}

function drawPlate(): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas');
  canvas.width = CANVAS_WIDTH;
  canvas.height = CANVAS_HEIGHT;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.fillStyle = '#d9d2bd';
  context.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
  context.strokeStyle = '#26231f';
  context.lineWidth = 12;
  context.strokeRect(24, 24, CANVAS_WIDTH - 48, CANVAS_HEIGHT - 48);
  context.fillStyle = '#26231f';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.font = '700 168px "Helvetica Neue", Helvetica, Arial, sans-serif';
  SIGN_TEXT.forEach((line, index) => {
    context.fillText(line, CANVAS_WIDTH / 2, CANVAS_HEIGHT * (index ? 0.68 : 0.31), CANVAS_WIDTH - 130);
  });
  // Faint runs of dirt from the bolts and the top edge.
  for (let index = 0; index < 14; index += 1) {
    const x = 30 + ((index * 379) % (CANVAS_WIDTH - 60));
    const length = 60 + ((index * 97) % 190);
    const run = context.createLinearGradient(0, 0, 0, length);
    run.addColorStop(0, 'rgba(84, 62, 38, .22)');
    run.addColorStop(1, 'rgba(84, 62, 38, 0)');
    context.fillStyle = run;
    context.fillRect(x, 0, 5 + (index % 4) * 4, length);
  }
  return canvas;
}

export interface OpeningSign {
  group: THREE.Group;
  /** Stands it at `sign`, on ground `y`, facing the traffic that comes to it. */
  stand(sign: FilmSign, y: number): void;
  /** The lamp comes on with the night, 0..1. */
  setNight(night: number): void;
}

export function createOpeningSign(): OpeningSign {
  const group = new THREE.Group();
  group.name = 'opening-sign';
  const steel = new THREE.MeshStandardMaterial({ color: 0x3c3d3e, roughness: 0.7, metalness: 0.4 });
  const canvas = drawPlate();
  const texture = canvas ? new THREE.CanvasTexture(canvas) : null;
  if (texture) {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
  }
  const face = new THREE.MeshStandardMaterial({
    map: texture, emissiveMap: texture, emissive: 0xffe2b0, emissiveIntensity: 0, roughness: 0.6,
  });
  const lamp = new THREE.MeshStandardMaterial({ color: 0xfff1d0, emissive: 0xffd9a0, emissiveIntensity: 0 });
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material | THREE.Material[], x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  const top = PLATE_CENTRE + PLATE_HEIGHT / 2;
  // Box faces go +x, -x, +y, -y, +z, -z: the lettering is on the +z one.
  add(new THREE.BoxGeometry(PLATE_WIDTH, PLATE_HEIGHT, 0.04), [steel, steel, steel, steel, face, steel], 0, PLATE_CENTRE, 0);
  const post = new THREE.CylinderGeometry(POST_RADIUS, POST_RADIUS, top + 0.25, 8);
  // Sunk a little, so a slope across the verge leaves neither in the air.
  add(post, steel, -PLATE_WIDTH * 0.36, top / 2 - 0.125, -0.07);
  add(post, steel, PLATE_WIDTH * 0.36, top / 2 - 0.125, -0.07);
  add(new THREE.BoxGeometry(0.7, 0.07, 0.16), steel, 0, top + 0.2, 0.3);
  add(new THREE.BoxGeometry(0.6, 0.02, 0.1), lamp, 0, top + 0.155, 0.3);
  add(new THREE.BoxGeometry(0.04, 0.04, 0.36), steel, 0, top + 0.18, 0.13);
  add(new THREE.BoxGeometry(0.04, 0.2, 0.04), steel, 0, top + 0.1, -0.03);
  group.visible = false;
  return {
    group,
    stand(sign, y) {
      group.position.set(sign.x, y, sign.z);
      group.rotation.y = sign.heading + Math.PI;
      group.visible = true;
    },
    setNight(night) {
      face.emissiveIntensity = night * LAMP_LIT;
      lamp.emissiveIntensity = night * 3;
    },
  };
}

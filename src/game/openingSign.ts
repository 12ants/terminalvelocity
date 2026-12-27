/**
 * The road sign the opening film shows the bus passing: "point of no return" on a Swedish
 * warning sign, a yellow triangle edged in red, on a post at the kerb. It belongs to the ride rather than to the map, so the
 * runtime stands it once the ride is planned, and it stays for whoever walks back to it.
 */
import * as THREE from 'three';

import type { LocalPoint } from '@/world/types';
import { SIGN_LANE_OFFSET, type FilmSign } from './camera/openingFilm';

export const SIGN_TEXT = ['point', 'of no', 'return'] as const;
/** The plate: an equilateral triangle, point up, its corners rounded. Several times a real
 * one's size, for the words to be read from across the road on a phone. */
const SIDE = 2.7;
const HEIGHT = (SIDE * Math.sqrt(3)) / 2;
const CORNER = 0.13;
/** The plate's lower edge over the ground. */
const FOOT = 1.25;
const POST_RADIUS = 0.055;
const CANVAS_WIDTH = 1024;
const CANVAS_HEIGHT = Math.round((CANVAS_WIDTH * HEIGHT) / SIDE);
const YELLOW = '#f2c200';
const RED = '#b3201c';
/** The red edge's width, as a share of the side. */
const EDGE = 0.07;
/** How much of the plate's own colour comes back at night, as from a reflective sheet. */
const REFLECTED = 0.4;

/** How far along the ride the sign may stand, metres. The film cuts to it SIGN_RUN_UP
 * before: at the nearest, just as the first shot has run its length. */
const NEAREST = 205;
const FURTHEST = 320;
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

/** The triangle's outline, its lower edge on y = 0, `inset` in from the edge all round. */
function plateShape(inset = 0): THREE.Shape {
  // Drawing the edge in by a distance shortens each side by that times two root three.
  const side = SIDE - inset * 2 * Math.sqrt(3);
  const corners = [
    new THREE.Vector2(-side / 2, inset),
    new THREE.Vector2(side / 2, inset),
    new THREE.Vector2(0, inset + (side * Math.sqrt(3)) / 2),
  ];
  const shape = new THREE.Shape();
  corners.forEach((corner, index) => {
    const before = corners[(index + 2) % 3];
    const after = corners[(index + 1) % 3];
    const reach = Math.max(0.03, CORNER - inset) * Math.sqrt(3);
    const into = corner.clone().add(before.clone().sub(corner).setLength(reach));
    const out = corner.clone().add(after.clone().sub(corner).setLength(reach));
    if (index) shape.lineTo(into.x, into.y);
    else shape.moveTo(into.x, into.y);
    shape.quadraticCurveTo(corner.x, corner.y, out.x, out.y);
  });
  shape.closePath();
  return shape;
}

function drawPlate(): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas');
  canvas.width = CANVAS_WIDTH;
  canvas.height = CANVAS_HEIGHT;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.fillStyle = RED;
  context.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
  context.fillStyle = YELLOW;
  context.beginPath();
  plateShape(EDGE * SIDE).getPoints(8).forEach(({ x, y }) => {
    context.lineTo((x / SIDE + 0.5) * CANVAS_WIDTH, (1 - y / HEIGHT) * CANVAS_HEIGHT);
  });
  context.closePath();
  context.fill();
  context.fillStyle = '#17140f';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.font = '700 132px "Helvetica Neue", Helvetica, Arial, sans-serif';
  SIGN_TEXT.forEach((line, index) => {
    context.fillText(line, CANVAS_WIDTH / 2, CANVAS_HEIGHT * (0.51 + index * 0.145));
  });
  // Faint runs of dirt from the top edges.
  for (let index = 0; index < 12; index += 1) {
    const x = 60 + ((index * 379) % (CANVAS_WIDTH - 120));
    const top = Math.abs(x / CANVAS_WIDTH - 0.5) * 2 * CANVAS_HEIGHT;
    const length = 60 + ((index * 97) % 170);
    const run = context.createLinearGradient(0, top, 0, top + length);
    run.addColorStop(0, 'rgba(70, 50, 24, .2)');
    run.addColorStop(1, 'rgba(70, 50, 24, 0)');
    context.fillStyle = run;
    context.fillRect(x, top, 5 + (index % 4) * 4, length);
  }
  return canvas;
}

export interface OpeningSign {
  group: THREE.Group;
  /** Stands it at `sign`, on ground `y`, facing the traffic that comes to it. */
  stand(sign: FilmSign, y: number): void;
  /** Lets it show in the dark, 0 by day to 1 at night. */
  setNight(night: number): void;
}

export function createOpeningSign(): OpeningSign {
  const group = new THREE.Group();
  group.name = 'opening-sign';
  const steel = new THREE.MeshStandardMaterial({ color: 0x5b5d5e, roughness: 0.7, metalness: 0.4 });
  const canvas = drawPlate();
  const texture = canvas ? new THREE.CanvasTexture(canvas) : null;
  if (texture) {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
  }
  const face = new THREE.MeshStandardMaterial({
    map: texture, emissiveMap: texture, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.6,
  });
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, y: number, z: number) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(0, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  const shape = plateShape();
  const front = new THREE.ShapeGeometry(shape, 6);
  // A shape's texture coordinates are its metres; the drawing covers the plate's box.
  const uv = front.getAttribute('uv');
  for (let index = 0; index < uv.count; index += 1) uv.setXY(index, uv.getX(index) / SIDE + 0.5, uv.getY(index) / HEIGHT);
  // Clear of the steel by more than the depth buffer can mix up.
  add(front, face, FOOT, 0.04);
  add(new THREE.ExtrudeGeometry(shape, { depth: 0.04, bevelEnabled: false, curveSegments: 6 }), steel, FOOT, -0.02);
  // Sunk a little, so a slope across the verge does not leave it in the air.
  const post = FOOT + HEIGHT * 0.8 + 0.3;
  add(new THREE.CylinderGeometry(POST_RADIUS, POST_RADIUS, post, 10), steel, post / 2 - 0.3, -0.02 - POST_RADIUS);
  group.visible = false;
  return {
    group,
    stand(sign, y) {
      group.position.set(sign.x, y, sign.z);
      group.rotation.y = sign.heading + Math.PI;
      group.visible = true;
    },
    setNight(night) {
      face.emissiveIntensity = night * REFLECTED;
    },
  };
}

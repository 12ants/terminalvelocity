/**
 * The ball the pill or the blob curls into (see ballMotion.ts): a low-poly, flat-shaded
 * sphere in the body's own colour, with two thin hoops round it so the spin reads.
 *
 * A plain ball rolling looks like a ball sliding: nothing on its surface moves. The hoops
 * both pass through the ends of the axis it rolls about, at right angles to each other, so
 * whatever the roll one of them crosses the face the camera sees and sweeps over it as the
 * ball turns. Hoops rather than painted faces: an icosahedron's faces sit symmetrically
 * about every plane through its centre that a band could follow, and a band picked out of
 * them came out as separate patches.
 */
import * as THREE from 'three';
import { BALL } from '@/game/gameplayConfig';
import { PERSON_COLOR, PERSON_VISOR_COLOR } from './personModel';

interface BallModelOptions {
  name: string;
  color: number;
  stripeColor: number;
  /** Whether the ball fades with the body it stands in for, as the pill's does: it starts
   * at opacity 0 and the runtime drives the fade. Opaque otherwise. */
  translucent: boolean;
}

/** The pill's ball: its amber, hooped in its visor's colour, and see-through as the pill
 * is, since it is the same stand-in for the player. */
export const PILL_BALL: BallModelOptions = {
  name: 'person:ball', color: PERSON_COLOR, stripeColor: PERSON_VISOR_COLOR, translucent: true,
};
/** The blob's ball. The blob is textured from a palette strip rather than coloured, so its
 * colour is the strip under its body mesh, averaged over that mesh's texture coordinates
 * (#f4af54), and the hoops are the violet its trim is drawn in. Opaque, as the blob is. */
export const BLOB_BALL: BallModelOptions = {
  name: 'blob:ball', color: 0xf4af54, stripeColor: 0xdf82f2, translucent: false,
};

export interface BallModel {
  /** Parented to the body's group, so it is carried and turned with it. Its origin is the
   * body's feet. */
  group: THREE.Group;
  /** Every material it draws with, for a fade to drive alongside the body's own. */
  materials: THREE.MeshStandardMaterial[];
  /** The spin about its sideways axis, radians: see ballRollAngle. */
  setRoll(angle: number): void;
  /** 0 to 1, grown from the ground up, so it rises out of the spot the body shrinks into. */
  setScale(scale: number): void;
  dispose(): void;
}

const ICOSAHEDRON_DETAIL = 1;
const HOOP_TUBE = 0.09;
/** The faces of a detail-1 icosahedron lie inside the sphere through its vertices; at the
 * full radius the hoops would stand off them between vertices. */
const HOOP_RADIUS = 0.96;

export function createBallModel({ name, color, stripeColor, translucent }: BallModelOptions): BallModel {
  const radius = BALL.radius;
  const group = new THREE.Group();
  group.name = name;
  group.visible = false;

  const fade = translucent ? { transparent: true, opacity: 0 } : {};
  const bodyMaterial = new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.05, flatShading: true, ...fade });
  const stripeMaterial = new THREE.MeshStandardMaterial({ color: stripeColor, roughness: 0.5, flatShading: true, ...fade });

  // The spin is about local x, the body's sideways axis, so a roll forward turns the top
  // of the ball towards the way it is going.
  const spin = new THREE.Group();
  spin.name = `${name}:spin`;
  group.add(spin);

  const sphereGeometry = new THREE.IcosahedronGeometry(radius, ICOSAHEDRON_DETAIL);
  const body = new THREE.Mesh(sphereGeometry, bodyMaterial);
  body.name = `${name}:body`;
  body.castShadow = !translucent;
  body.receiveShadow = true;
  spin.add(body);

  const hoopGeometry = new THREE.TorusGeometry(radius * HOOP_RADIUS, radius * HOOP_TUBE, 3, 16);
  // Both hoops contain the roll axis: one round the ball's equator, one over its top.
  const equator = new THREE.Mesh(hoopGeometry, stripeMaterial);
  equator.name = `${name}:hoop`;
  equator.rotation.x = Math.PI / 2;
  const meridian = new THREE.Mesh(hoopGeometry, stripeMaterial);
  meridian.name = `${name}:hoop`;
  for (const hoop of [equator, meridian]) {
    hoop.castShadow = !translucent;
    spin.add(hoop);
  }

  const setScale = (scale: number) => {
    const s = Math.max(0, Math.min(1, scale));
    spin.scale.setScalar(s);
    spin.position.y = radius * s;
    group.visible = s > 0;
  };
  setScale(0);

  return {
    group,
    materials: [bodyMaterial, stripeMaterial],
    setRoll(angle) {
      spin.rotation.x = angle;
    },
    setScale,
    dispose() {
      sphereGeometry.dispose();
      hoopGeometry.dispose();
      bodyMaterial.dispose();
      stripeMaterial.dispose();
    },
  };
}

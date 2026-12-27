/**
 * Bridge railings as instanced meshes, a section at a time (bridgeRailings.ts'
 * RailingSection), in the two looks a bridge can have, both of metal:
 *
 * - **A tall railing** where people walk: two posts, a handrail and two rails under it, in
 *   the bridge's own paint and at its own height. One shape to a section, so a whole
 *   bridge's is as many instances as it has sections.
 * - **A guardrail** along a fast road: a post at the start of each section and a corrugated
 *   steel beam along it; on a motorway a second beam under the first.
 *
 * Instanced, not merged as the steel railing was, so a section can be knocked down: each is
 * a prop (registerWorldProps.ts' railingProps) whose parts are its instances, and every part
 * mesh holds the same number of instances per section, in section order, which is what
 * the prop registry reads a prop's parts back by. A guardrail with one beam keeps its
 * second beam's slot as a zero-scale instance, as a post-top lamp keeps its arm's.
 */
import * as THREE from 'three';

import { RAILING_HEIGHT, type RailingLook, type RailingSection } from './bridgeRailings';
import type { FarModel, ViewDetail } from '@/world/render/viewRuns';
import { withWear } from '@/world/render/wear';

/** A tall railing's depth across the run, metres: its handrail's, the widest part of it. */
const PANEL_DEPTH = 0.08;
/** The paints a tall railing comes in: galvanised, dark grey, and the city's green
 * (RailingLook.tone). */
const RAILING_PAINTS = [0x98a0a3, 0x4b5256, 0x3c5a48] as const;
/** How far a part is sunk into the deck, so no slit of light shows under it on a slope. */
const EMBED = 0.03;

/** A guardrail's post, metres: its height over the deck and its square side. */
export const GUARDRAIL_POST_HEIGHT = 0.75;
const GUARDRAIL_POST_SIDE = 0.1;
/** The least between two of its posts, metres. Round a corner sections are cut short to follow
 * it, and with a post to each, six stood in a metre where a ramp widens into a street. */
const GUARDRAIL_POST_GAP = 1.2;
/** A beam's height and depth, and where its centre stands over the deck. */
const BEAM_HEIGHT = 0.33;
const BEAM_DEPTH = 0.08;
const BEAM_CENTRES = [0.55, 0.25] as const;

/** A part of a section as drawn and collided with: one instance, a box in the section's
 * prop frame (its foot midpoint, turned by its yaw). */
export interface RailingPart {
  mesh: string;
  slot: number;
  centre: THREE.Vector3;
  quaternion: THREE.Quaternion;
  /** Zero for a part a look does not have. */
  half: THREE.Vector3;
  /** How much higher its far end stands than its near one: where a railing comes down to its
   * end, a part is drawn slanted, with its own ends upright. Collided with as the level box. */
  rise: number;
}

/** A section, placed as a prop. */
export interface RailingItem {
  x: number;
  y: number;
  z: number;
  yaw: number;
  look: RailingLook;
  parts: RailingPart[];
}

export interface RailingBatch {
  group: THREE.Group;
  items: RailingItem[];
}

export interface RailingEntry {
  id: string;
  look: RailingLook;
  sections: readonly RailingSection[];
}

/** A corrugated beam: a W in profile, one metre long down +z and a unit square across,
 * centred, so an instance's scale is its depth, height and length. With no ends, as a rail has
 * none: the next section hides them, and they were 16 of its 36 triangles. */
function beamGeometry(): THREE.BufferGeometry {
  const front: Array<[number, number]> = [[0.5, 0.5], [0.5, 0.28], [-0.05, 0], [0.5, -0.28], [0.5, -0.5]];
  const shape = new THREE.Shape();
  shape.moveTo(front[0][0], front[0][1]);
  for (const [x, y] of front.slice(1)) shape.lineTo(x, y);
  // The back follows the front a plate's thickness behind it.
  for (const [x, y] of [...front].reverse()) shape.lineTo(x - 0.45, y);
  shape.closePath();
  const closed = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false });
  const [ends] = closed.groups;
  const geometry = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(closed.attributes)) {
    const { itemSize, array } = attribute as THREE.BufferAttribute;
    geometry.setAttribute(name, new THREE.BufferAttribute(array.slice((ends.start + ends.count) * itemSize), itemSize));
  }
  geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  geometry.translate(-(box.min.x + box.max.x) / 2, -(box.min.y + box.max.y) / 2, -0.5);
  geometry.scale(1 / (box.max.x - box.min.x), 1 / (box.max.y - box.min.y), 1);
  return geometry;
}

/**
 * One section of the tall railing, in the unit box: x across it, y up, z along the run. Rails
 * have no ends and posts no feet or tops, since what goes on from them hides those: 40
 * triangles, where a solid parapet's two blocks were 24.
 */
function panelGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  /** A box with only the faces round one of its axes: `along` its length, open at both ends. */
  const tube = (min: [number, number, number], max: [number, number, number], along: 1 | 2) => {
    const [u, v] = along === 1 ? [2, 0] : [0, 1];
    const ring = [[min[u], min[v]], [max[u], min[v]], [max[u], max[v]], [min[u], max[v]]];
    ring.forEach((from, side) => {
      const to = ring[(side + 1) % 4];
      const base = positions.length / 3;
      for (const [[a, b], end] of [[from, min[along]], [to, min[along]], [to, max[along]], [from, max[along]]] as const) {
        const corner = [0, 0, 0];
        corner[u] = a;
        corner[v] = b;
        corner[along] = end;
        positions.push(...corner);
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    });
  };
  for (const [bottom, top, across] of PANEL_RAILS) tube([-across / 2, bottom - 0.5, -0.5], [across / 2, top - 0.5, 0.5], 2);
  for (const at of [-0.5 + POST_SHARE / 2, 0]) tube([-0.3, -0.5, at - POST_SHARE / 2], [0.3, PANEL_RAILS[0][0] - 0.5, at + POST_SHARE / 2], 1);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  // Every railing mesh has one, so that both looks compile to one program.
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((positions.length / 3) * 2), 2));
  return geometry;
}

/** Flat strips along the run, each seen from both sides and with a top: from and to, up the unit
 * box, and how deep. What a railing is a hundred metres off. */
function stripsGeometry(strips: ReadonlyArray<readonly [number, number, number]>): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const quad = (...corners: Array<readonly [number, number, number]>) => {
    const base = positions.length / 3;
    for (const corner of corners) positions.push(...corner);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  for (const [bottom, top, across] of strips) {
    const x = across / 2;
    quad([x, bottom, 0.5], [x, bottom, -0.5], [x, top, -0.5], [x, top, 0.5]);
    quad([-x, bottom, -0.5], [-x, bottom, 0.5], [-x, top, 0.5], [-x, top, -0.5]);
    quad([-x, top, 0.5], [x, top, 0.5], [x, top, -0.5], [-x, top, -0.5]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((positions.length / 3) * 2), 2));
  return geometry;
}

/** What is less than this across is under a quarter of a pixel (viewRuns.ts) where the simple
 * models take over, some 120 m off at the PS2 look's 448 lines: posts, and the folds of a beam. */
const FAR_SIZE = 0.1;

/** The handrail and the two under it: from and to, as shares of the height, and how deep, as a
 * share of PANEL_DEPTH. */
const PANEL_RAILS: ReadonlyArray<readonly [number, number, number]> = [[0.94, 1, 1], [0.62, 0.655, 0.5], [0.3, 0.335, 0.5]];
/** A post's width along the run, as a share of a section's length: 5 cm. */
const POST_SHARE = 0.017;

/**
 * The frame of a section: its foot midpoint, its yaw, and the basis its parts are laid in,
 * square to the deck along the run and level across it (bridgeRailings.ts' pushPrism), so a
 * railing on a ramp leans with the ramp rather than standing on steps.
 */
function sectionFrame(section: RailingSection) {
  const { a, b } = section;
  const forward = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z);
  const length = forward.length();
  forward.multiplyScalar(1 / Math.max(length, 1e-9));
  const across = new THREE.Vector3(forward.z, 0, -forward.x);
  if (across.lengthSq() < 1e-12) across.set(1, 0, 0);
  across.normalize();
  const up = new THREE.Vector3().crossVectors(forward, across);
  const basis = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(across, up, forward));
  const yaw = Math.atan2(b.x - a.x, b.z - a.z);
  const foot = new THREE.Vector3((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  const standing = new THREE.Quaternion().setFromAxisAngle(_up, yaw);
  // The basis seen from the prop's own frame, which is turned by the yaw alone.
  const local = standing.clone().invert().multiply(basis);
  return { foot, yaw, length, up, forward, local, standing };
}

/** Which of a guardrail's `sections`, in their order along it, have a post at their start. */
export function postsOf(sections: readonly RailingSection[]): boolean[] {
  let since = Infinity;
  return sections.map(({ a, b }, index) => {
    const before = sections[index - 1];
    if (!before || Math.hypot(before.b.x - a.x, before.b.z - a.z) > 1e-3) since = Infinity;
    const stands = since >= GUARDRAIL_POST_GAP;
    since = (stands ? 0 : since) + Math.hypot(b.x - a.x, b.z - a.z);
    return stands;
  });
}

/** The parts of one section, in its prop frame; `post` is whether a guardrail's has one. */
function sectionParts(section: RailingSection, look: RailingLook, post: boolean): RailingPart[] {
  const { foot, length, up, forward, local, standing } = sectionFrame(section);
  const toLocal = standing.clone().invert();
  /** A box whose foot is `along` metres down the run from the section's middle, `lift`
   * up the run's own up, `height` tall. */
  const part = (mesh: string, slot: number, along: number, lift: number, size: THREE.Vector3, rise = 0): RailingPart => {
    const world = foot.clone().addScaledVector(forward, along).addScaledVector(up, lift);
    return {
      mesh,
      slot,
      centre: world.sub(foot).applyQuaternion(toLocal),
      quaternion: local.clone(),
      half: size.clone().multiplyScalar(0.5),
      rise,
    };
  };
  const share = (t: number) => (section.a.height + (section.b.height - section.a.height) * t) / RAILING_HEIGHT;
  const climb = share(1) - share(0);
  if (look.style === 'railing') {
    const rise = look.height * climb;
    // Slanted, its feet slant with it: sunk far enough that the high end's stays in the deck.
    const sunk = EMBED + Math.abs(rise) / 2;
    const height = look.height * share(0.5) + sunk;
    return [part('world:railings:panels', 0, 0, height / 2 - sunk, new THREE.Vector3(PANEL_DEPTH, height, length), rise)];
  }
  const postHeight = GUARDRAIL_POST_HEIGHT * share(0) + EMBED;
  const beamShare = share(0.5);
  return [
    part('world:railings:posts', 0, -length / 2 + GUARDRAIL_POST_SIDE / 2, postHeight / 2 - EMBED,
      post ? new THREE.Vector3(GUARDRAIL_POST_SIDE, postHeight, GUARDRAIL_POST_SIDE) : new THREE.Vector3()),
    ...BEAM_CENTRES.map((centre, slot) => part('world:railings:beams', slot, 0, centre * beamShare,
      slot < look.beams ? new THREE.Vector3(BEAM_DEPTH, BEAM_HEIGHT * beamShare, length) : new THREE.Vector3(), centre * climb)),
  ];
}

/** Sections laid between two yields. Each is a few matrices and parts; a near tier's
 * guardrails along a motorway were a 21ms slice laid all at once. */
const SECTIONS_PER_YIELD = 400;

function* batchOfJob(
  name: string,
  entries: ReadonlyArray<{ section: RailingSection; look: RailingLook; post: boolean }>,
  meshes: ReadonlyArray<{
    name: string; geometry: THREE.BufferGeometry; material: THREE.Material; perItem: number; tinted?: boolean;
    farModel?: FarModel; viewDetail?: ViewDetail;
  }>,
): Generator<void, RailingBatch | null, void> {
  if (!entries.length) return null;
  const group = new THREE.Group();
  group.name = name;
  const items: RailingItem[] = [];
  for (const { section, look, post } of entries) {
    const { foot, yaw } = sectionFrame(section);
    items.push({ x: foot.x, y: foot.y, z: foot.z, yaw, look, parts: sectionParts(section, look, post) });
    if (items.length % SECTIONS_PER_YIELD === 0) yield;
  }
  const matrix = new THREE.Matrix4();
  const base = new THREE.Matrix4();
  const partMatrix = new THREE.Matrix4();
  const slant = new THREE.Matrix4();
  const standing = new THREE.Quaternion();
  const at = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const colour = new THREE.Color();
  for (const spec of meshes) {
    const mesh = new THREE.InstancedMesh(spec.geometry, spec.material, items.length * spec.perItem);
    mesh.name = spec.name;
    if (spec.farModel) mesh.userData.farModel = spec.farModel;
    if (spec.viewDetail) mesh.userData.viewDetail = spec.viewDetail;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      base.compose(at.set(item.x, item.y, item.z), standing.setFromAxisAngle(_up, item.yaw), _unit);
      for (const piece of item.parts) {
        if (piece.mesh !== spec.name) continue;
        // A part a look does not have is drawn as nothing, at the section rather than at
        // the origin: the registry measures it from its section.
        if (piece.half.lengthSq() > 0) scale.copy(piece.half).multiplyScalar(2);
        else scale.set(0, 0, 0);
        partMatrix.compose(piece.centre, piece.quaternion, scale);
        if (piece.rise && scale.y > 0) partMatrix.multiply(slant.makeShear(0, 0, 0, 0, 0, piece.rise / scale.y));
        matrix.multiplyMatrices(base, partMatrix);
        mesh.setMatrixAt(index * spec.perItem + piece.slot, matrix);
        if (spec.tinted) mesh.setColorAt(index * spec.perItem + piece.slot, colour.setHex(RAILING_PAINTS[item.look.tone]));
      }
      if (index % SECTIONS_PER_YIELD === SECTIONS_PER_YIELD - 1) yield;
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    group.add(mesh);
  }
  return { group, items };
}

/** Metres across the squares railingCells files sections in. */
const RAILING_CELL = 192;

/**
 * `entries` by the square their sections stand in, for a batch a square. A batch is culled as
 * a unit, and a motorway's railings reach as far as it does: round Kungsgatan the beams of
 * every section were 136 000 triangles, drawn whichever way the camera faced.
 */
export function railingCells(entries: readonly RailingEntry[]): RailingEntry[][] {
  const cells = new Map<string, RailingEntry[]>();
  for (const { id, look, sections } of entries) {
    const own = new Map<string, RailingSection[]>();
    for (const section of sections) {
      const key = `${Math.floor((section.a.x + section.b.x) / 2 / RAILING_CELL)},${Math.floor((section.a.z + section.b.z) / 2 / RAILING_CELL)}`;
      const filed = own.get(key);
      if (filed) filed.push(section);
      else own.set(key, [section]);
    }
    for (const [key, filed] of own) {
      const entry = { id, look, sections: filed };
      const cell = cells.get(key);
      if (cell) cell.push(entry);
      else cells.set(key, [entry]);
    }
  }
  return [...cells.values()];
}

type RailingBatches = { railing: RailingBatch | null; guardrail: RailingBatch | null };

/** The handrail alone: the rails under it and the posts are a tenth of a pixel by there. Made
 * once and kept, as the cells that share them come and go. */
const FAR_PANEL: FarModel = { geometry: stripsGeometry([[PANEL_RAILS[0][0] - 0.5, PANEL_RAILS[0][1] - 0.5, 1]]), size: FAR_SIZE };
const FAR_BEAM: FarModel = { geometry: stripsGeometry([[-0.5, 0.5, 1]]), size: FAR_SIZE };

/** What railings are drawn with; one set does for every cell of them. */
export function createRailingMaterials() {
  return {
    painted: withWear(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0.35 }), { fixed: true, rust: 0.3 }),
    steel: withWear(new THREE.MeshStandardMaterial({ color: 0x9aa0a4, roughness: 0.45, metalness: 0.7 }), { fixed: true, rust: 0.6 }),
  };
}

/** The railings of `entries`, one batch per look, either null where no section has it. */
export function* createRailingBatchesJob(
  entries: readonly RailingEntry[],
  { painted, steel } = createRailingMaterials(),
): Generator<void, RailingBatches, void> {
  const of = (style: RailingLook['style']) => entries
    .filter((entry) => entry.look.style === style)
    .flatMap(({ sections, look }) => {
      const posts = style === 'guardrail' ? postsOf(sections) : [];
      return sections.map((section, index) => ({ section, look, post: posts[index] ?? true }));
    });
  const tall = of('railing');
  const guardrails = of('guardrail');
  const railing = yield* batchOfJob('world:railings:railing', tall, [
    { name: 'world:railings:panels', geometry: panelGeometry(), material: painted, perItem: 1, tinted: true, farModel: FAR_PANEL },
  ]);
  const guardrail = yield* batchOfJob('world:railings:guardrail', guardrails, [
    { name: 'world:railings:posts', geometry: new THREE.BoxGeometry(1, 1, 1), material: steel, perItem: 1, viewDetail: { size: GUARDRAIL_POST_SIDE } },
    { name: 'world:railings:beams', geometry: beamGeometry(), material: steel, perItem: 2, farModel: FAR_BEAM },
  ]);
  return { railing, guardrail };
}

/** `createRailingBatchesJob` run to the end. */
export function createRailingBatches(entries: readonly RailingEntry[]): RailingBatches {
  const job = createRailingBatchesJob(entries);
  for (let step = job.next(); ; step = job.next()) if (step.done) return step.value;
}

const _up = new THREE.Vector3(0, 1, 0);
const _unit = new THREE.Vector3(1, 1, 1);

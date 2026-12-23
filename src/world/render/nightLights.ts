/**
 * Takes the scene's spotlights out of it by day, and has the other set of shaders ready
 * before either is needed.
 *
 * The number of lights is compiled into every lit program, so the lamps', the headlights'
 * and the torch's fourteen spotlights used to stay in the scene at intensity 0 by day:
 * taking them out recompiled the whole city at once, at dusk and again at dawn. But a light
 * at 0 is not free. Every lit pixel still goes through it, and its place is sent to every
 * lit program each time the camera moves, which was half of all WebGL calls of a daytime
 * frame walking through central Stockholm.
 *
 * So there are two sets, with the spotlights and without. The one the world opened in is
 * compiled under the curtain as it always was, and the other in play, a program at a time,
 * against a stand-in scene that holds the other set's lights: the live scene is never
 * touched, and three keeps both programs with the material. The switch waits until they
 * are ready.
 */
import * as THREE from 'three';

/** Between two new programs while there is no hurry: a link takes some of the GPU's time
 * even where the driver does it aside. */
const PREPARE_INTERVAL_MS = 200;
/** What one call spends on materials whose program is there already. */
const PREPARE_BUDGET_MS = 1.5;

interface LinkingProgram {
  isReady?: () => boolean;
}

export interface NightLights {
  /** Whether the spotlights are in the scene. */
  lit(): boolean;
  /** Keeps `root`'s materials holding both sets' programs, though it is never drawn: the
   * shader warm-up's world, which outlives any material of the real one. */
  hold(root: THREE.Object3D): void;
  /** The world has new surfaces, perhaps with programs of their own. */
  refresh(): void;
  /** Something every lit program is compiled for has changed (the shadows): begin again. */
  reset(): void;
  /**
   * Called each frame: the set wanted, and whether there is time to prepare the other.
   * True on the frame the lights go in or out.
   */
  update(wantLit: boolean, mayPrepare: boolean): boolean;
}

export interface NightLightsOptions {
  scene: THREE.Scene;
  spotlights: readonly THREE.Light[];
  renderer: { info: { programs: readonly unknown[] | null } };
  /** renderer.compile, in the render target the world is drawn to. */
  compile: (object: THREE.Object3D, lights: THREE.Scene) => void;
  /** The set to open in. */
  lit: boolean;
  now?: () => number;
}

export function createNightLights({
  scene, spotlights, renderer, compile, lit: opensLit, now = () => performance.now(),
}: NightLightsOptions): NightLights {
  const spots = new Set<THREE.Object3D>(spotlights);
  const held: THREE.Object3D[] = [];
  let lit = opensLit;
  const show = () => { for (const light of spotlights) light.visible = lit; };
  show();

  /** The other set's lights, as three's compile asks a scene for them. */
  const standIn = new THREE.Scene();
  const others: THREE.Object3D[] = [];
  standIn.traverseVisible = (visit) => { for (const light of others) visit(light); };

  /** Materials with both programs. One disposed and made again is another object. */
  let prepared = new WeakSet<THREE.Material>();
  let queue: THREE.Object3D[] | null = null;
  let stale = true;
  let linking: LinkingProgram[] = [];
  let lastLinkAt = -Infinity;

  const materialsOf = (object: THREE.Object3D): readonly THREE.Material[] => {
    const material = (object as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    return !material ? [] : Array.isArray(material) ? material : [material];
  };
  const collect = (): THREE.Object3D[] => {
    const found: THREE.Object3D[] = [];
    const seen = new Set<THREE.Material>();
    const visit = (object: THREE.Object3D) => {
      let fresh = false;
      for (const material of materialsOf(object)) {
        if (prepared.has(material) || seen.has(material)) continue;
        seen.add(material);
        fresh = true;
      }
      if (fresh) found.push(object);
    };
    for (const root of held) root.traverse(visit);
    scene.traverse(visit);
    return found;
  };

  const prepare = (hurry: boolean): void => {
    linking = linking.filter((program) => program.isReady && !program.isReady());
    if (linking.length && !hurry) return;
    if (!hurry && now() - lastLinkAt < PREPARE_INTERVAL_MS) return;
    if (stale) {
      stale = false;
      queue = collect();
    }
    if (!queue?.length) return;
    others.length = 0;
    scene.traverseVisible((object) => { if ((object as THREE.Light).isLight && !spots.has(object)) others.push(object); });
    if (!lit) others.push(...spotlights);
    standIn.fog = scene.fog;
    standIn.environment = scene.environment;
    standIn.background = scene.background;
    const start = now();
    while (queue.length) {
      const object = queue.pop()!;
      const before = renderer.info.programs?.length ?? 0;
      compile(object, standIn);
      for (const material of materialsOf(object)) prepared.add(material);
      const programs = renderer.info.programs ?? [];
      if (programs.length > before) {
        linking.push(...programs.slice(before) as LinkingProgram[]);
        lastLinkAt = now();
        if (!hurry) return;
      }
      if (now() - start >= PREPARE_BUDGET_MS) return;
    }
  };

  return {
    lit: () => lit,
    hold(root) {
      held.push(root);
      stale = true;
    },
    refresh() {
      stale = true;
    },
    reset() {
      prepared = new WeakSet();
      stale = true;
    },
    update(wantLit, mayPrepare) {
      const wanted = wantLit !== lit;
      if (wanted || mayPrepare) prepare(wanted);
      if (!wanted || stale || queue?.length || linking.length) return false;
      lit = wantLit;
      show();
      return true;
    },
  };
}

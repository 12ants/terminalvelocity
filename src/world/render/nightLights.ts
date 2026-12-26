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
 *
 * The PS2 look, and a low automatic quality, have another set: a few lights that stand in for
 * all the others (fewLights.ts). The street lamps' own are out there (bakedNight in
 * renderOptions.ts), and left in at 0 they still cost every vertex in the world four shadow
 * coordinates and every lit pixel four lights.
 *
 * The few are in by day as well, so there the day and the night are one set of programs. Four
 * that are out cost a pixel four comparisons (unlitLights.ts), and preparing a second set in
 * play cost far more: some 45 programs, one a second, for the first minute and again for what
 * streamed in, and a slow driver stopped the picture for up to a second at each.
 */
import * as THREE from 'three';

/** Between two new programs while there is no hurry: a link takes some of the GPU's time
 * even where the driver does it aside, and what the picture waits for queues behind it. */
const PREPARE_INTERVAL_MS = 1_000;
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
   * Called each frame: the set wanted, whether there is time to prepare the other, and
   * whether it is to be the few, day and night. True on the frame lights go in or out.
   */
  update(wantLit: boolean, mayPrepare: boolean, few?: boolean): boolean;
}

/** By day, at night, and with the few at any hour. */
type LightSet = 'day' | 'night' | 'few';

export interface NightLightsOptions {
  scene: THREE.Scene;
  spotlights: readonly THREE.Light[];
  /** What stands in for all of them at a low quality. */
  fewLights?: readonly THREE.Light[];
  renderer: { info: { programs: readonly unknown[] | null } };
  /** renderer.compile, in the render target the world is drawn to. */
  compile: (object: THREE.Object3D, lights: THREE.Scene) => void;
  /** The set to open in: at night, and whether by the few. */
  lit: boolean;
  few?: boolean;
  now?: () => number;
}

/** Whether three draws a material with the scene's lights (its materialNeedsLights), or it
 * stands in for the shadow maps' (shadowPrograms.ts), whose programs go by them too. For any
 * other there is nothing to prepare, and it does harm: three draws an unlit material with the
 * program it was last compiled for, so the frame stopped to wait for the one still linking. */
function needsLights(material: THREE.Material): boolean {
  const { isMeshStandardMaterial, isMeshLambertMaterial, isMeshPhongMaterial, isMeshToonMaterial, isShadowMaterial, isShaderMaterial, isMeshDepthMaterial, lights } = material as
    unknown as Record<string, boolean | undefined>;
  return !!(isMeshStandardMaterial || isMeshLambertMaterial || isMeshPhongMaterial || isMeshToonMaterial || isShadowMaterial || isMeshDepthMaterial || (isShaderMaterial && lights));
}

export function createNightLights({
  scene, spotlights, fewLights = [], renderer, compile, lit: opensLit, few: opensFew = false, now = () => performance.now(),
}: NightLightsOptions): NightLights {
  const spots = new Set<THREE.Light>([...spotlights, ...fewLights]);
  const held: THREE.Object3D[] = [];
  const lightsOf: Record<LightSet, readonly THREE.Light[]> = { day: [], night: spotlights, few: fewLights };
  const setFor = (wantLit: boolean, few: boolean): LightSet => (few && fewLights.length ? 'few' : wantLit ? 'night' : 'day');
  let current: LightSet = setFor(opensLit, opensFew);
  const show = () => {
    const shown = new Set(lightsOf[current]);
    for (const light of spots) light.visible = shown.has(light);
  };
  show();

  /** The other set's lights, as three's compile asks a scene for them. */
  const standIn = new THREE.Scene();
  const others: THREE.Object3D[] = [];
  standIn.traverseVisible = (visit) => { for (const light of others) visit(light); };

  /** Materials with each set's program. One disposed and made again is another object. */
  const nonePrepared = (): Record<LightSet, WeakSet<THREE.Material>> => (
    { day: new WeakSet(), night: new WeakSet(), few: new WeakSet() });
  let prepared = nonePrepared();
  /** The set being made ready. */
  let target: LightSet = current === 'day' ? 'night' : 'day';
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
        if (prepared[target].has(material) || seen.has(material) || !needsLights(material)) continue;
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
    scene.traverseVisible((object) => { if ((object as THREE.Light).isLight && !spots.has(object as THREE.Light)) others.push(object); });
    others.push(...lightsOf[target]);
    standIn.environment = scene.environment;
    standIn.background = scene.background;
    const start = now();
    while (queue.length) {
      const object = queue.pop()!;
      const before = renderer.info.programs?.length ?? 0;
      // three draws the shadow maps outside the scene and its fog.
      const forShadows = materialsOf(object).some((material) => (material as THREE.MeshDepthMaterial).isMeshDepthMaterial);
      standIn.fog = forShadows ? null : scene.fog;
      compile(object, standIn);
      for (const material of materialsOf(object)) {
        prepared[target].add(material);
        prepared[current].add(material); // Drawn in it already.
      }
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
    lit: () => current !== 'day',
    hold(root) {
      held.push(root);
      stale = true;
    },
    refresh() {
      stale = true;
    },
    reset() {
      prepared = nonePrepared();
      stale = true;
    },
    update(wantLit, mayPrepare, few = false) {
      const want = setFor(wantLit, few);
      const wanted = want !== current;
      // Nothing else is ever drawn: no other set to have ready.
      if (!wanted && current === 'few') return false;
      const next = wanted ? want : current === 'day' ? 'night' : 'day';
      if (next !== target) {
        target = next;
        stale = true;
      }
      // Dusk will not wait. Going to or from the few will, which light any hour: a phone
      // that has just dropped its quality has no time for a burst of links.
      const hurry = wanted && (wantLit ? current === 'day' : current === 'night' && want === 'day');
      if (hurry || mayPrepare) prepare(hurry);
      if (!wanted || stale || queue?.length || linking.length) return false;
      current = want;
      show();
      return true;
    },
  };
}

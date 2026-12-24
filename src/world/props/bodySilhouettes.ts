/**
 * The outline of whatever the player is, as each of a few lights sees it, for the shadows
 * lightShadows.ts lays on the ground.
 *
 * Those shadows were a dark bar from the middle of the body: cut off square at the feet, and
 * the same bar whatever the body did. A shadow is the body's outline from the light, so that
 * is drawn, once a light, flat white into a tile of one small texture, and the ground reads it
 * back along the line to the light. It meets each foot where the foot stands and walks with
 * the legs, as the sun's does.
 *
 * A shadow map would do as much for a light in the scene; these lights are pools baked into
 * the lamp map, and at the lowest quality a real one costs every lit pixel. This costs one
 * change of render target and the body's own two or three draws a light, with no depth and
 * no lighting, and the lookup only where a shadow lies.
 */
import * as THREE from 'three';

/** On the meshes that cast a shadow, beside the layers they are drawn on: a body's glows,
 * lights and labels are under it too and have no outline. */
export const SILHOUETTE_LAYER = 4;
/** A tile's side in texels. The soft edge is several texels wide, so more would not show. */
export const SILHOUETTE_TILE = 96;
/** How much of a tile the body's sphere fills: the rest is the room its soft edge needs. */
const TILE_FILL = 0.78;
/** The nearest a light may be to the middle of the body, in radii of its sphere. Nearer, the
 * view of it opens past any lens. */
const NEAREST_LIGHT = 1.15;

/** The renderer as this needs it, so the rest can be tested without WebGL. */
export type SilhouetteRenderer = Pick<THREE.WebGLRenderer,
  'render' | 'clear' | 'setRenderTarget' | 'getRenderTarget' | 'getClearColor' | 'getClearAlpha' | 'setClearColor' | 'autoClear'
> & { shadowMap: { needsUpdate: boolean } };

export interface BodySilhouettes {
  readonly texture: THREE.Texture;
  readonly tiles: number;
  /** Aims tile `index` from a light at a sphere round a body. False if the light is too close
   * to see the whole of it. */
  aim(index: number, light: THREE.Vector3, centre: THREE.Vector3, radius: number): boolean;
  /** World space to the texture, for tile `index` as last aimed: (u, v) after the divide. */
  toTexture(index: number, out: THREE.Matrix4): THREE.Matrix4;
  /** The tile's edges in the texture: u from, u to. */
  tileRange(index: number, out: THREE.Vector2): THREE.Vector2;
  /** Draws `body` into the first `count` tiles. */
  draw(renderer: SilhouetteRenderer, body: THREE.Object3D, count: number): void;
  dispose(): void;
}

export function createBodySilhouettes(tiles: number): BodySilhouettes {
  const target = new THREE.WebGLRenderTarget(SILHOUETTE_TILE * tiles, SILHOUETTE_TILE, {
    depthBuffer: false,
    // Read at a coarser level where the edge is softest: a handful of samples eight texels
    // apart in the full picture lay down a stripe each along a long shadow.
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
  });
  target.texture.name = 'body-silhouettes';
  target.scissorTest = true;
  const material = new THREE.MeshBasicMaterial({
    color: 0xffffff, side: THREE.DoubleSide, depthTest: false, depthWrite: false, fog: false, toneMapped: false,
  });
  // A scene of its own holding the body by reference: added, it would leave the world's.
  const stage = new THREE.Scene();
  stage.overrideMaterial = material;
  stage.matrixWorldAutoUpdate = false;
  const cameras = Array.from({ length: tiles }, () => {
    const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 60);
    camera.layers.set(SILHOUETTE_LAYER);
    return camera;
  });
  const clearColor = new THREE.Color();
  const toTile = new THREE.Matrix4();

  return {
    texture: target.texture,
    tiles,
    aim(index, light, centre, radius) {
      const distance = light.distanceTo(centre);
      if (distance < radius * NEAREST_LIGHT) return false;
      const camera = cameras[index];
      camera.position.copy(light);
      // Up is along the ground away from the light, which a lamp straight overhead leaves
      // well defined and the world's up does not.
      camera.up.set(centre.x - light.x, 0, centre.z - light.z);
      if (camera.up.lengthSq() < 1e-6) camera.up.set(1, 0, 0);
      camera.up.normalize();
      camera.lookAt(centre);
      camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(Math.asin(radius / distance)) / TILE_FILL));
      camera.near = Math.max(0.05, distance - radius);
      camera.far = distance + radius;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      return true;
    },
    toTexture(index, out) {
      const camera = cameras[index];
      toTile.set(
        0.5 / tiles, 0, 0, (index + 0.5) / tiles,
        0, 0.5, 0, 0.5,
        0, 0, 1, 0,
        0, 0, 0, 1,
      );
      return out.multiplyMatrices(toTile, camera.projectionMatrix).multiply(camera.matrixWorldInverse);
    },
    tileRange: (index, out) => out.set(index / tiles, (index + 1) / tiles),
    draw(renderer, body, count) {
      if (count <= 0) return;
      // Where the body is now, not where the last frame drew it: at the 14 frames a second of
      // a slow phone that is a tenth of a metre of the feet sliding on their shadow.
      body.updateMatrixWorld();
      stage.children[0] = body;
      const previousTarget = renderer.getRenderTarget();
      const { autoClear, shadowMap } = renderer;
      const shadowsDue = shadowMap.needsUpdate;
      const alpha = renderer.getClearAlpha();
      renderer.getClearColor(clearColor);
      renderer.autoClear = false;
      // Held, or a lamp the body carries would spend the city's pending shadow pass here. Not
      // by switching the maps off: the sun's shadow cache starts over when they are.
      shadowMap.needsUpdate = false;
      renderer.setClearColor(0x000000, 0);
      try {
        target.scissor.set(0, 0, SILHOUETTE_TILE * tiles, SILHOUETTE_TILE);
        renderer.setRenderTarget(target);
        renderer.clear(true, false, false);
        for (let index = 0; index < count; index += 1) {
          target.viewport.set(index * SILHOUETTE_TILE, 0, SILHOUETTE_TILE, SILHOUETTE_TILE);
          target.scissor.copy(target.viewport);
          renderer.setRenderTarget(target);
          renderer.render(stage, cameras[index]);
        }
      } finally {
        stage.children.length = 0;
        renderer.autoClear = autoClear;
        shadowMap.needsUpdate = shadowsDue;
        renderer.setClearColor(clearColor, alpha);
        renderer.setRenderTarget(previousTarget);
      }
    },
    dispose() {
      target.dispose();
      material.dispose();
    },
  };
}

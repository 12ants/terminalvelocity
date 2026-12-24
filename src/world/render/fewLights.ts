/**
 * A few spotlights that stand in for all of the scene's at a low quality.
 *
 * The number of lights is compiled into every lit program, and each one costs every lit
 * pixel whether it is on or not. Eleven are kept at hand for the car, the bus, the torch and
 * other vehicles, of which a street at night has two to four on. At a low quality the scene
 * holds these instead (nightLights.ts), and each frame they take the places of the ones on.
 */
import * as THREE from 'three';

/** Two pairs of headlights: the player's and the nearest other's. */
export const FEW_LIGHTS = 4;

export interface FewLights {
  readonly lights: readonly THREE.SpotLight[];
  attach(parent: THREE.Object3D): void;
  /** Copies the first of the sources that are on; the rest of the stand-ins go out. */
  update(): void;
}

export function createFewLights(sources: readonly THREE.SpotLight[], count = FEW_LIGHTS): FewLights {
  const lights = Array.from({ length: count }, (_, index) => {
    const light = new THREE.SpotLight(0xffffff, 0);
    light.name = `world:few-lights-${index}`;
    light.castShadow = false;
    return light;
  });
  return {
    lights,
    attach(parent) {
      for (const light of lights) parent.add(light, light.target);
    },
    update() {
      let used = 0;
      for (const source of sources) {
        if (used === lights.length) return;
        if (source.intensity <= 0) continue;
        const light = lights[used];
        used += 1;
        light.color.copy(source.color);
        light.intensity = source.intensity;
        light.distance = source.distance;
        light.angle = source.angle;
        light.penumbra = source.penumbra;
        light.decay = source.decay;
        // The sources ride on a car or a bus; these stand in the world.
        source.getWorldPosition(light.position);
        source.target.getWorldPosition(light.target.position);
      }
      for (; used < lights.length; used += 1) lights[used].intensity = 0;
    },
  };
}

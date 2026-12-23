/**
 * Sending each program the scene's lights once a render, and none of those that are out.
 *
 * three sends a lit program every light again at each change of material, though all of them
 * are the same until the next render. At night that is some two hundred numbers for each of a
 * city frame's hundred and twenty changes, about forty-five programs' worth of which are news:
 * the rest is compared with what was there and thrown away.
 *
 * What is news is mostly about lights that are out. A light's place is sent as the camera sees
 * it, so it changes whenever the camera moves, and the fifteen spotlights are all in the scene
 * at night (nightLights.ts) though a street has four lamps lit and no headlights near: half
 * of the WebGL calls of a night frame in the city.
 */
import type * as THREE from 'three';

/** One of a WebGLProgram's uniforms, as three keeps it (WebGLUniforms.js). */
interface SentUniform {
  setValue(gl: unknown, value: unknown, textures?: unknown): void;
  /** An array of structs' elements, or a struct's fields; `id` is an element's index. */
  seq?: SentUniform[];
}

/** Arrays of lights that each shine in their own colour, black when out. */
const LIGHT_ARRAYS = ['spotLights', 'pointLights'];

/** Has an element of a light array left alone from one time it is sent black to the next time
 * it is not: wherever a black light is said to be, it adds nothing. */
function skipWhileOut(element: SentUniform): void {
  const send = element.setValue;
  let out = false;
  element.setValue = function setValue(gl, value, textures) {
    const colour = (value as { color?: THREE.Color } | undefined)?.color;
    const nowOut = colour !== undefined && colour.r === 0 && colour.g === 0 && colour.b === 0;
    if (nowOut && out) return;
    out = nowOut;
    send.call(this, gl, value, textures);
  };
}

/** The scene's lights. Not their shadow maps: a texture is bound to a unit counted out afresh
 * for each material, and a map not sent would leave its unit to another. */
const LIGHT_UNIFORMS = [
  'ambientLightColor', 'lightProbe',
  'directionalLights', 'directionalLightShadows', 'directionalShadowMatrix',
  'spotLights', 'spotLightShadows', 'spotLightMatrix',
  'pointLights', 'pointLightShadows', 'pointShadowMatrix',
  'hemisphereLights',
];

/**
 * Has a program take each of its light uniforms once a render: `info.render.frame` counts
 * every render, the environment's and the shadow warm-up's too. The value's identity is
 * checked as well, since a scene's lights are arrays of its own that three fills in place.
 */
export function sendLightsOnceARender(uniforms: unknown, info: Pick<THREE.WebGLInfo, 'render'>): void {
  const map = (uniforms as { map?: Record<string, SentUniform | undefined> } | undefined)?.map;
  if (!map) return;
  for (const name of LIGHT_UNIFORMS) {
    const uniform = map[name];
    if (!uniform) continue;
    if (LIGHT_ARRAYS.includes(name)) uniform.seq?.forEach(skipWhileOut);
    const send = uniform.setValue;
    let sentIn = -1;
    let sent: unknown;
    uniform.setValue = function setValue(gl, value, textures) {
      const { frame } = info.render;
      if (frame === sentIn && value === sent) return;
      sentIn = frame;
      sent = value;
      send.call(this, gl, value, textures);
    };
  }
}

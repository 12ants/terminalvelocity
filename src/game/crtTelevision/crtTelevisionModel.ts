/**
 * A small CRT television in the low-poly look of a PS2-era game: a chunky charcoal shell
 * with the tube's back tapering away behind it, a bezel round a slightly bulging 4:3
 * screen, a strip of buttons and a power light. Built from a few boxes so it costs a
 * handful of draws and no download.
 *
 * Centred on its origin, which is its physics body's centre, so the body's pose can be
 * copied onto it as it is.
 */
import * as THREE from 'three';

export const CRT_TV_SIZE = { width: 0.5, height: 0.42, depth: 0.45 } as const;

/** Depth of the full-size front of the shell; the rest is the tube's tapering back. */
const FRONT_DEPTH = 0.2;
/** The tube's back, as a share of the front's width and height. */
const BACK_SCALE = 0.62;
/** The picture, 4:3 like the clip and like every set of the era. */
const SCREEN_WIDTH = 0.36;
const SCREEN_HEIGHT = 0.27;
/** Raised over the button strip along the bottom. */
const SCREEN_LIFT = 0.035;
/** How far the glass bulges out at its middle, metres. */
const SCREEN_BULGE = 0.012;
const BEZEL_MARGIN = 0.018;
/** Lines the scanline pattern draws: the clip's own 144. */
const SCAN_LINES = 144;

// The scene's depth buffer is logarithmic (rendererSetup.ts): without these chunks the
// screen writes ordinary depth, which loses to the shell's log depth at every distance and
// leaves the bezel framing nothing.
const SCREEN_VERTEX = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;

const SCREEN_FRAGMENT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform sampler2D map;
uniform float signal;
uniform float scanLines;
varying vec2 vUv;
void main() {
  #include <logdepthbuf_fragment>
  vec2 centred = vUv * 2.0 - 1.0;
  centred *= 1.0 + 0.07 * dot(centred.yx, centred.yx);
  vec2 uv = centred * 0.5 + 0.5;
  vec3 color = vec3(0.0);
  if (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
    vec3 picture = texture2D(map, uv).rgb;
    color = mix(vec3(0.015, 0.02, 0.025), picture * 1.2, signal);
    // Scanlines fade out once a line is thinner than a pixel: drawn any smaller they
    // turn into moire bands rolling over the picture.
    float line = uv.y * scanLines;
    float fade = clamp(1.5 - 2.0 * fwidth(line), 0.0, 1.0);
    color *= 1.0 - 0.28 * fade * (0.5 + 0.5 * cos(line * 6.2831853));
    color *= 1.0 - 0.45 * dot(centred, centred) * 0.5;
  }
  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
}
`;

export interface CrtTelevisionModel {
  group: THREE.Group;
  screen: THREE.Mesh;
  dispose(): void;
}

/** The shell: a box whose back half narrows toward the rear, its bottom kept flat so it
 * sits on the ground like the real thing. */
function shellGeometry(): THREE.BufferGeometry {
  const { width, height, depth } = CRT_TV_SIZE;
  const front = new THREE.BoxGeometry(width, height, FRONT_DEPTH);
  front.translate(0, 0, depth / 2 - FRONT_DEPTH / 2);
  const back = new THREE.BoxGeometry(width - 0.04, height - 0.03, depth - FRONT_DEPTH);
  const position = back.getAttribute('position');
  const bottom = -height / 2;
  for (let index = 0; index < position.count; index += 1) {
    if (position.getZ(index) > 0) continue;
    position.setX(index, position.getX(index) * BACK_SCALE);
    position.setY(index, bottom + (position.getY(index) - bottom) * BACK_SCALE);
  }
  back.translate(0, 0, -FRONT_DEPTH / 2);
  back.computeVertexNormals();
  return mergeBoxes([front, back]);
}

/** Two boxes as one geometry, so the shell is one draw. */
function mergeBoxes(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  for (const part of parts) {
    const flat = part.toNonIndexed();
    positions.push(...flat.getAttribute('position').array);
    normals.push(...flat.getAttribute('normal').array);
    flat.dispose();
    part.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return merged;
}

/** The glass: a plane bowed out toward its middle, as a tube's face is. */
function screenGeometry(): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(SCREEN_WIDTH, SCREEN_HEIGHT, 8, 6);
  const position = geometry.getAttribute('position');
  for (let index = 0; index < position.count; index += 1) {
    const u = position.getX(index) / (SCREEN_WIDTH / 2);
    const v = position.getY(index) / (SCREEN_HEIGHT / 2);
    position.setZ(index, SCREEN_BULGE * (1 - u * u) * (1 - v * v));
  }
  return geometry;
}

export function createCrtTelevisionModel(screenTexture: THREE.Texture | null): CrtTelevisionModel {
  const { width, height, depth } = CRT_TV_SIZE;
  const frontZ = depth / 2;
  const group = new THREE.Group();
  group.name = 'crt-television';

  const plastic = new THREE.MeshStandardMaterial({ color: 0x323336, roughness: 0.62, metalness: 0, flatShading: true });
  const trim = new THREE.MeshStandardMaterial({ color: 0x18181a, roughness: 0.5, metalness: 0, flatShading: true });
  const buttonPlastic = new THREE.MeshStandardMaterial({ color: 0x5a5c61, roughness: 0.45, metalness: 0, flatShading: true });
  const powerLight = new THREE.MeshBasicMaterial({ color: 0x3dff6a });

  const shell = new THREE.Mesh(shellGeometry(), plastic);
  shell.castShadow = true;
  shell.receiveShadow = true;
  group.add(shell);

  // The bezel stands proud of the front by a few millimetres, the glass just proud of that.
  const bezel = new THREE.Mesh(
    new THREE.BoxGeometry(SCREEN_WIDTH + BEZEL_MARGIN * 2, SCREEN_HEIGHT + BEZEL_MARGIN * 2, 0.006),
    trim,
  );
  bezel.position.set(0, SCREEN_LIFT, frontZ - 0.002);
  group.add(bezel);

  const screenMaterial = new THREE.ShaderMaterial({
    uniforms: {
      map: { value: screenTexture },
      signal: { value: screenTexture ? 1 : 0 },
      scanLines: { value: SCAN_LINES },
    },
    vertexShader: SCREEN_VERTEX,
    fragmentShader: SCREEN_FRAGMENT,
    // A lit screen: no fog to grey it out, no tone mapping to dim it.
    fog: false,
    toneMapped: false,
  });
  const screen = new THREE.Mesh(screenGeometry(), screenMaterial);
  screen.name = 'crt-screen';
  screen.position.set(0, SCREEN_LIFT, frontZ + 0.0015);
  group.add(screen);

  const stripY = -height / 2 + 0.04;
  const buttonGeometry = new THREE.BoxGeometry(0.026, 0.014, 0.008);
  for (let index = 0; index < 3; index += 1) {
    const button = new THREE.Mesh(buttonGeometry, buttonPlastic);
    button.position.set(width / 2 - 0.05 - index * 0.036, stripY, frontZ - 0.003);
    group.add(button);
  }
  const light = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.01, 0.006), powerLight);
  light.position.set(-width / 2 + 0.045, stripY, frontZ - 0.002);
  group.add(light);

  return {
    group,
    screen,
    dispose() {
      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      group.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return;
        geometries.add(child.geometry);
        for (const material of [child.material].flat()) materials.add(material);
      });
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
    },
  };
}

/**
 * Sky dome: a gradient (horizon → zenith) backdrop with the sun and its glow, drifting
 * clouds (clouds.ts), a fading
 * procedural star field and a moon, replacing what used to be a single flat clear color.
 * One large inside-out box, recentred on whichever camera is drawing it, so it always
 * surrounds the viewer regardless of how far the world has streamed from the origin. A box
 * and not a sphere: the colour goes by the direction alone, which twelve triangles give a
 * pixel as exactly as the sphere's 1,184 did.
 */
import * as THREE from 'three';

import { CLOUD_GLSL, cloudDrift, cloudEdge, FAIR_COVER_EDGE, getCloudTexture, type CloudLight } from './clouds';

/** Comfortably inside WORLD_CAMERA_FAR (rendererSetup.ts) so the dome never gets
 * clipped, but far enough out that nothing in the world reads as "inside" it. The margin
 * only holds with the dome centred on the camera itself — see the onBeforeRender hook
 * below. */
export const SKY_RADIUS = 2_400;

const SKY_VERTEX_SHADER = `
  varying vec3 vDir;

  void main() {
    // The dome is unrotated and centered on the viewer — object-space position already
    // points in the right direction, no need for a world matrix. Not normalized here: the
    // blend between two unit vectors is not the direction of the point between them.
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    // On the far plane exactly: what a cleared depth buffer holds, and behind all else.
    #ifdef USE_REVERSED_DEPTH_BUFFER
      gl_Position.z = 0.0;
    #else
      gl_Position.z = gl_Position.w;
    #endif
  }
`;

export const SKY_FRAGMENT_SHADER = `
  uniform vec3 uHorizonColor;
  uniform vec3 uZenithColor;
  uniform vec3 uMoonDirection;
  uniform float uStarVisibility;
  uniform vec3 uSunDirection;
  uniform vec3 uSunColor;
  uniform float uSunGlow;
  uniform float uRainbow;

  varying vec3 vDir;

  #include <common>
  #include <dithering_pars_fragment>
${CLOUD_GLSL}

  float hash(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }

  void main() {
    vec3 dir = normalize(vDir);

    // Under eye level there is only the fog's own colour, which everything below ramps in
    // from. From a roof or the air it is a third of the sky's pixels.
    if (dir.y < -0.004) {
      gl_FragColor = vec4(uHorizonColor, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      #include <dithering_fragment>
      return;
    }

    // Vertical gradient: horizon color at eye level, zenith color straight up. Eased
    // (pow < 1) so the color shifts faster near the horizon, matching how a real sky
    // reads — the band right above the horizon changes more than the deep zenith does.
    float height = clamp(dir.y, 0.0, 1.0);
    vec3 color = mix(uHorizonColor, uZenithColor, pow(height, 0.55));

    // Forward scatter around the sun: a wide warm wash plus a tighter halo, strongest
    // at golden hour (see SkyState.sunGlow). Without it the whole horizon was one colour
    // at sunset, the side facing away from the sun as red as the side facing it, and
    // nothing in the sky said where the sun was. Both this and the darkening of the
    // side away from the sun ramp in from exactly zero at the horizon line: that is
    // where the fogged ground meets the dome in the plain fog colour, and anything left
    // there draws the horizon as a seam.
    float sunMu = dot(dir, normalize(uSunDirection));
    float towardSun = max(sunMu, 0.0);
    float glowLift = smoothstep(0.0, 0.08, dir.y);
    // To the sixth and the 48th.
    float wash = towardSun * towardSun * towardSun;
    wash *= wash;
    float halo = wash * wash;
    halo *= halo;
    halo *= halo;
    color += uSunColor * uSunGlow * glowLift * (wash * 0.35 + halo * 0.8);
    color *= 1.0 - 0.18 * uSunGlow * max(-sunMu, 0.0) * (1.0 - height) * smoothstep(0.0, 0.15, dir.y);

    // The disc itself. Far brighter than anything else in the frame, so tone mapping
    // rolls it to white with a rim of the sun's own colour, and it fades out with the
    // same night factor that fades the stars in. It also sinks into the horizon line:
    // the dome follows the camera's height, so from a raised camera the band just under
    // eye level is plain fog-coloured dome rather than ground, and a full-strength disc
    // stood in it for minutes after sunset.
    float horizonSink = smoothstep(-0.004, 0.0, dir.y);
    float sunDisc = smoothstep(0.99990, 0.99996, sunMu) * horizonSink;
    color += uSunColor * sunDisc * 12.0 * (1.0 - uStarVisibility);

    // By day there is neither, and the two are a quarter of the sky's arithmetic.
    if (uStarVisibility > 0.0) {
      // Procedural star field — a sparse hashed point per grid cell on the sphere
      // direction, no texture needed. Only above the horizon, and only once
      // uStarVisibility (driven by how far the sun has set) fades them in. Ranked by the
      // same hash: a field of identically bright points reads as a pattern, not a sky.
      float starHash = hash(floor(dir * 400.0));
      float starRank = clamp((starHash - 0.9975) / 0.0025, 0.0, 1.0);
      float star = step(0.9975, starHash) * smoothstep(0.0, 0.12, dir.y) * mix(0.3, 1.0, pow(starRank, 3.0));
      color += vec3(star) * uStarVisibility;

      // Moon: a bright disc with a soft surrounding glow, aimed along uMoonDirection —
      // fades in/out with the same uStarVisibility factor as the stars.
      float moonDot = dot(dir, normalize(uMoonDirection));
      float moonDisc = smoothstep(0.9993, 0.9998, moonDot) * horizonSink;
      float moonGlow = smoothstep(0.985, 0.9993, moonDot) * 0.3 * horizonSink;
      vec3 moonColor = vec3(0.93, 0.95, 0.92);
      color = mix(color, moonColor, moonDisc * uStarVisibility);
      color += moonColor * moonGlow * uStarVisibility;
    }

    color = cloudsOver(dir, color, uHorizonColor);

    // The rainbow, in front of the clouds, where the rain it stands in is: red outside at
    // 42 degrees round the point opposite the sun, violet inside, and the sky a little
    // paler within it. Broader than a real one, which is thinner than a pixel of the PS2 look.
    if (uRainbow > 0.0 && dir.y > 0.0) {
      float across = (degrees(acos(clamp(-sunMu, -1.0, 1.0))) - 38.0) / 4.5;
      vec3 bands = max(vec3(0.0), 1.0 - abs(vec3(across) - vec3(0.8, 0.5, 0.22)) / vec3(0.24, 0.26, 0.24));
      color += (bands * 0.25 + 0.035 * step(across, 0.5) * smoothstep(-6.0, 0.4, across))
        * uRainbow * smoothstep(0.0, 0.06, dir.y);
    }

    gl_FragColor = vec4(color, 1.0);

    // The renderer tone-maps and sRGB-encodes every built-in material in the frame;
    // without these the dome is graded differently from the world in front of it and
    // the horizon reads as a seam rather than a continuation of the fog.
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    // The night sky is a gradient between two near-blacks across half the screen, which
    // 8-bit output turns into visible contour bands. Dithering after the encode breaks
    // them up for at most a couple of output levels of noise.
    #include <dithering_fragment>
  }
`;

interface SkyDomeState {
  horizonColor: THREE.Color;
  zenithColor: THREE.Color;
  starVisibility: number;
  moonDirection: THREE.Vector3;
  /** Unit direction toward the sun, wherever it is — below the horizon it still drives
   * the twilight glow along the edge of the sky it set behind. */
  sunDirection: THREE.Vector3;
  sunColor: THREE.Color;
  /** How strongly the sky scatters light around the sun — see SkyState.sunGlow. */
  sunGlow: number;
  /** The hour's light on the clouds: cloudLight. */
  clouds: CloudLight;
  /** How closed the sky is, 0..1 (Weather.cover). */
  cover: number;
  /** How strong a rainbow stands opposite the sun, 0..1. */
  rainbow: number;
}

interface SkyDome {
  object: THREE.Object3D;
  update(state: SkyDomeState): void;
  /** Where the clouds have drifted to, off the world's animation clock. */
  setAnimationTime(seconds: number): void;
  dispose(): void;
}

export function createSkyDome(): SkyDome {
  // Its corners at the radius.
  const side = (SKY_RADIUS * 2) / Math.sqrt(3);
  const geometry = new THREE.BoxGeometry(side, side, side);
  const material = new THREE.ShaderMaterial({
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: SKY_FRAGMENT_SHADER,
    uniforms: {
      uHorizonColor: { value: new THREE.Color(0x91aeb7) },
      uZenithColor: { value: new THREE.Color(0x2f7fb8) },
      uMoonDirection: { value: new THREE.Vector3(0, 1, 0) },
      uStarVisibility: { value: 0 },
      uSunDirection: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color(0xfff0cf) },
      uSunGlow: { value: 0 },
      uRainbow: { value: 0 },
      uCloudMap: { value: getCloudTexture() },
      uCloudDrift: { value: new THREE.Vector4() },
      uCloudLit: { value: new THREE.Color(0xffffff) },
      uCloudShade: { value: new THREE.Color(0x8a97a3) },
      uCloudLightDirection: { value: new THREE.Vector3(0, 1, 0) },
      uCloudEdge: { value: FAIR_COVER_EDGE },
    },
    side: THREE.BackSide,
    // Defines DITHERING for <dithering_fragment>; see the note on it in the shader.
    dithering: true,
    // Drawn last of the opaque surfaces, on the far plane, so it only shades the pixels
    // nothing else covered: drawn first, as it was, the clouds were worked out for every
    // pixel the city then painted over. Its shader writes no depth of its own (no
    // logdepthbuf chunks), which would have to run before the pixel could be rejected.
    depthTest: true,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'world:sky-dome';
  // After every other opaque surface; the transparent ones have a list of their own, after this.
  mesh.renderOrder = 1_000;
  // A per-instance bounding sphere check would nearly always cull this incorrectly (the
  // camera sits at its center), so skip it — the mesh is cheap enough to always submit.
  mesh.frustumCulled = false;
  // Centred on the camera at the moment it is drawn, not on anything the caller tracks.
  // It used to follow the player's body at ground level, which left only the 100 m
  // between SKY_RADIUS and the far plane as slack: a freecam flown further than that from
  // the parked car, or the editor's orbit camera two hundred metres off its target,
  // pushed the far side of the dome past the far plane and clipped the gradient, stars
  // and moon there to the flat background colour. Following the camera's height too keeps
  // the dome's horizon at eye level from a raised viewpoint. Runs after the renderer has
  // updated world matrices and before it reads this one, so the dome lands exactly where
  // this frame's camera is, whatever order the frame loop moved things in.
  mesh.onBeforeRender = (_renderer, _scene, camera) => {
    mesh.position.setFromMatrixPosition(camera.matrixWorld);
    mesh.updateMatrixWorld();
  };

  return {
    object: mesh,
    update({ horizonColor, zenithColor, starVisibility, moonDirection, sunDirection, sunColor, sunGlow, clouds, cover, rainbow }) {
      (material.uniforms.uHorizonColor.value as THREE.Color).copy(horizonColor);
      (material.uniforms.uZenithColor.value as THREE.Color).copy(zenithColor);
      material.uniforms.uStarVisibility.value = starVisibility;
      (material.uniforms.uMoonDirection.value as THREE.Vector3).copy(moonDirection);
      (material.uniforms.uSunDirection.value as THREE.Vector3).copy(sunDirection);
      (material.uniforms.uSunColor.value as THREE.Color).copy(sunColor);
      material.uniforms.uSunGlow.value = sunGlow;
      (material.uniforms.uCloudLit.value as THREE.Color).copy(clouds.lit);
      (material.uniforms.uCloudShade.value as THREE.Color).copy(clouds.shade);
      (material.uniforms.uCloudLightDirection.value as THREE.Vector3).copy(clouds.direction);
      material.uniforms.uCloudEdge.value = cloudEdge(cover);
      material.uniforms.uRainbow.value = rainbow;
    },
    setAnimationTime(seconds) {
      cloudDrift(seconds, material.uniforms.uCloudDrift.value as THREE.Vector4);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

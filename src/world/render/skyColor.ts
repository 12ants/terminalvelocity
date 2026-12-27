/**
 * The sky's colour in a direction, for the dome that draws it (sky.ts) and for what fades
 * into it with distance.
 *
 * The haze is one colour, the sky's at the horizon (skyFog.ts), which is what lies behind the
 * ground and the foot of a house. Behind a tall one's upper floors is the blue over the
 * horizon, a cloud or the sunset: it ended there as a slab of the horizon's colour standing in
 * the sky, seen through as it were, and came and went as the camera turned, since what the
 * haze has whole is not drawn at all.
 *
 * One set of uniforms for the page, as CLOUD_SHADOW_UNIFORMS is: the dome sets them.
 */
import * as THREE from 'three';

import { CLOUD_GLSL, FAIR_COVER_EDGE, getCloudTexture } from './clouds';

export const SKY_COLOR_UNIFORMS = {
  uHorizonColor: { value: new THREE.Color(0x91aeb7) },
  uZenithColor: { value: new THREE.Color(0x2f7fb8) },
  // Not the scene lighting's uSunDirection and uSunColor (shaderLighting.ts), which a material
  // that asks for both has beside them.
  uSkySunDirection: { value: new THREE.Vector3(0, 1, 0) },
  uSkySunColor: { value: new THREE.Color(0xfff0cf) },
  uSunGlow: { value: 0 },
  uCloudMap: { value: getCloudTexture() },
  uCloudDrift: { value: new THREE.Vector4() },
  uCloudLit: { value: new THREE.Color(0xffffff) },
  uCloudShade: { value: new THREE.Color(0x8a97a3) },
  uCloudLightDirection: { value: new THREE.Vector3(0, 1, 0) },
  uCloudEdge: { value: FAIR_COVER_EDGE },
};

/** `clearSky(dir)`: the gradient and the sun's glow in it. The disc, the moon, the stars and
 * the clouds (`cloudsOver`) are drawn over it. */
export const SKY_COLOR_GLSL = `
  uniform vec3 uHorizonColor;
  uniform vec3 uZenithColor;
  uniform vec3 uSkySunDirection;
  uniform vec3 uSkySunColor;
  uniform float uSunGlow;
${CLOUD_GLSL}

  vec3 clearSky(vec3 dir) {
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
    float sunMu = dot(dir, normalize(uSkySunDirection));
    float towardSun = max(sunMu, 0.0);
    float glowLift = smoothstep(0.0, 0.08, dir.y);
    // To the sixth and the 48th.
    float wash = towardSun * towardSun * towardSun;
    wash *= wash;
    float halo = wash * wash;
    halo *= halo;
    halo *= halo;
    color += uSkySunColor * uSunGlow * glowLift * (wash * 0.35 + halo * 0.8);
    color *= 1.0 - 0.18 * uSunGlow * max(-sunMu, 0.0) * (1.0 - height) * smoothstep(0.0, 0.15, dir.y);
    return color;
  }
`;

/**
 * `hazeBehind(fog, fogFactor, away)`: what a surface fades into, `away` being the way from the
 * camera to it: the fog's colour (graded, skyFog.ts) and, over eye level, the sky's own by when
 * the haze has it whole. Nothing changes under half a haze, so it meets what is mixed with
 * the plain fog colour nearer by. Three's grading chunks work in gl_FragColor alone, so what is
 * there is put back.
 */
export const HAZE_GLSL = `
${SKY_COLOR_GLSL}
  vec3 hazeBehind(vec3 fog, float fogFactor, vec3 away) {
    if (fogFactor <= 0.5 || away.y <= 0.0) return fog;
    vec3 dir = normalize(away);
    vec4 shown = gl_FragColor;
    gl_FragColor = vec4(cloudsOver(dir, clearSky(dir), uHorizonColor), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    vec3 sky = gl_FragColor.rgb;
    gl_FragColor = shown;
    return mix(fog, sky, smoothstep(0.5, 0.95, fogFactor));
  }
`;

import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { cloudLight } from '@/world/render/clouds';
import { createSkyDome, SKY_FRAGMENT_SHADER, SKY_RADIUS } from '@/world/render/sky';
import { skyState } from '@/world/render/timeOfDay';
import { WORLD_CAMERA_FAR } from '@/world/render/rendererSetup';

function domeState(hours: number) {
  const sky = skyState(hours);
  return {
    horizonColor: sky.backgroundColor,
    zenithColor: sky.zenithColor,
    starVisibility: sky.starVisibility,
    moonDirection: sky.moonDirection,
    sunDirection: sky.sunDirection,
    sunColor: sky.sunColor,
    sunGlow: sky.sunGlow,
    clouds: cloudLight(sky),
    cover: 0.35,
    rainbow: 0,
  };
}

function materialOf(dome: ReturnType<typeof createSkyDome>): THREE.ShaderMaterial {
  return (dome.object as THREE.Mesh).material as THREE.ShaderMaterial;
}

describe('sky dome', () => {
  it('hands the shader the sun it draws its disc and glow around', () => {
    const dome = createSkyDome();
    const state = domeState(18.2);
    dome.update(state);
    const uniforms = materialOf(dome).uniforms;
    expect((uniforms.uSkySunDirection.value as THREE.Vector3).toArray()).toEqual(state.sunDirection.toArray());
    expect((uniforms.uSkySunColor.value as THREE.Color).getHex()).toBe(state.sunColor.getHex());
    expect(uniforms.uSunGlow.value).toBe(state.sunGlow);
    // Copied, not aliased: the next skyState() call must not be able to reach into it.
    expect(uniforms.uSkySunDirection.value).not.toBe(state.sunDirection);
    dome.dispose();
  });

  it('declares every uniform the material binds', () => {
    const dome = createSkyDome();
    for (const name of Object.keys(materialOf(dome).uniforms)) {
      expect(SKY_FRAGMENT_SHADER).toMatch(new RegExp(`uniform\\s+\\w+\\s+${name}\\s*;`));
    }
    dome.dispose();
  });

  it('dithers after the colour-space encode, where the banding is', () => {
    const dome = createSkyDome();
    expect(materialOf(dome).dithering).toBe(true);
    expect(SKY_FRAGMENT_SHADER).toContain('#include <common>');
    expect(SKY_FRAGMENT_SHADER).toContain('#include <dithering_pars_fragment>');
    const encode = SKY_FRAGMENT_SHADER.indexOf('#include <colorspace_fragment>');
    const dither = SKY_FRAGMENT_SHADER.indexOf('#include <dithering_fragment>');
    expect(encode).toBeGreaterThan(0);
    expect(dither).toBeGreaterThan(encode);
    dome.dispose();
  });

  it('ramps the sun glow in from zero at the horizon line, where the fog meets the dome', () => {
    // Glow left at dir.y = 0 draws the horizon as a seam against the fogged ground.
    expect(SKY_FRAGMENT_SHADER).toContain('float glowLift = smoothstep(0.0, 0.08, dir.y);');
    const belowHorizonRamps = SKY_FRAGMENT_SHADER.match(/smoothstep\(-[\d.]+, [\d.]+, dir\.y\)/g) ?? [];
    // The one ramp allowed to reach below the horizon is the discs' sink, which has to
    // end there: it lets the sun and moon set into the line rather than vanish above it.
    expect(belowHorizonRamps).toEqual(['smoothstep(-0.004, 0.0, dir.y)']);
  });

  it('sinks the sun and moon discs into the eye-level horizon', () => {
    // The dome follows the camera's height, so from a raised camera the band just under
    // eye level is fog-coloured dome; a disc left there stood in the fog after sunset.
    expect(SKY_FRAGMENT_SHADER).toMatch(/sunDisc = smoothstep\([^;]*\) \* horizonSink;/);
    expect(SKY_FRAGMENT_SHADER).toMatch(/moonDisc = smoothstep\([^;]*\) \* horizonSink;/);
    expect(SKY_FRAGMENT_SHADER).toMatch(/moonGlow = smoothstep\([^;]*\) \* 0\.3 \* horizonSink;/);
  });
});

describe('sky dome order', () => {
  it('is drawn after the opaque world and only where nothing covers it', () => {
    const dome = createSkyDome();
    const material = materialOf(dome);
    expect(material.transparent).toBe(false);
    expect(material.depthTest).toBe(true);
    expect(material.depthWrite).toBe(false);
    expect((dome.object as THREE.Mesh).renderOrder).toBeGreaterThan(100);
    // On the far plane, and with no depth of its own written: that would keep a covered
    // pixel from being rejected before it is shaded.
    expect(material.vertexShader).toContain('gl_Position.z = gl_Position.w;');
    expect(SKY_FRAGMENT_SHADER).not.toContain('logdepthbuf');
    dome.dispose();
  });
});

describe('sky dome placement', () => {
  /** What the renderer does for the dome each frame: world matrices first, then the
   * object's own pre-render hook, then it reads the dome's matrixWorld. */
  function drawFrom(dome: ReturnType<typeof createSkyDome>, camera: THREE.Camera) {
    const scene = new THREE.Scene();
    scene.add(dome.object, camera);
    scene.updateMatrixWorld();
    const mesh = dome.object as THREE.Mesh;
    mesh.onBeforeRender(null as never, scene, camera, mesh.geometry, mesh.material as THREE.Material, null as never);
    return new THREE.Vector3().setFromMatrixPosition(mesh.matrixWorld);
  }

  it('centres on the camera that draws it, height included', () => {
    const dome = createSkyDome();
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, WORLD_CAMERA_FAR);
    camera.position.set(300, 50, -200);
    expect(drawFrom(dome, camera).toArray()).toEqual([300, 50, -200]);
    dome.dispose();
  });

  it('keeps every point of the dome inside the far plane however far the camera roams', () => {
    // Anchored on the player's body it was clipped by the far plane the moment a freecam
    // flew a hundred metres away from the parked car.
    const dome = createSkyDome();
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, WORLD_CAMERA_FAR);
    camera.position.set(-1_850, 140, 920);
    const centre = drawFrom(dome, camera);
    expect(centre.distanceTo(camera.position)).toBe(0);
    // Against the constant both real cameras are built from, with room for the dome's
    // tessellation to sit inside the plane rather than on it.
    expect(SKY_RADIUS).toBeLessThan(WORLD_CAMERA_FAR * 0.98);
    const position = (dome.object as THREE.Mesh).geometry.getAttribute('position');
    const vertex = new THREE.Vector3();
    for (let index = 0; index < position.count; index += 1) {
      vertex.fromBufferAttribute(position, index).applyMatrix4(dome.object.matrixWorld);
      expect(vertex.distanceTo(camera.position)).toBeLessThan(camera.far);
    }
    dome.dispose();
  });
});

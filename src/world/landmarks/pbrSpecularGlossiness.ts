import * as THREE from 'three';
import type { GLTFLoaderPlugin, GLTFParser } from 'three/examples/jsm/loaders/GLTFLoader.js';

export const KHR_MATERIALS_PBR_SPECULAR_GLOSSINESS = 'KHR_materials_pbrSpecularGlossiness';

interface GLTFTextureInfo {
  index: number;
  texCoord?: number;
  extensions?: Record<string, unknown>;
}

interface SpecularGlossinessExtensionDef {
  diffuseFactor?: number[];
  diffuseTexture?: GLTFTextureInfo;
  specularFactor?: number[];
  glossinessFactor?: number;
  specularGlossinessTexture?: GLTFTextureInfo;
}

function getExtensionDef(
  parser: GLTFParser,
  materialIndex: number,
): SpecularGlossinessExtensionDef | null {
  const materialDef = parser.json?.materials?.[materialIndex] as
    | { extensions?: Record<string, unknown> }
    | undefined;
  const ext = materialDef?.extensions?.[KHR_MATERIALS_PBR_SPECULAR_GLOSSINESS];
  return ext && typeof ext === 'object' ? (ext as SpecularGlossinessExtensionDef) : null;
}

/**
 * GLTFLoader plugin for the archived `KHR_materials_pbrSpecularGlossiness` extension,
 * still used by some Mapbox 3D Buildings GLB tiles. Maps specular-glossiness onto
 * `MeshPhysicalMaterial` (dielectric base with `specularColor` and `roughness = 1 - glossiness`)
 * because Three.js removed built-in support in r149.
 */
export function createPbrSpecularGlossinessPlugin(parser: GLTFParser): GLTFLoaderPlugin {
  return {
    name: KHR_MATERIALS_PBR_SPECULAR_GLOSSINESS,

    getMaterialType(materialIndex: number) {
      return getExtensionDef(parser, materialIndex) ? THREE.MeshPhysicalMaterial : null;
    },

    extendMaterialParams(materialIndex: number, materialParams: Record<string, unknown>) {
      const ext = getExtensionDef(parser, materialIndex);
      if (!ext) return null;

      const pending: Promise<unknown>[] = [];

      // Specular-glossiness replaces pbrMetallicRoughness; clear any fallback PBR maps/metalness
      // that GLTFLoader populated before invoking material plugins.
      materialParams.metalness = 0.0;
      delete materialParams.metalnessMap;
      delete materialParams.roughnessMap;
      delete materialParams.map;

      const diffuseFactor = Array.isArray(ext.diffuseFactor) ? ext.diffuseFactor : [1, 1, 1, 1];
      materialParams.color = new THREE.Color().setRGB(
        diffuseFactor[0] ?? 1,
        diffuseFactor[1] ?? 1,
        diffuseFactor[2] ?? 1,
        THREE.LinearSRGBColorSpace,
      );
      materialParams.opacity = diffuseFactor[3] ?? 1;

      if (ext.diffuseTexture !== undefined) {
        pending.push(
          parser.assignTexture(materialParams, 'map', ext.diffuseTexture, THREE.SRGBColorSpace),
        );
      }

      const glossiness = ext.glossinessFactor !== undefined ? ext.glossinessFactor : 1.0;
      materialParams.roughness = Math.max(0, Math.min(1, 1.0 - glossiness));

      const specularFactor = Array.isArray(ext.specularFactor) ? ext.specularFactor : [1, 1, 1];
      materialParams.specularIntensity = 1.0;
      materialParams.specularColor = new THREE.Color().setRGB(
        specularFactor[0] ?? 1,
        specularFactor[1] ?? 1,
        specularFactor[2] ?? 1,
        THREE.LinearSRGBColorSpace,
      );

      if (ext.specularGlossinessTexture !== undefined) {
        pending.push(
          parser.assignTexture(
            materialParams,
            'specularColorMap',
            ext.specularGlossinessTexture,
            THREE.SRGBColorSpace,
          ),
        );
      }

      return Promise.all(pending);
    },
  };
}

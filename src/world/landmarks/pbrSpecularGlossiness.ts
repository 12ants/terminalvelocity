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

interface GLTFMaterialDef {
  name?: string;
  doubleSided?: boolean;
  alphaMode?: string;
  alphaCutoff?: number;
  normalTexture?: GLTFTextureInfo & { scale?: number };
  occlusionTexture?: GLTFTextureInfo & { strength?: number };
  emissiveFactor?: number[];
  emissiveTexture?: GLTFTextureInfo;
  extras?: unknown;
  extensions?: Record<string, unknown>;
}

const DIELECTRIC_SPECULAR = 0.04;
// Terminal Velocity has no scene.environment envMap; capping metalness keeps
// hemisphere/ambient light contributing instead of turning metals black.
const MAX_NO_ENVMAP_METALNESS = 0.7;

function perceivedBrightness(rgb: readonly [number, number, number]): number {
  return Math.sqrt(0.299 * rgb[0] * rgb[0] + 0.587 * rgb[1] * rgb[1] + 0.114 * rgb[2] * rgb[2]);
}

function solveMetallic(
  diffuse: readonly [number, number, number],
  specular: readonly [number, number, number],
  oneMinusSpecularStrength: number,
): number {
  const specularBrightness = perceivedBrightness(specular);
  if (specularBrightness < DIELECTRIC_SPECULAR) return 0;

  const diffuseBrightness = perceivedBrightness(diffuse);
  const a = DIELECTRIC_SPECULAR;
  const b =
    (diffuseBrightness * oneMinusSpecularStrength) / (1 - DIELECTRIC_SPECULAR) +
    specularBrightness -
    2 * DIELECTRIC_SPECULAR;
  const c = DIELECTRIC_SPECULAR - specularBrightness;
  const discriminant = Math.max(b * b - 4 * a * c, 0);
  return Math.max(0, Math.min(1, (-b + Math.sqrt(discriminant)) / (2 * a)));
}

function getMaterialDef(parser: GLTFParser, materialIndex: number): GLTFMaterialDef | undefined {
  return parser.json?.materials?.[materialIndex] as GLTFMaterialDef | undefined;
}

function getExtensionDef(
  parser: GLTFParser,
  materialIndex: number,
): SpecularGlossinessExtensionDef | null {
  const ext = getMaterialDef(parser, materialIndex)?.extensions?.[
    KHR_MATERIALS_PBR_SPECULAR_GLOSSINESS
  ];
  return ext && typeof ext === 'object' ? (ext as SpecularGlossinessExtensionDef) : null;
}

/**
 * GLTFLoader plugin for the archived `KHR_materials_pbrSpecularGlossiness` extension,
 * still used by some Mapbox 3D Buildings GLB tiles. Uses `loadMaterial` so any
 * fallback `pbrMetallicRoughness` textures never race with specular-glossiness maps,
 * and converts dark-diffuse/bright-specular metals into capped-metalness PBR so they
 * do not render black without an environment map.
 */
export function createPbrSpecularGlossinessPlugin(parser: GLTFParser): GLTFLoaderPlugin {
  return {
    name: KHR_MATERIALS_PBR_SPECULAR_GLOSSINESS,

    loadMaterial(materialIndex: number) {
      const materialDef = getMaterialDef(parser, materialIndex);
      const ext = getExtensionDef(parser, materialIndex);
      if (!materialDef || !ext) return null;

      const materialParams: Record<string, unknown> = {};
      const pending: Promise<unknown>[] = [];

      const diffuseFactor = Array.isArray(ext.diffuseFactor) ? ext.diffuseFactor : [1, 1, 1, 1];
      const d: [number, number, number] = [
        diffuseFactor[0] ?? 1,
        diffuseFactor[1] ?? 1,
        diffuseFactor[2] ?? 1,
      ];
      materialParams.opacity = diffuseFactor[3] ?? 1;

      const specularFactor = Array.isArray(ext.specularFactor) ? ext.specularFactor : [1, 1, 1];
      const s: [number, number, number] = [
        specularFactor[0] ?? 1,
        specularFactor[1] ?? 1,
        specularFactor[2] ?? 1,
      ];

      const glossiness = ext.glossinessFactor !== undefined ? ext.glossinessFactor : 1.0;
      materialParams.roughness = Math.max(0, Math.min(1, 1.0 - glossiness));

      const maxDiffuse = Math.max(d[0], d[1], d[2]);
      const maxSpecular = Math.max(s[0], s[1], s[2]);
      const isDarkDiffuseMetal =
        ext.diffuseTexture === undefined &&
        maxDiffuse < DIELECTRIC_SPECULAR &&
        maxSpecular >= DIELECTRIC_SPECULAR;

      if (isDarkDiffuseMetal) {
        const oneMinusSpecular = 1 - Math.min(1, maxSpecular);
        const solved = solveMetallic(d, s, oneMinusSpecular);
        const metalness = Math.min(MAX_NO_ENVMAP_METALNESS, solved);
        const factor = metalness > 1e-4 ? 1 / Math.max(solved, 1e-4) : 1;
        materialParams.metalness = metalness;
        materialParams.color = new THREE.Color().setRGB(
          Math.min(1, Math.max(0, (s[0] - DIELECTRIC_SPECULAR * (1 - solved)) * factor)),
          Math.min(1, Math.max(0, (s[1] - DIELECTRIC_SPECULAR * (1 - solved)) * factor)),
          Math.min(1, Math.max(0, (s[2] - DIELECTRIC_SPECULAR * (1 - solved)) * factor)),
          THREE.LinearSRGBColorSpace,
        );
        if (ext.specularGlossinessTexture !== undefined) {
          pending.push(
            parser.assignTexture(
              materialParams,
              'map',
              ext.specularGlossinessTexture,
              THREE.SRGBColorSpace,
            ),
          );
        }
      } else {
        materialParams.metalness = 0.0;
        materialParams.color = new THREE.Color().setRGB(
          d[0],
          d[1],
          d[2],
          THREE.LinearSRGBColorSpace,
        );
        if (ext.diffuseTexture !== undefined) {
          pending.push(
            parser.assignTexture(materialParams, 'map', ext.diffuseTexture, THREE.SRGBColorSpace),
          );
        }
        materialParams.specularIntensity = 1.0;
        materialParams.specularColor = new THREE.Color().setRGB(
          s[0],
          s[1],
          s[2],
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
      }

      if (materialDef.doubleSided === true) {
        materialParams.side = THREE.DoubleSide;
      }

      const alphaMode = materialDef.alphaMode || 'OPAQUE';
      if (alphaMode === 'BLEND') {
        materialParams.transparent = true;
        materialParams.depthWrite = false;
      } else {
        materialParams.transparent = false;
        if (alphaMode === 'MASK') {
          materialParams.alphaTest =
            materialDef.alphaCutoff !== undefined ? materialDef.alphaCutoff : 0.5;
        }
      }

      if (materialDef.normalTexture !== undefined) {
        pending.push(parser.assignTexture(materialParams, 'normalMap', materialDef.normalTexture));
        const scale = materialDef.normalTexture.scale ?? 1;
        materialParams.normalScale = new THREE.Vector2(scale, scale);
      }

      if (materialDef.occlusionTexture !== undefined) {
        pending.push(parser.assignTexture(materialParams, 'aoMap', materialDef.occlusionTexture));
        if (materialDef.occlusionTexture.strength !== undefined) {
          materialParams.aoMapIntensity = materialDef.occlusionTexture.strength;
        }
      }

      if (materialDef.emissiveFactor !== undefined) {
        materialParams.emissive = new THREE.Color().setRGB(
          materialDef.emissiveFactor[0] ?? 0,
          materialDef.emissiveFactor[1] ?? 0,
          materialDef.emissiveFactor[2] ?? 0,
          THREE.LinearSRGBColorSpace,
        );
      }

      if (materialDef.emissiveTexture !== undefined) {
        pending.push(
          parser.assignTexture(
            materialParams,
            'emissiveMap',
            materialDef.emissiveTexture,
            THREE.SRGBColorSpace,
          ),
        );
      }

      return Promise.all(pending).then(() => {
        const material = new THREE.MeshPhysicalMaterial(
          materialParams as THREE.MeshPhysicalMaterialParameters,
        );
        if (materialDef.name) material.name = materialDef.name;
        if (materialDef.extras && typeof materialDef.extras === 'object') {
          material.userData = { ...(materialDef.extras as Record<string, unknown>) };
        }
        parser.associations.set(material, { materials: materialIndex });
        return material;
      });
    },
  };
}

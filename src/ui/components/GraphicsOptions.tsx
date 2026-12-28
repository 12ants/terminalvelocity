import {
  DEFAULT_RENDER_OPTIONS,
  RESOLUTION_BOUNDS,
  resolveEffectiveRenderQuality,
  SIGHT_BOUNDS,
  SLIDER_BOUNDS,
} from '@/world/render/renderOptions';
import type {
  Antialiasing,
  ArtworkComplexity,
  DistantBuildings,
  GroundDetail,
  LampLightBake,
  LightingModel,
  RenderOptions,
  ShadowMode,
  ShadowResolution,
  ViewDistance,
} from '@/world/render/renderOptions';
import { ChoiceRow, type Choice } from './ChoiceRow';
import { SliderRow } from './SliderRow';

const LIGHTING: Choice<LightingModel>[] = [{ value: 'simple', label: 'Simple' }, { value: 'full', label: 'Full' }];
const LAMP_LIGHT: Choice<LampLightBake>[] = [
  { value: 'off', label: 'Off' }, { value: 'low', label: 'Low' }, { value: 'high', label: 'High' },
];
const SHADOWS: Choice<ShadowMode>[] = [
  { value: 'off', label: 'Off' }, { value: 'baked', label: 'Baked' }, { value: 'live', label: 'Live' },
];
const SHADOW_RESOLUTION: Choice<ShadowResolution>[] = [
  { value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' },
];
const DISTANCES: Choice<ViewDistance>[] = [
  { value: 'near', label: 'Near' }, { value: 'medium', label: 'Medium' }, { value: 'far', label: 'Far' },
];
const GROUND: Choice<GroundDetail>[] = [
  { value: 'low', label: 'Low' },
  { value: 'coarse', label: 'Coarse' },
  { value: 'fine', label: 'Fine' },
  { value: 'ultra', label: 'Ultra' },
];
const DISTANT: Choice<DistantBuildings>[] = [{ value: 'simple', label: 'Simple' }, { value: 'matched', label: 'Matched' }];
/** None is the street furniture switched off altogether, mapped benches included. */
const PROPS: Choice<'none' | RenderOptions['propDensity']>[] = [
  { value: 'none', label: 'None' }, { value: 'sparse', label: 'Sparse' },
  { value: 'normal', label: 'Normal' }, { value: 'dense', label: 'Dense' },
];
const ARTWORKS: Choice<ArtworkComplexity>[] = [
  { value: 'off', label: 'Off' }, { value: 'simple', label: 'Simple' },
  { value: 'detailed', label: 'Detailed' }, { value: 'intricate', label: 'Intricate' },
];
const ANTIALIAS: Choice<Antialiasing>[] = [
  { value: 'off', label: 'Off' }, { value: 'fxaa', label: 'FXAA' },
  { value: 'msaa2', label: 'MSAA 2x' }, { value: 'msaa4', label: 'MSAA 4x' },
];
const CEL_SHADED: Choice<'off' | 'on'>[] = [
  { value: 'off', label: 'Off' }, { value: 'on', label: 'On' },
];

/**
 * How well the world is drawn: what each quality tier sets (renderOptions.ts' QUALITY_PRESETS),
 * one row each. Changing one makes the settings Custom until a tier is pressed again.
 */
export function GraphicsOptions({ renderOptions, onUpdate }: {
  renderOptions: RenderOptions;
  onUpdate: (next: RenderOptions) => void;
}) {
  const set = (patch: Partial<RenderOptions>) => onUpdate({ ...renderOptions, ...patch });
  // What is drawn to, with a sight of the player's own or with the tier's and the PS2 look's.
  const sight = (sightMeters: number | null) => resolveEffectiveRenderQuality({ ...renderOptions, sightMeters }, 1).skylineDistance;
  return (
    <div className="world-options">
      <ChoiceRow info="lighting" label="Lighting" hint="ground and pavements: plain, or with sheen and patterns" choices={LIGHTING} value={renderOptions.lighting} onPick={(lighting) => set({ lighting })} />
      <ChoiceRow info="lampLight" label="Lamp light" hint="street lamps' pools, baked into a light map" choices={LAMP_LIGHT} value={renderOptions.lampLight} onPick={(lampLight) => set({ lampLight })} />
      <ChoiceRow info="shadows" label="Shadows" hint="baked: redrawn when something moves; live: every frame" choices={SHADOWS} value={renderOptions.shadows} onPick={(shadows) => set({ shadows })} />
      {renderOptions.shadows !== 'off' ? (
        <ChoiceRow
          info="shadowResolution"
          label="Shadow detail"
          hint={renderOptions.retro ? 'the PS2 look always draws the smallest' : 'the shadow map’s size and reach'}
          choices={SHADOW_RESOLUTION}
          value={renderOptions.shadowResolution}
          onPick={(shadowResolution) => set({ shadowResolution })}
        />
      ) : null}
      <SliderRow info="drawDistance" label="Draw distance" bounds={SIGHT_BOUNDS} normal={sight(null)} value={sight(renderOptions.sightMeters)}
        format={(value) => `${value} m`}
        onChange={(value) => set({ sightMeters: value === sight(null) ? null : value })} />
      <SliderRow info="haze" label="Haze" bounds={SLIDER_BOUNDS.haze} value={renderOptions.haze} onChange={(haze) => set({ haze })} />
      <SliderRow info="detailDistance" label="Detail distance" bounds={SLIDER_BOUNDS.detailScale} value={renderOptions.detailScale}
        onChange={(detailScale) => set({ detailScale })} />
      <ChoiceRow info="facadeDistance" label="Full facades" hint="how much of that the buildings are drawn in full" choices={DISTANCES} value={renderOptions.facadeDistance} onPick={(facadeDistance) => set({ facadeDistance })} />
      <ChoiceRow info="distantBuildings" label="Distant buildings" hint="each one's own windows and shop, or a plain grid" choices={DISTANT} value={renderOptions.distantBuildings} onPick={(distantBuildings) => set({ distantBuildings })} />
      <ChoiceRow info="groundDetail" label="Ground detail" hint="hills grid: 64m, 16/32m, 8/16m or 4/8m; reloads the place" choices={GROUND} value={renderOptions.groundDetail} onPick={(groundDetail) => set({ groundDetail })} />
      <ChoiceRow
        info="props"
        label="Props"
        hint="benches and bins along the streets"
        choices={PROPS}
        value={renderOptions.streetFurniture ? renderOptions.propDensity : 'none'}
        onPick={(props) => set(props === 'none' ? { streetFurniture: false } : { streetFurniture: true, propDensity: props })}
      />
      {renderOptions.streetFurniture ? (
        <ChoiceRow info="artworks" label="Artworks" hint="how elaborate the sculptures at the map’s art points are" choices={ARTWORKS} value={renderOptions.artworks} onPick={(artworks) => set({ artworks })} />
      ) : null}
      <SliderRow info="resolution" label="Resolution" bounds={RESOLUTION_BOUNDS}
        value={renderOptions.resolution === 'dynamic' ? 1 : renderOptions.resolution}
        format={(value) => (renderOptions.resolution === 'dynamic' && renderOptions.autoQuality === 'on' ? 'Auto' : `${Math.round(value * 100)}%`)}
        onChange={(value) => set({ resolution: value === 1 ? DEFAULT_RENDER_OPTIONS.resolution : value })} />
      <ChoiceRow info="antialias" label="Antialiasing" hint="FXAA: a cheap blur on edges; MSAA: sampled edges, sharper and costlier" choices={ANTIALIAS} value={renderOptions.antialias} onPick={(antialias) => set({ antialias })} />
      <ChoiceRow info="celShaded" label="Cell shading" hint="toon-style lighting with hard edges" choices={CEL_SHADED} value={renderOptions.celShaded ? 'on' : 'off'} onPick={(celShaded) => set({ celShaded: celShaded === 'on' })} />
    </div>
  );
}

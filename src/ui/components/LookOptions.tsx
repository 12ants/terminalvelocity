import { POST_EFFECT_BOUNDS, type ColorGradeName, type PostEffects } from '@/world/render/colorGrade';
import type { RenderOptions } from '@/world/render/renderOptions';
import { ChoiceRow, type Choice } from './ChoiceRow';
import { SliderRow } from './SliderRow';

const GRADES: Choice<ColorGradeName>[] = [
  { value: 'neutral', label: 'Neutral' }, { value: 'illustrated', label: 'Illustrated' },
  { value: 'filmic', label: 'Filmic' }, { value: 'tealOrange', label: 'Teal' },
  { value: 'nordic', label: 'Nordic' }, { value: 'noir', label: 'Noir' },
  { value: 'bleach', label: 'Bleach' },
];

type Effect = 'bloom' | 'filmGrain' | 'chromaticAberration' | 'outlines';

/**
 * The post pass's options (colorGrade.ts, postEffects.ts): what the frame looks like, not
 * how well it is drawn, so no quality tier sets them, and changing one rebuilds nothing.
 */
export function LookOptions({ renderOptions, onUpdate }: {
  renderOptions: RenderOptions;
  onUpdate: (next: RenderOptions) => void;
}) {
  const post = renderOptions.postEffects;
  const setPost = (patch: Partial<PostEffects>) => onUpdate({ ...renderOptions, postEffects: { ...post, ...patch } });
  const dial = (key: 'brightness' | 'contrast' | 'saturation', label: string) => (
    <SliderRow info={key} label={label} bounds={POST_EFFECT_BOUNDS[key]} value={post[key]} onChange={(value) => setPost({ [key]: value })} />
  );
  // None of it is the effect switched off, which saves its passes.
  const effect = (key: Effect, label: string) => (
    <SliderRow info={key} label={label} bounds={POST_EFFECT_BOUNDS[`${key}Strength`]} value={post[key] ? post[`${key}Strength`] : 0}
      format={(value) => (value > 0 ? `${Math.round(value * 100)}%` : 'Off')}
      onChange={(value) => setPost(value > 0 ? { [key]: true, [`${key}Strength`]: value } : { [key]: false, [`${key}Strength`]: 1 })} />
  );
  return (
    <div className="world-options">
      <ChoiceRow info="grade" label="Color grade" hint="the whole frame's colour; teal is teal shadows, orange lights" choices={GRADES} value={post.grade} onPick={(grade) => setPost({ grade })} />
      {dial('brightness', 'Brightness')}
      {dial('contrast', 'Contrast')}
      {dial('saturation', 'Color')}
      {effect('outlines', 'Outlines')}
      {effect('bloom', 'Bloom')}
      {effect('filmGrain', 'Film grain')}
      {effect('chromaticAberration', 'Chromatic aberration')}
    </div>
  );
}

import type { ColorGradeName, PostEffects } from '@/world/render/colorGrade';
import type { RenderOptions } from '@/world/render/renderOptions';
import { ChoiceRow, type Choice } from './ChoiceRow';

const GRADES: Choice<ColorGradeName>[] = [
  { value: 'neutral', label: 'Neutral' }, { value: 'filmic', label: 'Filmic' },
  { value: 'tealOrange', label: 'Teal' }, { value: 'nordic', label: 'Nordic' },
  { value: 'noir', label: 'Noir' }, { value: 'bleach', label: 'Bleach' },
];
const ON_OFF: Choice<'off' | 'on'>[] = [{ value: 'off', label: 'Off' }, { value: 'on', label: 'On' }];

type Effect = Exclude<keyof PostEffects, 'grade'>;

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
  const effect = (key: Effect, label: string, hint: string) => (
    <ChoiceRow info={key} label={label} hint={hint} choices={ON_OFF} value={post[key] ? 'on' : 'off'} onPick={(value) => setPost({ [key]: value === 'on' })} />
  );
  return (
    <div className="world-options">
      <ChoiceRow info="grade" label="Color grade" hint="the whole frame's colour; teal is teal shadows, orange lights" choices={GRADES} value={post.grade} onPick={(grade) => setPost({ grade })} />
      {effect('bloom', 'Bloom', 'glow round lamps, neon and headlights')}
      {effect('filmGrain', 'Film grain', 'fine moving grain over the frame')}
      {effect('chromaticAberration', 'Chromatic aberration', 'colour fringes toward the edges')}
    </div>
  );
}

import { Icon, type IconName } from '@/ui/components/Icon';
import { useSettingInfo } from '@/ui/hooks/useSettingInfo';
import type { SettingId } from '@/ui/settingInfo';

export interface Choice<T> { value: T; label: string; icon?: IconName }

/** A setting as a few labelled steps, one pressed: the settings panel's row for anything that
 * rebuilds the world, where a slider dragged across its range would start a rebuild at
 * every pixel. */
export function ChoiceRow<T extends string | number>({ info, label, hint, choices, value, onPick, columns = choices.length }: {
  info: SettingId; label: string; hint: string; choices: Choice<T>[]; value: T; onPick: (value: T) => void;
  /** Fewer than the choices lays them in rows: over five, a phone has no room for the words. */
  columns?: number;
}) {
  const { button, note } = useSettingInfo(info, label);
  return (
    <div className="world-choice">
      <div className="world-choice-heading">
        <span className="world-choice-label">{label}<small>{hint}</small></span>
        {button}
      </div>
      <div className="choice-switch" role="group" aria-label={label} style={{ gridTemplateColumns: `repeat(${columns}, 1fr)` }}>
        {choices.map((choice) => (
          <button key={String(choice.value)} type="button" aria-pressed={choice.value === value} onClick={() => onPick(choice.value)}>
            {choice.icon ? <Icon name={choice.icon} size={17} /> : null}
            {choice.label}
          </button>
        ))}
      </div>
      {note}
    </div>
  );
}

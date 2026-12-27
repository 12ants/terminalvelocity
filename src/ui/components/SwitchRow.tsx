import { SettingRow } from '@/ui/components/SettingRow';
import type { SettingId } from '@/ui/settingInfo';

/** A setting that is on or off. */
export function SwitchRow({ info, label, name = label, hint, checked, onToggle }: {
  info: SettingId;
  label: string;
  /** The accessible name, where it says more than the visible words. */
  name?: string;
  hint?: string;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <SettingRow info={info} label={label}>
      <div className={hint ? 'render-option auto-quality' : 'render-option'}>
        <span>{label}{hint ? <small>{hint}</small> : null}</span>
        <button type="button" role="switch" aria-label={name} aria-checked={checked} onClick={onToggle}>
          {checked ? 'On' : 'Off'}
        </button>
      </div>
    </SettingRow>
  );
}

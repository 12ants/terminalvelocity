import { useId, useState, type ReactNode } from 'react';
import { Icon } from '@/ui/components/Icon';
import { ImpactBars } from '@/ui/components/ImpactBars';
import { IMPACT_LABELS, SETTING_INFO, type SettingId } from '@/ui/settingInfo';

/**
 * A setting's info symbol and what it opens: the symbol to put beside the setting's name and
 * the explanation to put under its row. In the row rather than a floating bubble, which on a
 * phone would cover the buttons it explains and have nowhere to go at the panel's edge.
 */
export function useSettingInfo(id: SettingId, label: string): { button: ReactNode; note: ReactNode } {
  const [open, setOpen] = useState(false);
  const noteId = useId();
  const info = SETTING_INFO[id];
  return {
    button: (
      <button
        type="button"
        className="setting-info"
        aria-label={`About ${label}. Effect on speed: ${IMPACT_LABELS[info.impact].toLowerCase()}`}
        aria-expanded={open}
        aria-controls={open ? noteId : undefined}
        onClick={() => setOpen(!open)}
      >
        <ImpactBars impact={info.impact} />
        <Icon name="info" size={15} />
      </button>
    ),
    note: open ? (
      <div className="setting-note" id={noteId}>
        <p>{info.what}</p>
        <p><strong>Effect on speed: {IMPACT_LABELS[info.impact].toLowerCase()}.</strong> {info.cost}</p>
      </div>
    ) : null,
  };
}

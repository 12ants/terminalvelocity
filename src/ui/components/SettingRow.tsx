import type { ReactNode } from 'react';
import { useSettingInfo } from '@/ui/hooks/useSettingInfo';
import type { SettingId } from '@/ui/settingInfo';

/** A setting's row, whatever draws it, with its info symbol at the end of it. */
export function SettingRow({ info, label, children }: { info: SettingId; label: string; children: ReactNode }) {
  const { button, note } = useSettingInfo(info, label);
  return (
    <div className="setting-row">
      <div className="setting-row-main">{children}{button}</div>
      {note}
    </div>
  );
}

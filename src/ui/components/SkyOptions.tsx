import { formatClock } from '@/game/formatClock';
import type { UserSettings } from '@/game/userSettings';
import { ChoiceRow, type Choice } from '@/ui/components/ChoiceRow';
import { Icon, type IconName } from '@/ui/components/Icon';
import { MenuPanel } from '@/ui/components/MenuPanels';
import { SettingRow } from '@/ui/components/SettingRow';
import { SwitchRow } from '@/ui/components/SwitchRow';
import type { WeatherChoice } from '@/world/render/weather';

const WEATHER_CHOICES: Choice<WeatherChoice>[] = [
  { value: 'changing', label: 'Changing', icon: 'cycle' }, { value: 'clear', label: 'Clear', icon: 'sun' },
  { value: 'fair', label: 'Fair', icon: 'cloud-sun' }, { value: 'cloudy', label: 'Cloudy', icon: 'cloud' },
  { value: 'mist', label: 'Mist', icon: 'mist' }, { value: 'overcast', label: 'Overcast', icon: 'overcast' },
  { value: 'rain', label: 'Rain', icon: 'rain' }, { value: 'clearing', label: 'After rain', icon: 'rainbow' },
];

/** The hours worth going straight to: a thumb on the slider lands near one, not on it. */
const HOURS: ReadonlyArray<{ hour: number; label: string; icon: IconName }> = [
  { hour: 6, label: 'Morning', icon: 'horizon' },
  { hour: 12, label: 'Midday', icon: 'sun' },
  { hour: 19, label: 'Evening', icon: 'horizon' },
  { hour: 0, label: 'Night', icon: 'moon' },
];

interface SkyOptionsProps {
  settings: Pick<UserSettings, 'timeOfDay' | 'autoTimeOfDay' | 'weather'>;
  onSettings: (patch: Partial<UserSettings>) => void;
}

/** The clock and the weather: one set of rows, for the settings and for their own menu. */
export function SkyOptions({ settings, onSettings }: SkyOptionsProps) {
  // Setting the hour stops the clock there, as the slider on the screen does.
  const setHour = (timeOfDay: number) => onSettings({ timeOfDay, autoTimeOfDay: false });
  return (
    <>
      <SettingRow info="timeOfDay" label="Time of day">
        <label className="render-slider">
          <span>Time</span>
          <input type="range" aria-label="Set time of day" min={0} max={24} step={0.25} value={settings.timeOfDay}
            onChange={(event) => setHour(Number(event.target.value))} />
          <output>{formatClock(settings.timeOfDay)}</output>
        </label>
      </SettingRow>
      <div className="choice-switch" role="group" aria-label="Go to" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
        {HOURS.map(({ hour, label, icon }) => (
          <button key={label} type="button" aria-pressed={!settings.autoTimeOfDay && settings.timeOfDay === hour} onClick={() => setHour(hour)}>
            <Icon name={icon} size={17} />
            {label}
          </button>
        ))}
      </div>
      <SwitchRow info="autoTimeOfDay" label="Cycle time of day" name="Cycle time of day automatically" checked={settings.autoTimeOfDay}
        onToggle={() => onSettings({ autoTimeOfDay: !settings.autoTimeOfDay })} />
      <ChoiceRow info="weather" label="Weather" hint="changing makes every day different" choices={WEATHER_CHOICES} columns={4}
        value={settings.weather} onPick={(weather) => onSettings({ weather })} />
    </>
  );
}

/** The same by itself, from its button in the menu or a press on the clock. */
export function SkyPanel({ onClose, ...options }: SkyOptionsProps & { onClose: () => void }) {
  return (
    <MenuPanel title="Weather & time" onClose={onClose}>
      <div className="settings-rows sky-panel"><SkyOptions {...options} /></div>
    </MenuPanel>
  );
}

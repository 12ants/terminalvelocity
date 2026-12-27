import { formatClock } from '@/game/formatClock';
import { Icon } from '@/ui/components/Icon';
import { pressHandlers } from '@/ui/tap';

/** Between these hours the clock wears a sun, outside them a moon: roughly Stockholm's
 * daylight across the year, which is all a glance at the corner needs. */
const DAY_FROM = 6;
const DAY_TO = 20;

/**
 * Time of day, on the main screen rather than three sections down inside the world
 * panel. The sky is the thing in this world most worth playing with, and it was the one
 * control you had to open a dialog to reach. The clock itself opens the rest of the sky
 * (SkyPanel), which on a phone, where the slider is left out, is all of it.
 */
export function TimeOfDayBar({
  hours,
  auto,
  onChange,
  onToggleAuto,
  expanded,
  onOpen,
}: {
  hours: number;
  auto: boolean;
  onChange: (hours: number) => void;
  onToggleAuto: () => void;
  /** Whether the weather and time menu is up. */
  expanded: boolean;
  onOpen: (button: HTMLElement) => void;
}) {
  const day = hours >= DAY_FROM && hours < DAY_TO;
  return (
    <div className="time-bar">
      <button
        type="button"
        className="time-bar-auto"
        role="switch"
        aria-checked={auto}
        aria-label="Cycle time of day"
        title={auto ? 'Pause the day' : 'Let the day run'}
        onClick={onToggleAuto}
      >
        <Icon name={auto ? 'pause' : 'play'} size={12} />
      </button>
      <input
        type="range"
        min={0}
        max={24}
        step={0.25}
        value={hours}
        aria-label="Time of day"
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <button
        type="button"
        className="time-bar-clock"
        aria-label={`Weather & time, ${formatClock(hours)}`}
        aria-expanded={expanded}
        title="Weather & time"
        {...pressHandlers(onOpen)}
      >
        <Icon name={day ? 'sun' : 'moon'} size={12} />
        {formatClock(hours)}
      </button>
    </div>
  );
}

import { SettingRow } from '@/ui/components/SettingRow';
import type { SettingId } from '@/ui/settingInfo';
import { HALF, positionOf, valueAt, type Bounds } from '@/ui/sliderCurve';

const percent = (value: number) => {
  // Told apart down to a tenth where that is a good part of it.
  const share = value * 100;
  return `${Number(share.toFixed(share < 10 ? 1 : 0))}%`;
};

/** A setting that can be dragged, since changing it rebuilds nothing. */
export function SliderRow({ info, label, bounds, normal = 1, fine, value, format = percent, onChange }: {
  info: SettingId; label: string; bounds: Bounds;
  /** What it is unless changed: the slider's middle. */
  normal?: number;
  /** Most of the lower half for the smallest values. */
  fine?: boolean;
  value: number;
  format?: (value: number) => string;
  onChange: (value: number) => void;
}) {
  return (
    <SettingRow info={info} label={label}>
      <label className="render-slider">
        <span>{label}</span>
        <input type="range" aria-label={label} aria-valuetext={format(value)} min={0} max={2 * HALF} step={1}
          value={positionOf(value, bounds, normal, fine)}
          onChange={(event) => onChange(valueAt(Number(event.target.value), bounds, normal, fine))} />
        <output>{format(value)}</output>
      </label>
    </SettingRow>
  );
}

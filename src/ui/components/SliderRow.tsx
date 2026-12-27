import { SettingRow } from '@/ui/components/SettingRow';
import type { SettingId } from '@/ui/settingInfo';

interface Bounds { min: number; max: number; step: number }

/** Steps along the slider, either side of its middle. */
const HALF = 100;
/** Steps from the middle that are still the middle: a thumb lands near it, not on it. */
const SNAP = 3;

/** The value at `position`. The middle is `normal`, whatever the ends: with a range from a tenth
 * to ten times, a straight slider had everything near normal within a few pixels of its left
 * end. Above it the steps grow. */
export function valueAt(position: number, { min, max, step }: Bounds, normal: number): number {
  if (Math.abs(position - HALF) <= SNAP) return normal;
  const off = position / HALF - 1;
  const value = off <= 0 ? normal + off * (normal - min) : normal + off * off * (max - normal);
  // Off by no float's last digits, or what is put back to normal would not be equal to it.
  const rounded = Number((Math.round(value / step) * step).toFixed(4));
  return Math.min(max, Math.max(min, rounded));
}

export function positionOf(value: number, { min, max }: Bounds, normal: number): number {
  const off = value <= normal
    ? (value - normal) / Math.max(normal - min, 1e-6)
    : Math.sqrt((value - normal) / Math.max(max - normal, 1e-6));
  return Math.round((off + 1) * HALF);
}

const percent = (value: number) => `${Math.round(value * 100)}%`;

/** A setting that can be dragged, since changing it rebuilds nothing. */
export function SliderRow({ info, label, bounds, normal = 1, value, format = percent, onChange }: {
  info: SettingId; label: string; bounds: Bounds;
  /** What it is unless changed: the slider's middle. */
  normal?: number;
  value: number;
  format?: (value: number) => string;
  onChange: (value: number) => void;
}) {
  return (
    <SettingRow info={info} label={label}>
      <label className="render-slider">
        <span>{label}</span>
        <input type="range" aria-label={label} aria-valuetext={format(value)} min={0} max={2 * HALF} step={1}
          value={positionOf(value, bounds, normal)}
          onChange={(event) => onChange(valueAt(Number(event.target.value), bounds, normal))} />
        <output>{format(value)}</output>
      </label>
    </SettingRow>
  );
}

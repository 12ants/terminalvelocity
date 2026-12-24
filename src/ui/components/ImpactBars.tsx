import type { Impact } from '@/ui/settingInfo';

const IMPACT_BARS: Readonly<Record<Impact, number>> = { none: 0, low: 1, medium: 2, high: 3 };

/** Three bars, as many lit as the setting costs. Decorative: whoever draws it says the
 * impact in words as well. */
export function ImpactBars({ impact }: { impact: Impact }) {
  return (
    <span className={`impact-bars impact-${impact}`} aria-hidden="true">
      {[1, 2, 3].map((bar) => <i key={bar} className={bar <= IMPACT_BARS[impact] ? 'lit' : undefined} />)}
    </span>
  );
}

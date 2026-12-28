import { AREA_HOLD_MS, useTransient } from '@/ui/hooks/useTransient';

/**
 * The street or part of town you are in, on a tag like the ones over places (HudPlaceTags),
 * which goes on its own once it has been read. It has no one spot in the world to stand over,
 * so it stands at the top of the screen.
 */
export function HudAnnounce({ area }: { area: string | null }) {
  const shownArea = useTransient(area, AREA_HOLD_MS);
  return (
    <div className="hud-announce" aria-live="polite">
      {/* Keyed, so a new name comes in anew rather than inheriting the last one's fade. */}
      {shownArea ? <p key={shownArea} className="hud-announce-area" style={{ animationDuration: `${AREA_HOLD_MS}ms` }}>{shownArea}</p> : null}
    </div>
  );
}

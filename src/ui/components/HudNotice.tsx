import { useTransient } from '@/ui/hooks/useTransient';

/**
 * Why something the player just asked for did not happen. Pressing CAR on the bus, or
 * picking a place on the map mid-ride, used to do nothing at all, which reads as a broken
 * button rather than as a rule.
 *
 * Carries an `id` for the reason HudSpeech's line does: the same refusal twice running is
 * two presses, and `useTransient` would treat an unchanged string as already shown.
 */
export interface HudNoticeLine {
  text: string;
  id: number;
}

/** Long enough to read a few words, short enough to be gone before the next try. */
const NOTICE_HOLD_MS = 2600;

export function HudNotice({ notice }: { notice: HudNoticeLine | null }) {
  const shown = useTransient(notice, NOTICE_HOLD_MS);
  if (!shown) return null;
  // Keyed so a repeat restarts the entrance, which is what makes it read as an answer to
  // the second press rather than a leftover from the first.
  return <p key={shown.id} className="hud-notice" role="status">{shown.text}</p>;
}

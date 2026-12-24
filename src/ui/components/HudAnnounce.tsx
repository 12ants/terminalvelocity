import { useTransient } from '@/ui/hooks/useTransient';

/**
 * Centred, backgroundless white text across the top: the street or area you are in, which
 * fades out on its own once it has been read. It has no one spot in the world to stand over;
 * the places near you do, and carry their names there (HudPlaceTags).
 */
export function HudAnnounce({ area }: { area: string | null }) {
  const shownArea = useTransient(area);
  if (!shownArea) return null;
  return (
    <div className="hud-announce" aria-live="polite">
      <p className="hud-announce-area">{shownArea}</p>
    </div>
  );
}

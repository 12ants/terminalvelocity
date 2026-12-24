/**
 * The piano station's programme: the Satie scores (satieScores.ts) as radio tracks, each
 * theme repeated to fill its piece's running time. The piano itself is satiePiano.ts.
 */
import type { RadioTrack } from './radioSongs';
import { SATIE_PIECES, type SatieNote, type SatiePiece } from './satieScores';

/** The breath between repeats of a theme, as the satie app's scoreUtils.ts leaves. */
const THEME_BREATH_SECONDS = 1.8;

/**
 * A piece's theme repeated to fill its running time, each repeat a shade softer or louder
 * than the last so the loop breathes, and nothing that would ring past the end. A theme
 * that already fills most of its time plays as written. Ported from the satie app's
 * getFullPlayableScore.
 */
export function fullPlayableScore(piece: SatiePiece): SatieNote[] {
  const theme = piece.notes;
  if (!theme.length) return [];
  const themeLength = Math.max(...theme.map(([, time, duration]) => time + duration));
  if (themeLength <= 0 || themeLength >= piece.seconds * 0.85) return theme.slice();
  const cycle = themeLength + THEME_BREATH_SECONDS;
  const notes: SatieNote[] = [];
  for (let offset = 0, repeat = 0; offset < piece.seconds - 2; offset += cycle, repeat += 1) {
    const lift = repeat % 2 === 1 ? -0.04 : 0.02;
    for (const [pitch, time, duration, velocity] of theme) {
      if (offset + time + duration > piece.seconds) continue;
      notes.push([pitch, offset + time, duration, Math.max(0.32, Math.min(0.88, velocity + lift))]);
    }
  }
  return notes.sort((a, b) => a[1] - b[1]);
}

export const SATIE_TRACKS: readonly RadioTrack[] = SATIE_PIECES.map((piece) => ({
  title: `Satie: ${piece.title}`,
  seconds: piece.seconds,
  score: () => fullPlayableScore(piece),
}));

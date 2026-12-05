/**
 * The three states the world loader can be in, as one component:
 *
 * - `initial`  — a full-screen curtain: a rotating verse (see loadingPoetry.ts), a bare
 *                progress bar, and the exact time this revision was pushed, in the
 *                corner. Nothing else — the
 *                gradient behind it fades to transparent as loading nears completion,
 *                onto App's opening veil, which is black: the world comes up out of
 *                that once the curtain is gone (see .opening-veil), rather than through
 *                the curtain while the verse is still on it.
 *               With `quiet` (the title screen is up) it is an empty hidden element instead.
 *               Once the world's ground is in (`groundShown`) it draws back to the bar
 *               alone, at the foot of the screen, over the world filling in.
 * - `streaming` — nothing at all. The world on screen stays fully playable while the
 *                next slice builds, and a bar narrating it ("Streaming world ahead of
 *                camera") was a status of world generation over a game that had nothing
 *                to tell the player about it.
 * - `error`    — the curtain again, with whatever the loader failed on and a retry.
 *
 * The step text is still announced to screen readers (App.tsx holds a dedicated
 * `aria-live` region for `status.message`), it just is not drawn on screen here. The
 * poem itself is decorative and marked `aria-hidden`, so a screen reader announces the
 * loading step, not four lines of verse every nine seconds.
 */
import { useEffect, useState } from 'react';
import type { RuntimeStatus } from '@/game/terminalVelocityRuntime';
import { pickLoadingVerse } from '@/game/loadingPoetry';

/** How long one verse stays up. Long enough to read four lines twice, short enough
 * that a slow load is not the same four lines the whole way through. */
const VERSE_ROTATION_MS = 9_000;

/** Progress fraction (of the initial-load curtain) past which the backdrop starts
 * fading to transparent, so the reveal is a late flourish rather than something
 * visible through most of the load. */
const CURTAIN_FADE_START = 0.85;

function LoadingVerse() {
  const [seed, setSeed] = useState(() => Math.random());
  useEffect(() => {
    const timer = window.setInterval(() => setSeed(Math.random()), VERSE_ROTATION_MS);
    return () => window.clearInterval(timer);
  }, []);
  const verse = pickLoadingVerse(seed);
  return (
    // Keyed by title so React replaces the block outright and the fade-in animation
    // restarts, rather than diffing four lines of text in place with no transition.
    <blockquote key={verse.title} className="loading-verse" aria-hidden="true">
      {verse.lines.map((line) => <span key={line}>{line}</span>)}
    </blockquote>
  );
}

export function WorldLoading({
  status,
  onRetry,
  quiet = false,
}: {
  status: RuntimeStatus;
  onRetry: () => void;
  /** Draw nothing of the initial load: no verse, no bar, no build stamp. For the title
   * screen, which is the app's first sight and says for itself that the city is not up.
   * The (empty, hidden) curtain element is still there for as long as the load is, as the
   * marker that the world is not ready; a failed load shows its error either way. */
  quiet?: boolean;
}) {
  if (status.phase === 'ready') return null;
  const fraction = Math.min(1, Math.max(0, status.progress));
  const percent = Math.round(fraction * 100);

  if (status.phase === 'error') {
    return (
      <div className="world-curtain">
        <div className="world-curtain-backdrop" aria-hidden="true" />
        <section className="world-load-error" role="alert" aria-label="World load failed">
          <strong>WORLD LOAD FAILED</strong>
          <span>{status.message}</span>
          {status.retryable && (
            <button type="button" aria-label="Retry world load" onClick={onRetry}>Retry</button>
          )}
        </section>
      </div>
    );
  }

  if (status.mode !== 'initial') return null;
  if (quiet) return <div className="world-curtain is-quiet" aria-hidden="true" />;

  // The ground is in and the rest is filling in over it: the curtain draws back to the bar,
  // so the world is seen building itself up rather than appearing all at once at the end.
  if (status.groundShown) {
    return (
      <div className="world-curtain is-filling">
        <div className="world-curtain-backdrop" style={{ opacity: 0 }} aria-hidden="true" />
        <section
          className="world-loading-progress"
          role="status"
          aria-label="Loading world"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <progress value={percent} max={100}>{percent}%</progress>
        </section>
      </div>
    );
  }

  // Only the last slice of progress fades the backdrop, so the reveal reads as the
  // curtain finishing rather than as translucent the whole way through.
  const fadeFraction = Math.max(0, (fraction - CURTAIN_FADE_START) / (1 - CURTAIN_FADE_START));
  const backdropOpacity = 1 - fadeFraction;

  return (
    <div className="world-curtain">
      <div className="world-curtain-backdrop" style={{ opacity: backdropOpacity }} aria-hidden="true" />
      <LoadingVerse />
      <section
        className="world-loading-progress"
        role="status"
        aria-label="Loading world"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <progress value={percent} max={100}>{percent}%</progress>
      </section>
      <span className="loading-build" aria-hidden="true">{__BUILD_TIME__}</span>
    </div>
  );
}

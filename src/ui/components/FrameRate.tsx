/**
 * The frame rate and, while automatic quality has lowered anything, the share of the chosen
 * quality being drawn (renderBudget.ts). The share only shows below 100%: at full there is
 * nothing to say.
 */
export function FrameRate({ fps, qualityScale }: { fps: number; qualityScale: number }) {
  const percent = Math.round(qualityScale * 100);
  return (
    <>
      <span aria-label={`${Math.round(fps)} frames per second`}>
        {Math.round(fps)}<small>fps</small>
      </span>
      {percent < 100 ? (
        <span aria-label={`Automatic quality at ${percent} percent`}>
          {percent}%<small>quality</small>
        </span>
      ) : null}
    </>
  );
}

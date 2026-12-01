export interface Choice<T> { value: T; label: string }

/** A setting as a few labelled steps, one pressed: the settings panel's row for anything that
 * rebuilds the world, where a slider dragged across its range would start a rebuild at
 * every pixel. */
export function ChoiceRow<T extends string | number>({ label, hint, choices, value, onPick }: {
  label: string; hint: string; choices: Choice<T>[]; value: T; onPick: (value: T) => void;
}) {
  return (
    <div className="world-choice">
      <span className="world-choice-label">{label}<small>{hint}</small></span>
      <div className="choice-switch" role="group" aria-label={label} style={{ gridTemplateColumns: `repeat(${choices.length}, 1fr)` }}>
        {choices.map((choice) => (
          <button key={String(choice.value)} type="button" aria-pressed={choice.value === value} onClick={() => onPick(choice.value)}>
            {choice.label}
          </button>
        ))}
      </div>
    </div>
  );
}

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { useDialogFocus } from '@/ui/hooks/useDialogFocus';
import { isShortcutChord, isTextEntryTarget } from '@/game/keyboardCommands';
import './driver-dialogue.css';

export type DriverChoice = 'yes' | 'no';

/** What the driver says on the opening ride before he asks: where the story goes first. */
const ERRAND_LINES = [
  'hey kid,',
  'you look lost.',
  'go to kaknästornet and buy a gps.',
  'the tall tower north of here.',
] as const;
/** What the driver says, in order, exactly as written: lower case is how he talks. */
const DRIVER_LINES = [
  'hey kid,',
  'this is the last bus.',
  'this is a sketchy neighborhood.',
  'are you sure you want to get off here?',
] as const;
const CHOICES: readonly DriverChoice[] = ['yes', 'no'];
const DRIVER_REPLY = 'ok';
/**
 * How long "ok" stays up before the answer is acted on, unless a press moves it on first.
 * Long enough to read one word; short enough that a player who has answered is not left
 * waiting on a box with nothing left to ask.
 */
export const DRIVER_REPLY_HOLD_MS = 1600;

type Stage = { kind: 'errand' } | { kind: 'question' } | { kind: 'reply'; choice: DriverChoice };

const CHOICE_KEYS: ReadonlyMap<string, DriverChoice> = new Map([['y', 'yes'], ['1', 'yes'], ['n', 'no'], ['2', 'no']]);
const PREVIOUS_KEYS = new Set(['ArrowLeft', 'ArrowUp']);
const NEXT_KEYS = new Set(['ArrowRight', 'ArrowDown']);
const CONFIRM_KEYS = new Set(['Enter', ' ']);

/**
 * The bus driver's question, and the answer. App mounts it while the runtime says the
 * conversation is open (onDriverDialogue), so the runtime ending it, when the bus stops
 * driving, unmounts it without a callback.
 *
 * Its keys are heard on the window in the capture phase and stopped there, wherever focus
 * is: the arrows are movement keys, Escape closes App's panels and E is App's interact,
 * and each would otherwise also do that. E most of all: the E that moves on from "ok"
 * after a "no" reached App, which started the conversation again with the rider still
 * standing by the driver. Auto-repeats are swallowed for the same reason, so the Enter
 * that answered cannot, held a moment too long, also dismiss "ok".
 */
export function DriverDialogue({
  errand = false,
  onErrandTold,
  onChoose,
  onFinish,
}: {
  /** Whether he has the errand to give before the question (the opening ride). */
  errand?: boolean;
  /** The player has moved on from the errand, so has heard it. Not on Escape from it, which
   * walks away from him before he is done. */
  onErrandTold?: () => void;
  /** The player answered. Fired at the answer, before "ok", so a ride that ends while "ok"
   * is still up has the answer on record all the same. */
  onChoose?: (choice: DriverChoice) => void;
  /** The conversation is over: after "ok" with the answer, for the caller to act on, or
   * with null when the player walked away from the question (Escape). Fired once. */
  onFinish: (choice: DriverChoice | null) => void;
}) {
  const dialogRef = useRef<HTMLElement>(null);
  const choiceRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const continueRef = useRef<HTMLButtonElement>(null);
  const [stage, setStage] = useState<Stage>({ kind: errand ? 'errand' : 'question' });
  const [selected, setSelected] = useState(0);
  // Read at the first render, before useDialogFocus moves focus in: this is where it goes
  // back to, which for E is usually nowhere in particular.
  const [opener] = useState(() => document.activeElement);
  const speakerId = useId();
  const linesId = useId();

  // The window listener is added once, so everything it reads goes through refs.
  const callbacksRef = useRef({ onErrandTold, onChoose, onFinish });
  useLayoutEffect(() => { callbacksRef.current = { onErrandTold, onChoose, onFinish }; });
  const stageRef = useRef<Stage>(stage);
  const selectedRef = useRef(selected);
  /** The timer and a press can both move on from "ok"; only the first may act. */
  const finishedRef = useRef(false);

  const finish = useCallback((choice: DriverChoice | null) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    callbacksRef.current.onFinish(choice);
  }, []);
  const choose = useCallback((choice: DriverChoice) => {
    if (stageRef.current.kind !== 'question') return;
    const next: Stage = { kind: 'reply', choice };
    stageRef.current = next;
    setStage(next);
    callbacksRef.current.onChoose?.(choice);
  }, []);
  const moveOn = useCallback(() => {
    const current = stageRef.current;
    if (current.kind === 'reply') finish(current.choice);
    if (current.kind !== 'errand') return;
    const next: Stage = { kind: 'question' };
    stageRef.current = next;
    setStage(next);
    callbacksRef.current.onErrandTold?.();
  }, [finish]);
  /** Escape. At the errand and the question it is "never mind"; at "ok" the answer has been given, and
   * walking away from the reply is moving on from it. */
  const walkAway = useCallback(() => {
    if (stageRef.current.kind === 'reply') moveOn();
    else finish(null);
  }, [finish, moveOn]);
  const select = useCallback((index: number) => {
    selectedRef.current = index;
    setSelected(index);
  }, []);

  useLayoutEffect(() => () => {
    if (opener instanceof HTMLElement && opener !== document.body && opener.isConnected) opener.focus();
  }, [opener]);
  useDialogFocus(dialogRef, walkAway);

  useEffect(() => {
    // The errand's arrow has gone, and focus with it.
    if (errand && stage.kind === 'question') choiceRefs.current[selectedRef.current]?.focus();
    if (stage.kind !== 'reply') return;
    // The answer's buttons have gone, and focus with them.
    continueRef.current?.focus();
    const timer = window.setTimeout(() => finish(stage.choice), DRIVER_REPLY_HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [errand, stage, finish]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isShortcutChord(event) || isTextEntryTarget(event.target)) return;
      const key = event.key;
      const lower = key.toLowerCase();
      const question = stageRef.current.kind === 'question';
      const handled = key === 'Escape' || CONFIRM_KEYS.has(key) || (question
        ? CHOICE_KEYS.has(lower) || PREVIOUS_KEYS.has(key) || NEXT_KEYS.has(key)
        : lower === 'e');
      if (!handled) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (key === 'Escape') {
        walkAway();
      } else if (!question) {
        moveOn();
      } else if (CONFIRM_KEYS.has(key)) {
        choose(CHOICES[selectedRef.current]);
      } else if (CHOICE_KEYS.has(lower)) {
        choose(CHOICE_KEYS.get(lower)!);
      } else {
        const next = (selectedRef.current + (PREVIOUS_KEYS.has(key) ? -1 : 1) + CHOICES.length) % CHOICES.length;
        select(next);
        choiceRefs.current[next]?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [choose, moveOn, select, walkAway]);

  return (
    <section
      ref={dialogRef}
      className="driver-dialogue"
      role="dialog"
      aria-modal="true"
      aria-labelledby={speakerId}
      aria-describedby={linesId}
      tabIndex={-1}
      // The errand and "ok" are lines to move on from, and a tap anywhere on the box is the one gesture
      // a touch player is sure to try.
      onClick={stage.kind === 'question' ? undefined : moveOn}
    >
      <h2 className="driver-dialogue-speaker" id={speakerId}>Driver</h2>
      <div className="driver-dialogue-lines" id={linesId} aria-live="polite">
        {(stage.kind === 'errand' ? ERRAND_LINES : errand ? DRIVER_LINES.slice(1) : DRIVER_LINES).map((line, index) => (
          <p key={line} className="driver-dialogue-line" style={{ '--line': index } as CSSProperties}>{line}</p>
        ))}
        {stage.kind === 'reply' ? (
          <>
            <p className="driver-dialogue-answer">{stage.choice}</p>
            <p className="driver-dialogue-line driver-dialogue-reply">{DRIVER_REPLY}</p>
          </>
        ) : null}
      </div>
      {stage.kind === 'question' ? (
        <div className="driver-dialogue-choices" role="group" aria-label="Your answer">
          {CHOICES.map((choice, index) => (
            <button
              key={choice}
              ref={(button) => { choiceRefs.current[index] = button; }}
              type="button"
              data-selected={selected === index}
              aria-keyshortcuts={index === 0 ? 'Y 1' : 'N 2'}
              onFocus={() => select(index)}
              onClick={() => choose(choice)}
            >
              {choice}
            </button>
          ))}
        </div>
      ) : (
        <button ref={continueRef} type="button" className="driver-dialogue-continue" aria-label="Continue" onClick={(event) => { event.stopPropagation(); moveOn(); }}>
          <span aria-hidden="true">▼</span>
        </button>
      )}
      <p className="driver-dialogue-keys" aria-hidden="true">
        {stage.kind === 'question' ? (
          <><kbd>Y</kbd> yes <kbd>N</kbd> no <kbd>ESC</kbd> never mind</>
        ) : (
          <><kbd>ENTER</kbd> go on</>
        )}
      </p>
    </section>
  );
}

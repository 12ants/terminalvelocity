import { useEffect, useRef, type PointerEvent as ReactPointerEvent, type PointerEventHandler, type ReactNode } from 'react';
import type { CameraMode, PlayerMode } from '@/game/terminalVelocityRuntime';
import { PLAYER_FORMS } from '@/game/gameplayConfig';
import type { BlobControlScheme, PlayerInputState } from '@/game/player/playerInput';
import { GTA_VEHICLES, type GtaVehicleKind } from '@/game/vehicles/gtaVehicleCatalog';
import { scopeFov, WEAPONS, type WeaponKind } from '@/game/combat/weapons';
import { isTap } from '@/ui/tap';
import './touch-controls.css';

/**
 * gta11's mobile controls: a thumb stick bottom left, a pad under everything else that is
 * dragged to look around, and a block of round buttons bottom right.
 *
 * Only the buttons that do something now are shown, worded for what the player is, since
 * the game's bodies want different things of the same thumb: RUN is a car's boost and an
 * airplane's throttle, USE a walker's ball and a car's brake, JUMP a helicopter's climb.
 * The interact button comes up only while E would do something, named by the runtime's
 * own prompt (ENTER, LISTEN, MOUNT, TALK). Everything that is not a control held in the
 * hand (the camera, the bus planner, spawning, the phone, the blob) is in the game menu
 * at the top (GameMenu.tsx), not in a strip of buttons over the view.
 */
interface TouchControlsProps {
  mode: PlayerMode;
  cameraMode: CameraMode;
  /** Which spawned vehicle the player is in, in 'vehicle' mode. */
  vehicleKind?: GtaVehicleKind | null;
  onInput: (state: Partial<PlayerInputState>) => void;
  /** A drag on the look pad, in pixels. */
  onLook?: (dx: number, dy: number) => void;
  onRelease: () => void;
  onInteract: () => void;
  /** What E does right now, as the runtime's prompt names it ('ENTER CAR', 'LISTEN',
   * 'TALK TO DRIVER'), or null when it does nothing. Touch has no E, so the interact
   * button is up exactly while this is. */
  interact?: string | null;
  onToggleBlobForm: () => void;
  /** The blob's scheme: the blobby one moves by dragging the view, so no look pad. */
  blobControlScheme: BlobControlScheme;
  /** A press on the view that did not look round: the inspector holds what is there. */
  onTap?: (x: number, y: number) => void;
  /** The weapon in hand on foot: FIRE is up while there is one. */
  weapon?: WeaponKind | null;
  /** The weapon button: holstered, each weapon carried in turn, holstered. */
  onCycleWeapon?: () => void;
  /** SCOPE, up only with a gun in hand that has one, and whether it is being looked through. */
  scoped?: boolean;
  onScope?: () => void;
  /** Whether the active vehicle's headlights are currently on. */
  headlightsOn?: boolean;
  /** Toggles the active vehicle's headlights while driving or flying. */
  onToggleHeadlights?: () => void;
  /** Whether auto drive is steering the vehicle or horse the player is in. */
  autoDriveOn?: boolean;
  /** Opens the auto drive destination picker, or stops auto drive while it is on. */
  /** On foot in an RV (the runtime's onAboard). */
  aboard?: 'cabin' | 'roof' | null;
  onAutoDrive?: () => void;
}

/** The interact button's word for a prompt: its verb, which is all a thumb-sized button
 * has room for ('ENTER CAR' and 'ENTER SEDAN' are both ENTER). */
/** The RV's prompts, whose first word alone would not say what the button does. */
const RV_WORDS: Record<string, string> = {
  'OPEN THE LOCKER': 'LOCKER', 'USE THE WORKBENCH': 'CRAFT', 'CLIMB TO THE ROOF': 'ROOF', 'CLIMB BACK IN': 'GO IN',
  'CLIMB THE LADDER': 'CLIMB', 'CLIMB DOWN THE LADDER': 'LADDER', 'STEP OUT': 'STEP OUT',
  'TURN THE TV ON': 'TV ON', 'TURN THE TV OFF': 'TV OFF',
};

function interactWord(prompt: string): string {
  if (RV_WORDS[prompt]) return RV_WORDS[prompt];
  const verb = prompt.split(' ')[0];
  return verb === 'GET' ? 'GET OFF' : verb;
}

/** The interact button's accessible name: the whole prompt, in sentence case. */
function interactName(prompt: string): string {
  const lower = prompt.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}
/** gta11's stick: how far the knob travels, and the dead zone at its centre. */
const JOYSTICK_RADIUS = 46;
const JOYSTICK_DEADZONE = JOYSTICK_RADIUS * 0.15;
/** gta11 doubles the look pad's drag into its mouse delta; the same feel here. */
const LOOK_GAIN = 2;

function HoldButton({
  label,
  className = 'touch-button',
  onChange,
  children,
}: {
  label: string;
  className?: string;
  onChange: (pressed: boolean) => void;
  children: ReactNode;
}) {
  const press: PointerEventHandler<HTMLButtonElement> = (event) => {
    event.currentTarget.setPointerCapture?.(event.pointerId);
    onChange(true);
  };
  const release = () => onChange(false);
  return (
    <button
      type="button"
      className={className}
      aria-label={label}
      onPointerDown={press}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
    >
      {children}
    </button>
  );
}

/** The stick, as gta11 draws it: a ring with a knob that follows the thumb. Analogue
 * rather than gta11's four keys, which the input layer here can take. */
function Joystick({ onChange }: { onChange: (forward: number, turn: number) => void }) {
  const baseRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLSpanElement>(null);
  const pointerRef = useRef<number | null>(null);
  const centreRef = useRef({ x: 0, y: 0 });
  const onChangeRef = useRef(onChange);
  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);

  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    const dx = event.clientX - centreRef.current.x;
    const dy = event.clientY - centreRef.current.y;
    const distance = Math.hypot(dx, dy);
    const reach = Math.min(distance, JOYSTICK_RADIUS);
    const x = distance > 0 ? (dx / distance) * reach : 0;
    const y = distance > 0 ? (dy / distance) * reach : 0;
    if (knobRef.current) knobRef.current.style.transform = `translate(${x}px, ${y}px)`;
    if (reach <= JOYSTICK_DEADZONE) {
      onChangeRef.current(0, 0);
      return;
    }
    // Up the screen is forward; left is +turn, as A is.
    onChangeRef.current(-y / JOYSTICK_RADIUS, -x / JOYSTICK_RADIUS);
  };
  const release = () => {
    if (pointerRef.current === null) return;
    pointerRef.current = null;
    if (knobRef.current) knobRef.current.style.transform = 'translate(0px, 0px)';
    onChangeRef.current(0, 0);
  };
  useEffect(() => release, []);

  return (
    <div
      ref={baseRef}
      className="touch-joystick"
      role="slider"
      aria-label="Movement joystick"
      aria-valuemin={-1}
      aria-valuemax={1}
      aria-valuenow={0}
      tabIndex={0}
      onPointerDown={(event) => {
        if (pointerRef.current !== null) return;
        pointerRef.current = event.pointerId;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        const rect = event.currentTarget.getBoundingClientRect();
        // Measured from the ring's centre, as gta11 does, so the first touch already
        // steers if it lands off centre. A ring with no size (not laid out) has no centre,
        // so the touch itself stands in for one.
        centreRef.current = rect.width > 0
          ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
          : { x: event.clientX, y: event.clientY };
        move(event);
      }}
      onPointerMove={(event) => {
        if (pointerRef.current === event.pointerId) move(event);
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
    >
      <span ref={knobRef} className="touch-knob" aria-hidden="true" />
    </div>
  );
}

/** The screen, dragged to look around (gta11's `game-touch-look`, which was its right
 * half; here the stick and the buttons simply sit over it). */
function LookPad({ onLook, onTap }: { onLook: (dx: number, dy: number) => void; onTap?: (x: number, y: number) => void }) {
  const pressedRef = useRef<{ x: number; y: number } | null>(null);
  const lastRef = useRef<{ id: number; x: number; y: number } | null>(null);
  const end = () => { lastRef.current = null; };
  return (
    <div
      className="touch-look-pad"
      data-testid="touch-look-pad"
      aria-hidden="true"
      onPointerDown={(event) => {
        if (lastRef.current) return;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        lastRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
        pressedRef.current = { x: event.clientX, y: event.clientY };
      }}
      onPointerMove={(event) => {
        const last = lastRef.current;
        if (!last || last.id !== event.pointerId) return;
        onLook((event.clientX - last.x) * LOOK_GAIN, (event.clientY - last.y) * LOOK_GAIN);
        last.x = event.clientX;
        last.y = event.clientY;
      }}
      onPointerUp={(event) => {
        if (lastRef.current?.id === event.pointerId && pressedRef.current && isTap(pressedRef.current, event)) onTap?.(event.clientX, event.clientY);
        end();
      }}
      onPointerCancel={end}
      onLostPointerCapture={end}
    />
  );
}

export function TouchControls({
  mode,
  cameraMode,
  vehicleKind = null,
  onInput,
  onLook,
  onRelease,
  onInteract,
  interact = null,
  onToggleBlobForm,
  blobControlScheme,
  onTap,
  weapon = null,
  onCycleWeapon,
  scoped = false,
  onScope,
  headlightsOn = true,
  onToggleHeadlights,
  autoDriveOn = false,
  onAutoDrive,
  aboard = null,
}: TouchControlsProps) {
  useEffect(() => {
    document.addEventListener('visibilitychange', onRelease);
    window.addEventListener('blur', onRelease);
    return () => {
      document.removeEventListener('visibilitychange', onRelease);
      window.removeEventListener('blur', onRelease);
      onRelease();
    };
  }, [onRelease]);

  const freecam = cameraMode === 'freecam';
  const handling = mode === 'vehicle' && vehicleKind ? GTA_VEHICLES[vehicleKind].handling : null;
  const vehicleName = mode === 'vehicle' && vehicleKind ? GTA_VEHICLES[vehicleKind].label : 'vehicle';
  const walking = mode === 'foot' || mode === 'blob' || !!aboard;
  const hold = (field: keyof Pick<PlayerInputState, 'boost' | 'brake' | 'jump' | 'crouch' | 'attack'>) =>
    (pressed: boolean) => onInput({ [field]: pressed });
  const vertical = (value: number) => (pressed: boolean) => onInput({ vertical: pressed ? value : 0 });

  // ENTER, USE, RUN, JUMP, in gta11's order, each worded for what the player is, and
  // each only while it does something.
  let enter: ReactNode = null;
  // Aboard there are no action buttons here at all: GET OFF floats on the door and TALK on
  // the driver (App's floating buttons), on the thing each acts on, and the aisle is too
  // short to run in. The joystick and the look pad are all the bus needs.
  if (mode === 'bus') {
    enter = null;
  } else if (mode === 'train') {
    enter = <button type="button" className="touch-button" aria-label="Get off the train" onClick={onInteract}>GET OFF</button>;
  } else if (mode === 'blob') {
    enter = <button type="button" className="touch-button" aria-label="Back to normal" onClick={onToggleBlobForm}>NORMAL</button>;
  } else if (mode === 'foot' || aboard) {
    if (interact) {
      enter = (
        <button type="button" className="touch-button touch-interact" aria-label={interactName(interact)} onClick={onInteract}>
          {interactWord(interact)}
        </button>
      );
    }
  } else {
    enter = (
      <button
        type="button"
        className="touch-button"
        aria-label={mode === 'horse' ? 'Dismount horse'
          : mode === 'vehicle' ? `Get out of ${vehicleName.toLowerCase()}` : 'Get out of car'}
        onClick={onInteract}
      >
        {mode === 'horse' ? 'DISMOUNT' : 'EXIT'}
      </button>
    );
  }

  let use: ReactNode;
  if (freecam) use = <HoldButton label="Move down" onChange={vertical(-1)}>DOWN</HoldButton>;
  else if (aboard) use = null;
  else if (walking) use = PLAYER_FORMS.ball ? <HoldButton label="Ball" onChange={hold('crouch')}>BALL</HoldButton> : null;
  else if (mode === 'horse' || mode === 'bus' || mode === 'train') use = null;
  else if (handling === 'helicopter') use = <HoldButton label="Descend" onChange={hold('crouch')}>DOWN</HoldButton>;
  else if (handling === 'airplane') use = <HoldButton label="Brake" onChange={hold('brake')}>BRAKE</HoldButton>;
  else if (handling === 'boat') use = <HoldButton label="Slow down" onChange={hold('brake')}>SLOW</HoldButton>;
  else use = <HoldButton label="Handbrake" onChange={hold('brake')}><span>HAND</span><span>BRAKE</span></HoldButton>;

  const runLabel = walking || mode === 'bus' ? ['Run', 'RUN']
    : mode === 'horse' ? ['Gallop', 'GALLOP']
      : handling === 'airplane' ? ['Throttle', 'THROTTLE']
        : handling === 'helicopter' ? ['Dash', 'DASH'] : ['Boost', 'BOOST'];
  const run = freecam || mode === 'bus' || mode === 'train' ? null : <HoldButton label={runLabel[0]} onChange={hold('boost')}>{runLabel[1]}</HoldButton>;

  let jump: ReactNode = null;
  if (freecam) jump = <HoldButton label="Move up" className="touch-button touch-jump" onChange={vertical(1)}>UP</HoldButton>;
  else if (!aboard && (walking || mode === 'horse')) jump = <HoldButton label="Jump" className="touch-button touch-jump" onChange={hold('jump')}>JUMP</HoldButton>;
  else if (handling === 'helicopter') {
    jump = <HoldButton label="Ascend" className="touch-button touch-jump" onChange={hold('jump')}>UP</HoldButton>;
  }

  const lightsButton = !freecam && !aboard && (mode === 'car' || mode === 'vehicle') && onToggleHeadlights ? (
    <button
      type="button"
      className="touch-button"
      aria-label={headlightsOn ? 'Turn headlights off' : 'Turn headlights on'}
      aria-pressed={headlightsOn}
      onClick={onToggleHeadlights}
    >
      <span>LIGHTS</span>
      <span>{headlightsOn ? 'ON' : 'OFF'}</span>
    </button>
  ) : null;

  // The horse too: it follows a road route like a car. Stopping is the same button, since
  // the joystick that would otherwise cancel it is the thumb's only other control here.
  const autoButton = !freecam && (mode === 'car' || (mode === 'vehicle' && handling !== 'boat') || mode === 'horse') && onAutoDrive ? (
    <button
      type="button"
      className="touch-button"
      aria-label={autoDriveOn ? 'Stop auto drive' : 'Auto drive'}
      aria-pressed={autoDriveOn}
      onClick={onAutoDrive}
    >
      <span>AUTO</span>
      <span>{autoDriveOn ? 'ON' : 'OFF'}</span>
    </button>
  ) : null;

  // On foot and on horseback: the weapon button names what is in hand (ARM when nothing is), and FIRE is up
  // while something is. Not for the blob, which has no hands.
  const armed = (mode === 'foot' || mode === 'horse' || aboard === 'roof') && !freecam;
  const weaponButton = armed && onCycleWeapon ? (
    <button type="button" className="touch-button" aria-label="Change weapon" onClick={onCycleWeapon}>
      {weapon ? WEAPONS[weapon].label : 'ARM'}
    </button>
  ) : null;
  const scopeButton = armed && !aboard && onScope && scopeFov(weapon) !== null ? (
    <button type="button" className="touch-button" aria-label="Scope" aria-pressed={scoped} onClick={onScope}>
      SCOPE
    </button>
  ) : null;
  const fire = armed && weapon
    ? <HoldButton label="Fire" className="touch-button touch-primary" onChange={hold('attack')}>FIRE</HoldButton>
    : null;

  return (
    <section className="touch-controls" aria-label="Touch controls">
      {/* The whole screen, under everything else in the game's layers, so every button
          takes its own touches and a drag anywhere else looks around. The blob's blobby
          scheme moves by dragging the view, which this pad would swallow. */}
      {onLook && !(mode === 'blob' && blobControlScheme === 'blobby') ? <LookPad onLook={onLook} onTap={onTap} /> : null}

      <Joystick onChange={(forward, turn) => onInput({ forward, turn })} />

      <div className="touch-buttons">
        {enter}
        {autoButton}
        {lightsButton}
        {fire}
        {weaponButton}
        {scopeButton}
        {use}
        {run}
        {jump}
      </div>
    </section>
  );
}

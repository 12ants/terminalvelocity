/**
 * Which of the boxman's clips (boxmanModel.ts) the walker should be playing, and how fast.
 *
 * Kept apart from the loader because it is a pure question of the walker's state, so it
 * can be tested without a GLB or a mixer. The clip names are the ones gta11's (and
 * gta1111's) Sketchbook character state machine plays, and the boxman GLB ships all 34.
 * The state machine itself is not ported, since the walk physics here is this game's; what is
 * ported is its choice of clip, including the transitions it plays between the steady
 * ones: setting off, pulling up, turning on the spot, landing, and the hard landing's roll.
 *
 * Two layers. `boxmanClip` is the steady clip for one tick of motion, memoryless.
 * `stepBoxmanAnimator` wraps it with the little memory a transition needs (what played
 * last, for how long, how hard the body was falling) and is what the runtime calls.
 */

export type BoxmanClip =
  | 'idle'
  | 'run'
  | 'sprint'
  | 'jump_idle'
  | 'jump_running'
  | 'falling'
  | 'driving'
  | 'sitting'
  | 'start_forward'
  | 'stop'
  | 'rotate_left'
  | 'rotate_right'
  | 'drop_idle'
  | 'drop_running'
  | 'drop_running_roll'
  | 'open_door_standing_left'
  | 'open_door_standing_right'
  | 'close_door_standing_left'
  | 'close_door_standing_right'
  | 'close_door_sitting_left'
  | 'close_door_sitting_right'
  | 'sit_down_left'
  | 'sit_down_right'
  | 'stand_up_left'
  | 'stand_up_right'
  | 'enter_airplane_left'
  | 'enter_airplane_right';

/**
 * How long each one-shot clip runs as authored, in seconds, read off the GLB. A scripted
 * move (getting in or out of a vehicle) is timed by these, so the body arrives at the seat
 * as the sitting-down clip ends rather than half a clip early or late.
 */
export const BOXMAN_CLIP_SECONDS = {
  jump_idle: 0.5,
  jump_running: 0.75,
  start_forward: 0.42,
  stop: 0.67,
  drop_idle: 0.5,
  drop_running: 0.25,
  drop_running_roll: 0.54,
  open_door_standing_left: 0.58,
  open_door_standing_right: 0.58,
  close_door_standing_left: 0.83,
  close_door_standing_right: 0.83,
  close_door_sitting_left: 0.75,
  close_door_sitting_right: 0.75,
  sit_down_left: 0.58,
  sit_down_right: 0.58,
  stand_up_left: 0.58,
  stand_up_right: 0.58,
  enter_airplane_left: 1.17,
  enter_airplane_right: 1.17,
} as const satisfies Partial<Record<BoxmanClip, number>>;

type OneShotClip = keyof typeof BOXMAN_CLIP_SECONDS;

/** The rate scripted clips play at. The door and seat clips are authored for Sketchbook's
 * unhurried pace; a fifth quicker keeps getting in under a second and a half, which is as
 * long as a player will stand watching it, without the moves reading as rushed. */
export const BOXMAN_SCRIPTED_RATE = 1.2;

export interface BoxmanMotion {
  /** Ground speed this tick, m/s. */
  speed: number;
  /** Shift held: the sprint clip rather than the jog. */
  running: boolean;
  grounded: boolean;
  /** Positive while rising. */
  verticalVelocity: number;
  swimming: boolean;
  climbing: boolean;
  /** Backing off with S: the body faces one way and goes the other, so the stride plays
   * in reverse. The GLB has no walk-back loop; the jog run backwards is what reads as one. */
  backward?: boolean;
  /** Turning on the spot with A or D while standing: +1 left, -1 right, 0 not turning. */
  turn?: number;
  /** A clip the runtime is scripting this tick (opening a door, sitting down, rolling out
   * of a moving car), played over whatever the motion would choose. */
  scripted?: BoxmanClip | null;
  /** The rate a scripted clip plays at, when the script has its own pace rather than
   * BOXMAN_SCRIPTED_RATE: the opening's slow climb out of the bus seat. */
  scriptedRate?: number;
  /** Walking a vehicle's cabin: the stride plays slower than the ground speed alone would
   * have it, down to INDOOR_MIN_TIME_SCALE, since the walk in there is slower than any
   * pace the outdoor floor allows for. */
  indoors?: boolean;
}

/** Below this the walker is standing, however the input is held: a body pressed into a
 * wall is not walking. */
const BOXMAN_IDLE_SPEED = 0.25;
/** Ground speed above which a jump reads as a running jump. */
const RUNNING_JUMP_SPEED = 1.5;
/** The speeds the jog and sprint clips were authored at, in this world's metres. The clip
 * plays at speed over this, so the feet keep pace with the ground rather than skating. */
export const BOXMAN_JOG_REFERENCE_SPEED = 3.1;
const BOXMAN_SPRINT_REFERENCE_SPEED = 6.4;
/** The playback rate is held between these: a crawl at a twentieth of the authored pace
 * reads as a broken animation rather than as a slow walk. */
const MIN_TIME_SCALE = 0.6;
const MAX_TIME_SCALE = 1.6;
/** The floor indoors, where the walk is a shuffle down a swaying aisle (see
 * MOVEMENT.cabinWalkSpeed): held at the outdoor floor the feet ran half again faster than
 * the body went, which is the hurry the slow walk was meant to take out. At 0.35 a nudge
 * of the stick played the stride in slow motion. */
export const INDOOR_MIN_TIME_SCALE = 0.45;
/** Indoors, setting off, pulling up and turning on the spot play this much slower than
 * authored: at their own pace they snapped the shuffle into a jog and back, and at 0.55
 * they lagged the brisker cabin walk. */
export const INDOOR_TRANSITION_RATE = 0.7;
const INDOOR_SLOWED: ReadonlySet<BoxmanClip> = new Set(['start_forward', 'stop', 'rotate_left', 'rotate_right']);
/**
 * Landing speeds, m/s downward (negative). Faster than HARD_LANDING and the body rolls out
 * of it, as Sketchbook's does: about a 1.6m drop under this world's 20 m/s² gravity, so an
 * ordinary jump (5.4 m/s up, the same down) never rolls but stepping off a wall does.
 * Faster than SOFT_LANDING while moving, and the stride dips for a quarter second.
 */
export const BOXMAN_HARD_LANDING = -8;
const SOFT_LANDING = -2;

export function boxmanClip(motion: BoxmanMotion): BoxmanClip {
  // A climb holds the arms up the way a fall does, which is the one clip in the set that
  // reads as hanging onto something.
  if (motion.climbing) return 'falling';
  if (!motion.grounded && !motion.swimming) {
    if (motion.verticalVelocity > 0) return motion.speed > RUNNING_JUMP_SPEED ? 'jump_running' : 'jump_idle';
    return 'falling';
  }
  if (motion.speed < BOXMAN_IDLE_SPEED) return 'idle';
  return motion.running && !motion.swimming && !motion.backward ? 'sprint' : 'run';
}

/** Playback rate for `clip` at `speed`: the stride clips follow the ground speed, every
 * other clip plays as authored. Backwards, the stride runs in reverse. Indoors the floor
 * is lower, so a slow walk plays slow rather than at the outdoor minimum. */
export function boxmanTimeScale(clip: BoxmanClip, speed: number, backward = false, indoors = false): number {
  const reference = clip === 'run' ? BOXMAN_JOG_REFERENCE_SPEED
    : clip === 'sprint' ? BOXMAN_SPRINT_REFERENCE_SPEED : 0;
  if (reference === 0) return indoors && INDOOR_SLOWED.has(clip) ? INDOOR_TRANSITION_RATE : 1;
  const floor = indoors ? INDOOR_MIN_TIME_SCALE : MIN_TIME_SCALE;
  const rate = Math.min(MAX_TIME_SCALE, Math.max(floor, speed / reference));
  return backward && clip === 'run' ? -rate : rate;
}

/** Whether a clip loops. Everything with an authored length is played once and held on
 * its last frame until the state moves on: a jump that looped would leap twice on its way
 * up, a door would open over and over. */
export function boxmanClipLoops(clip: BoxmanClip): boolean {
  return !(clip in BOXMAN_CLIP_SECONDS);
}

const CLIPS_OFF_THE_GROUND: ReadonlySet<BoxmanClip> = new Set([
  'jump_idle', 'jump_running', 'falling', 'driving', 'sitting', 'close_door_sitting_left', 'close_door_sitting_right',
  'sit_down_left', 'sit_down_right', 'stand_up_left', 'stand_up_right', 'enter_airplane_left', 'enter_airplane_right',
]);

/** Whether the body has its feet on the ground through `clip`, for footPlant.ts to hold them there. */
export function boxmanClipStands(clip: BoxmanClip): boolean {
  return !CLIPS_OFF_THE_GROUND.has(clip);
}

/** How long the crossfade into `clip` takes, seconds. Sketchbook's states fade in over a
 * tenth of a second; the steady clips blend a little longer so a change of pace is not a
 * pop, and the roll goes almost straight in, since it starts from the impact. */
export function boxmanFadeSeconds(clip: BoxmanClip): number {
  if (clip === 'drop_running_roll') return 0.05;
  return boxmanClipLoops(clip) ? 0.18 : 0.1;
}

export interface BoxmanAnimator {
  clip: BoxmanClip;
  /** Seconds the current clip has been playing. */
  elapsed: number;
  /** In the air (or on a wall) as of the last step. */
  airborne: boolean;
  /** The fastest the body fell while airborne, m/s (negative): how hard it lands. */
  impact: number;
  /** The last stride was backwards, so stopping from it is not the forward pull-up. */
  backward: boolean;
  /** The last clip was the runtime's, which ends when its move does, not when the clip
   * would: a door left half open by walking away does not keep opening as the body walks. */
  scripted: boolean;
}

export function createBoxmanAnimator(): BoxmanAnimator {
  return { clip: 'idle', elapsed: 0, airborne: false, impact: 0, backward: false, scripted: false };
}

interface BoxmanPose {
  clip: BoxmanClip;
  timeScale: number;
}

const STANDING: ReadonlySet<BoxmanClip> = new Set(['idle', 'rotate_left', 'rotate_right', 'stop', 'drop_idle']);
const STRIDING: ReadonlySet<BoxmanClip> = new Set(['run', 'sprint', 'start_forward']);

function isOneShot(clip: BoxmanClip): clip is OneShotClip {
  return clip in BOXMAN_CLIP_SECONDS;
}

/** Whether a transition still playing gives way to what the motion now asks for. */
function interrupted(clip: OneShotClip, motion: BoxmanMotion): boolean {
  const moving = motion.speed >= BOXMAN_IDLE_SPEED;
  switch (clip) {
    // Setting off forward: not if the walker stopped, turned it into a backpedal or a
    // sprint before the first stride was down.
    case 'start_forward':
      return !moving || !!motion.backward || motion.running;
    // Pulling up, or the standing landing: walking on cuts it short.
    case 'stop':
    case 'drop_idle':
      return moving;
    case 'drop_running':
      return !moving;
    default:
      return false;
  }
}

/** The steady clip, now that nothing is mid-transition, given what played before. */
function settle(state: BoxmanAnimator, motion: BoxmanMotion): BoxmanClip {
  const steady = boxmanClip(motion);
  if (motion.swimming) return steady;
  if (steady === 'idle') {
    const turn = motion.turn ?? 0;
    if (turn > 0) return 'rotate_left';
    if (turn < 0) return 'rotate_right';
    // Pulled up out of a forward stride: the stop, once, then standing.
    if (STRIDING.has(state.clip) && !state.backward) return 'stop';
    return 'idle';
  }
  // Off a standing start, forward at a walk, the first stride is the setting-off clip.
  if (steady === 'run' && !motion.backward && STANDING.has(state.clip)) return 'start_forward';
  return steady;
}

/**
 * One step of the boxman's animation: the clip to play now and at what rate. `dt` is the
 * frame's, so a transition lasts its authored length whatever the frame rate.
 */
export function stepBoxmanAnimator(state: BoxmanAnimator, motion: BoxmanMotion, dt: number): BoxmanPose {
  // Elapsed in the clip's own time, so a one-shot played faster (a scripted move) is over
  // when its last frame is, not after its authored length of wall-clock time.
  const enter = (clip: BoxmanClip, timeScale = 1): BoxmanPose => {
    if (clip !== state.clip) {
      state.clip = clip;
      state.elapsed = 0;
    }
    state.elapsed += Math.max(0, dt) * Math.abs(timeScale);
    return { clip, timeScale };
  };

  if (motion.scripted) {
    state.airborne = false;
    state.impact = 0;
    state.scripted = true;
    return enter(motion.scripted, motion.scriptedRate ?? BOXMAN_SCRIPTED_RATE);
  }
  const afterScript = state.scripted;
  state.scripted = false;

  const airborne = motion.climbing || (!motion.grounded && !motion.swimming);
  if (airborne) {
    // A climb ends on top of the wall, not in a fall: it does not land. Letting go of the
    // wall is a fall from there, measured from there.
    if (motion.climbing) {
      state.airborne = false;
      state.impact = 0;
    } else {
      if (!state.airborne) state.impact = 0;
      state.airborne = true;
      state.impact = Math.min(state.impact, motion.verticalVelocity);
    }
    return enter(boxmanClip(motion));
  }

  if (state.airborne) {
    state.airborne = false;
    const impact = state.impact;
    state.impact = 0;
    const moving = motion.speed >= BOXMAN_IDLE_SPEED;
    if (!motion.swimming) {
      if (impact < BOXMAN_HARD_LANDING) return enter('drop_running_roll');
      if (!moving) return enter('drop_idle');
      if (impact < SOFT_LANDING) return enter('drop_running');
    }
  }

  if (!afterScript && isOneShot(state.clip) && state.elapsed < BOXMAN_CLIP_SECONDS[state.clip]
    && !interrupted(state.clip, motion)) {
    return enter(state.clip, boxmanTimeScale(state.clip, motion.speed, false, !!motion.indoors));
  }

  const clip = settle(state, motion);
  if (clip === 'run' || clip === 'sprint') state.backward = !!motion.backward;
  else if (clip !== 'idle' && clip !== 'stop') state.backward = false;
  return enter(clip, boxmanTimeScale(clip, motion.speed, !!motion.backward, !!motion.indoors));
}

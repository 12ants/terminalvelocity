/**
 * The game's music: Satie on a felt piano (satiePiano.ts, satieScores.ts), one piece after
 * another in a shuffled order with a breath between, faded in and out rather than cut.
 *
 * Notes are scheduled on the audio clock a little ahead of time (LOOKAHEAD_SECONDS) from a
 * coarse timer, the usual Web Audio pattern: a timer per note, as the satie app does it,
 * drifts with the main thread, and a frame that stalls while the world streams in would
 * be a stumble in the music.
 *
 * Browsers start an audio context suspended until the page has been interacted with, so
 * music asked for before that (the opening film) begins at the first press anywhere
 * (unlock), which App forwards from any pointer or key.
 */
import { createSatiePiano, type SatiePiano } from './satiePiano';
import { SATIE_PIECES, type SatieNote, type SatiePiece } from './satieScores';

/** How far ahead of the audio clock notes are handed to it, and how often that is topped
 * up. The margin covers a tab in the background, whose timers run once a second. */
const LOOKAHEAD_SECONDS = 1.5;
const TICK_MS = 200;
/** Quiet between two pieces. */
const PIECE_GAP_SECONDS = 3.5;
/** The music under the game: present, not over the top of it. */
export const MUSIC_VOLUME = 0.5;
/** Time constants of the fades, seconds: in slowly, as the opening comes up out of black;
 * out a little quicker, as the player steps off the bus into the street. */
const FADE_IN_TAU = 1.4;
const FADE_OUT_TAU = 0.8;
/** After this long fading out, the piece is let go and scheduling stops. */
const FADE_OUT_HOLD_SECONDS = 5;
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

/** The next piece to play: any but the one just played. */
export function nextPieceIndex(random: () => number, current: number | null, count = SATIE_PIECES.length): number {
  if (count <= 1) return 0;
  if (current === null) return Math.floor(random() * count) % count;
  const pick = Math.floor(random() * (count - 1)) % (count - 1);
  return pick >= current ? pick + 1 : pick;
}

/** The slice of Web Audio the music needs, so a test can stand in for it. */
export interface MusicContext {
  readonly currentTime: number;
  readonly state: string;
  readonly destination: AudioNode;
  resume(): Promise<void>;
  createGain(): GainNode;
}

interface SatieMusicOptions {
  /** Makes the audio context, or null where there is no Web Audio. */
  createContext?: () => MusicContext | null;
  createPiano?: (context: MusicContext) => SatiePiano;
  random?: () => number;
}

export interface SatieMusic {
  /** Fades the music in, or out. Safe before any press: it starts once unlocked. */
  setPlaying(on: boolean): void;
  readonly playing: boolean;
  /** From a press anywhere: lets a context the browser started suspended run. */
  unlock(): void;
  /** The piece now playing, or null between pieces and while off. */
  readonly title: string | null;
  dispose(): void;
}

function defaultContext(): MusicContext | null {
  const Context = typeof window === 'undefined'
    ? undefined
    : window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Context) return null;
  try {
    return new Context();
  } catch {
    return null;
  }
}

export function createSatieMusic({
  createContext = defaultContext,
  createPiano = (context) => createSatiePiano(context as unknown as BaseAudioContext),
  random = Math.random,
}: SatieMusicOptions = {}): SatieMusic {
  let context: MusicContext | null = null;
  let contextTried = false;
  let master: GainNode | null = null;
  let piano: SatiePiano | null = null;
  let playing = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  let fadeEndsAt = 0;
  let pieceIndex: number | null = null;
  let piece: SatiePiece | null = null;
  let score: SatieNote[] = [];
  let pieceStart = 0;
  let cursor = 0;

  const ensureContext = (): MusicContext | null => {
    if (contextTried) return context;
    contextTried = true;
    context = createContext();
    if (!context) return null;
    master = context.createGain();
    master.gain.value = 0;
    master.connect(context.destination);
    piano = createPiano(context);
    piano.output.connect(master);
    return context;
  };

  const resume = () => {
    if (context?.state === 'suspended') context.resume().catch(() => {});
  };

  const startPiece = (at: number) => {
    pieceIndex = nextPieceIndex(random, pieceIndex);
    piece = SATIE_PIECES[pieceIndex];
    score = fullPlayableScore(piece);
    pieceStart = at;
    cursor = 0;
  };

  const stopTimer = () => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };

  const tick = () => {
    if (!context || !piano) return;
    const now = context.currentTime;
    if (!playing) {
      if (now >= fadeEndsAt) {
        stopTimer();
        piece = null;
      }
      return;
    }
    if (!piece) startPiece(now + 0.3);
    if (piece && now >= pieceStart + piece.seconds) startPiece(Math.max(now, pieceStart + piece.seconds) + PIECE_GAP_SECONDS);
    while (cursor < score.length && pieceStart + score[cursor][1] < now + LOOKAHEAD_SECONDS) {
      const [pitch, time, duration, velocity] = score[cursor];
      cursor += 1;
      // A note whose moment has already gone by (a stalled tab) is let go, not crammed in late.
      if (pieceStart + time < now - 0.05) continue;
      piano.play(pitch, velocity, duration, pieceStart + time);
    }
  };

  return {
    get playing() {
      return playing;
    },
    get title() {
      return playing && piece && context && context.currentTime >= pieceStart ? piece.title : null;
    },
    setPlaying(on) {
      if (on === playing) return;
      playing = on;
      const live = ensureContext();
      if (!live || !master) return;
      const now = live.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setValueAtTime(master.gain.value, now);
      master.gain.setTargetAtTime(on ? MUSIC_VOLUME : 0, now, on ? FADE_IN_TAU : FADE_OUT_TAU);
      if (on) {
        resume();
        if (timer === null) timer = setInterval(tick, TICK_MS);
        tick();
      } else {
        fadeEndsAt = now + FADE_OUT_HOLD_SECONDS;
      }
    },
    unlock() {
      // Made on the first press even with the music off, so the switch later has a running
      // context to fade up rather than needing a press of its own.
      ensureContext();
      resume();
    },
    dispose() {
      stopTimer();
      playing = false;
      const closable = context as unknown as { close?: () => Promise<void> } | null;
      closable?.close?.().catch(() => {});
      context = null;
      piano = null;
      master = null;
    },
  };
}

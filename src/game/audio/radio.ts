/**
 * The radio, the game's only music: a station's songs (radioStations.ts) one after another in
 * a shuffled order with a breath between. Off until the player turns it on, except that a new
 * game starts with it playing; App owns that rule, this only plays.
 *
 * Notes are scheduled on the audio clock a little ahead of time (LOOKAHEAD_SECONDS) from a
 * coarse timer, the usual Web Audio pattern: a timer per note drifts with the main thread,
 * and a frame that stalls while the world streams in would be a stumble in the music.
 *
 * That lookahead is why every song gets a channel of its own: up to a second and a half of
 * the old one is already on the clock when the player changes station, and only a gain that
 * belongs to it alone can silence it without touching what follows.
 *
 * Browsers start an audio context suspended until the page has been interacted with, so
 * music asked for before that (the opening film) begins at the first press anywhere
 * (unlock), which App forwards from any pointer or key.
 */
import type { RadioNote, RadioTrack } from './radioSongs';
import { OPENING_STATION, RADIO_STATIONS, type RadioStation, type RadioStationId } from './radioStations';
import { playTuningHiss, type RadioVoice } from './synthBand';

/** How far ahead of the audio clock notes are handed to it, and how often that is topped
 * up. The margin covers a tab in the background, whose timers run once a second. */
const LOOKAHEAD_SECONDS = 1.5;
const TICK_MS = 200;
/** Quiet between two songs, and before the first after the dial is turned. */
const TRACK_GAP_SECONDS = 2.5;
const TUNE_IN_SECONDS = 0.3;
/** Under the game, not over the top of it. */
export const DEFAULT_RADIO_VOLUME = 0.5;
/** Time constants of the fades, seconds. Slow is for the opening, as it comes up out of
 * black, and for the title screen's comings and goings; quick is for the player's own switch,
 * which has to answer like one. */
const FADE_TAU = { slow: { in: 1.4, out: 0.8 }, quick: { in: 0.12, out: 0.1 } } as const;
export type RadioFade = keyof typeof FADE_TAU;
/** A fade is inaudible after this many of its time constants. */
const FADE_TAUS = 6;
/** How long a song left behind keeps its channel, for its tail to fade in. */
const CHANNEL_RELEASE_MS = 1200;

/** The next song to play: any but the one just played. */
export function nextTrackIndex(random: () => number, current: number | null, count: number): number {
  if (count <= 1) return 0;
  if (current === null) return Math.floor(random() * count) % count;
  const pick = Math.floor(random() * (count - 1)) % (count - 1);
  return pick >= current ? pick + 1 : pick;
}

/** The slice of Web Audio the radio needs, so a test can stand in for it. */
export interface RadioContext {
  readonly currentTime: number;
  readonly state: string;
  readonly destination: AudioNode;
  resume(): Promise<void>;
  createGain(): GainNode;
}

interface RadioOptions {
  /** Makes the audio context, or null where there is no Web Audio. */
  createContext?: () => RadioContext | null;
  createVoice?: (station: RadioStation, context: RadioContext) => RadioVoice;
  playHiss?: (context: RadioContext, destination: AudioNode, start: number) => void;
  random?: () => number;
  station?: RadioStationId;
  volume?: number;
  /** The song now heard, or null between songs and while off. Told only when it changes. */
  onTitle?: (title: string | null) => void;
}

export interface Radio {
  /** Fades the radio in, or out. Safe before any press: it starts once unlocked. */
  setPlaying(on: boolean, fade?: RadioFade): void;
  /** Turns the dial, with a hiss between if it is on. */
  setStation(station: RadioStationId): void;
  /** 0..1. */
  setVolume(volume: number): void;
  /** Leaves this song for another on the same station. */
  nextTrack(): void;
  /** From a press anywhere: lets a context the browser started suspended run. */
  unlock(): void;
  dispose(): void;
}

function defaultContext(): RadioContext | null {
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

export function createRadio({
  createContext = defaultContext,
  createVoice = (station, context) => station.createVoice(context as unknown as BaseAudioContext),
  playHiss = (context, destination, start) => playTuningHiss(context as unknown as BaseAudioContext, destination, start),
  random = Math.random,
  station = OPENING_STATION,
  volume = DEFAULT_RADIO_VOLUME,
  onTitle,
}: RadioOptions = {}): Radio {
  let context: RadioContext | null = null;
  let contextTried = false;
  let master: GainNode | null = null;
  let voice: RadioVoice | null = null;
  let channel: GainNode | null = null;
  let playing = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  const releases = new Set<ReturnType<typeof setTimeout>>();
  let fadeEndsAt = 0;
  let trackIndex: number | null = null;
  let track: RadioTrack | null = null;
  let score: readonly RadioNote[] = [];
  let trackStart = 0;
  let cursor = 0;
  let title: string | null = null;

  const setTitle = (next: string | null) => {
    if (next === title) return;
    title = next;
    onTitle?.(next);
  };

  const ensureContext = (): RadioContext | null => {
    if (contextTried) return context;
    contextTried = true;
    context = createContext();
    if (!context) return null;
    master = context.createGain();
    master.gain.value = 0;
    master.connect(context.destination);
    return context;
  };

  const resume = () => {
    // Not only 'suspended': iOS calls it 'interrupted' after a phone call.
    if (context && context.state !== 'running' && context.state !== 'closed') context.resume().catch(() => {});
  };

  const fadeGain = (gain: AudioParam, to: number, tau: number) => {
    const now = context!.currentTime;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(gain.value, now);
    gain.setTargetAtTime(to, now, tau);
  };

  /** Lets go of the song now playing, notes already on the clock included. */
  const leaveTrack = () => {
    track = null;
    setTitle(null);
    if (!channel) return;
    const left = channel;
    fadeGain(left.gain, 0, 0.04);
    const release = setTimeout(() => {
      releases.delete(release);
      left.disconnect();
    }, CHANNEL_RELEASE_MS);
    releases.add(release);
    channel = null;
    voice = null;
  };

  const startTrack = (at: number) => {
    const { tracks } = RADIO_STATIONS[station];
    trackIndex = nextTrackIndex(random, trackIndex, tracks.length);
    track = tracks[trackIndex];
    score = track.score();
    trackStart = at;
    cursor = 0;
    if (voice || !context || !master) return;
    channel = context.createGain();
    channel.connect(master);
    voice = createVoice(RADIO_STATIONS[station], context);
    voice.output.connect(channel);
  };

  const stopTimer = () => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };

  const tick = () => {
    if (!context) return;
    const now = context.currentTime;
    if (!playing) {
      if (now >= fadeEndsAt) {
        stopTimer();
        leaveTrack();
      }
      return;
    }
    if (!track) startTrack(now + TUNE_IN_SECONDS);
    if (track && now >= trackStart + track.seconds) startTrack(now + TRACK_GAP_SECONDS);
    while (cursor < score.length && trackStart + score[cursor][1] < now + LOOKAHEAD_SECONDS) {
      const [pitch, time, duration, velocity, instrument] = score[cursor];
      cursor += 1;
      // A note whose moment has already gone by (a stalled tab) is let go, not crammed in late.
      if (trackStart + time < now - 0.05) continue;
      voice?.play(pitch, velocity, duration, Math.max(now, trackStart + time), instrument);
    }
    setTitle(track && now >= trackStart ? track.title : null);
  };

  return {
    setPlaying(on, fade = 'quick') {
      if (on === playing) return;
      playing = on;
      const live = ensureContext();
      if (!live || !master) return;
      const tau = FADE_TAU[fade][on ? 'in' : 'out'];
      fadeGain(master.gain, on ? volume : 0, tau);
      if (on) {
        resume();
        if (timer === null) timer = setInterval(tick, TICK_MS);
        tick();
      } else {
        fadeEndsAt = live.currentTime + tau * FADE_TAUS;
        setTitle(null);
      }
    },
    setStation(next) {
      if (next === station) return;
      station = next;
      trackIndex = null;
      leaveTrack();
      if (!playing || !context || !master) return;
      playHiss(context, master, context.currentTime);
      tick();
    },
    setVolume(next) {
      volume = Math.max(0, Math.min(1, next));
      if (playing && context && master) fadeGain(master.gain, volume, 0.05);
    },
    nextTrack() {
      if (!playing) return;
      leaveTrack();
      tick();
    },
    unlock() {
      // Made on the first press even with the radio off, so the switch later has a running
      // context to fade up rather than needing a press of its own.
      ensureContext();
      resume();
    },
    dispose() {
      stopTimer();
      for (const release of releases) clearTimeout(release);
      releases.clear();
      playing = false;
      const closable = context as unknown as { close?: () => Promise<void> } | null;
      closable?.close?.().catch(() => {});
      context = null;
      voice = null;
      channel = null;
      master = null;
    },
  };
}

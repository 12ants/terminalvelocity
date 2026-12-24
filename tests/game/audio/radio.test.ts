import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createRadio, nextTrackIndex, type Radio, type RadioContext } from '@/game/audio/radio';
import { RADIO_STATIONS, RADIO_STATION_IDS, stationAlong, type RadioStationId } from '@/game/audio/radioStations';
import { fullPlayableScore } from '@/game/audio/satieMusic';
import { notePan, noteToFrequency } from '@/game/audio/satiePiano';
import { SATIE_PIECES } from '@/game/audio/satieScores';

describe('the scores', () => {
  it('came across from the satie repository whole: every piece has a theme and a running time', () => {
    expect(SATIE_PIECES.length).toBeGreaterThan(20);
    expect(SATIE_PIECES.map((piece) => piece.id)).toContain('gymnopedie-1');
    for (const piece of SATIE_PIECES) {
      expect(piece.notes.length).toBeGreaterThan(0);
      expect(piece.seconds).toBeGreaterThan(60);
      for (const [pitch, time, duration, velocity] of piece.notes) {
        expect(pitch).toMatch(/^[A-G][#b]?-?\d$/);
        expect(time).toBeGreaterThanOrEqual(0);
        expect(duration).toBeGreaterThan(0);
        expect(velocity).toBeGreaterThan(0);
        expect(velocity).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('satiePiano', () => {
  it('tunes to A440 in equal temperament', () => {
    expect(noteToFrequency('A4')).toBeCloseTo(440, 6);
    expect(noteToFrequency('A3')).toBeCloseTo(220, 6);
    expect(noteToFrequency('C4')).toBeCloseTo(261.626, 2);
    expect(noteToFrequency('F#4')).toBeCloseTo(noteToFrequency('Gb4'), 9);
    expect(noteToFrequency('nonsense')).toBe(440);
  });

  it('pans low notes left and high ones right, as sat at the keyboard', () => {
    expect(notePan('C2')).toBeLessThan(0);
    expect(notePan('C4')).toBe(0);
    expect(notePan('C6')).toBeGreaterThan(0);
    expect(Math.abs(notePan('C8'))).toBeLessThanOrEqual(0.6);
  });
});

describe('fullPlayableScore', () => {
  it('repeats a short theme to fill the piece, in order, never ringing past its end', () => {
    const piece = SATIE_PIECES.find((candidate) => candidate.id === 'gymnopedie-1')!;
    const score = fullPlayableScore(piece);
    expect(score.length).toBeGreaterThan(piece.notes.length * 4);
    for (let index = 1; index < score.length; index += 1) expect(score[index][1]).toBeGreaterThanOrEqual(score[index - 1][1]);
    for (const [, time, duration, velocity] of score) {
      expect(time + duration).toBeLessThanOrEqual(piece.seconds + 1e-9);
      expect(velocity).toBeGreaterThanOrEqual(0.32);
      expect(velocity).toBeLessThanOrEqual(0.88);
    }
    // It reaches into the last part of the piece.
    expect(score[score.length - 1][1]).toBeGreaterThan(piece.seconds * 0.8);
  });

  it('plays a theme that already fills its time as written', () => {
    const piece = { id: 'long', title: 'Long', mood: 'ambient' as const, seconds: 10, notes: [['C4', 0, 9, 0.6]] as const };
    expect(fullPlayableScore(piece)).toEqual([['C4', 0, 9, 0.6]]);
  });
});

describe('nextTrackIndex', () => {
  it('never plays the same song twice running', () => {
    for (let current = 0; current < 5; current += 1) {
      for (const roll of [0, 0.2, 0.5, 0.99]) {
        const next = nextTrackIndex(() => roll, current, 5);
        expect(next).not.toBe(current);
        expect(next).toBeGreaterThanOrEqual(0);
        expect(next).toBeLessThan(5);
      }
    }
    expect(nextTrackIndex(() => 0.99, null, 5)).toBe(4);
  });
});

describe('the stations', () => {
  it('each have more than one song, all named and playable from start to end', () => {
    const titles = new Set<string>();
    for (const id of RADIO_STATION_IDS) {
      expect(RADIO_STATIONS[id].tracks.length).toBeGreaterThan(1);
      for (const track of RADIO_STATIONS[id].tracks) {
        expect(titles.has(track.title)).toBe(false);
        titles.add(track.title);
        const score = track.score();
        expect(score.length).toBeGreaterThan(0);
        let last = 0;
        for (const [pitch, time, duration, velocity] of score) {
          // noteToFrequency takes anything it cannot read for an A, which would be a wrong note.
          expect(pitch).toMatch(/^[A-G][#b]?-?\d$/);
          expect(time).toBeGreaterThanOrEqual(last);
          expect(duration).toBeGreaterThan(0);
          expect(velocity).toBeGreaterThan(0);
          expect(velocity).toBeLessThanOrEqual(1);
          last = time;
        }
        expect(last).toBeLessThan(track.seconds);
        expect(last).toBeGreaterThan(track.seconds * 0.7);
      }
    }
  });

  it('write the same song the same way every time', () => {
    for (const track of RADIO_STATIONS.puls.tracks) expect(track.score()).toEqual(track.score());
  });

  it('go round the dial from either end', () => {
    const first = RADIO_STATION_IDS[0];
    const last = RADIO_STATION_IDS[RADIO_STATION_IDS.length - 1];
    expect(stationAlong(first, -1)).toBe(last);
    expect(stationAlong(last, 1)).toBe(first);
  });
});

describe('createRadio', () => {
  let radio: Radio | null = null;
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => {
    radio?.dispose();
    radio = null;
    vi.useRealTimers();
  });

  /** Just enough of an AudioContext, with a clock the test moves. The first gain made is
   * the master; every later one is a song's channel. */
  function fakeAudio(options: { station?: RadioStationId; random?: () => number } = {}) {
    const gains: Array<{ targets: number[] }> = [];
    const createGain = () => {
      const targets: number[] = [];
      gains.push({ targets });
      return {
        gain: {
          value: 1,
          cancelScheduledValues: vi.fn(),
          setValueAtTime: vi.fn(),
          setTargetAtTime: (target: number) => { targets.push(target); },
        },
        connect: vi.fn(),
        disconnect: vi.fn(),
      } as unknown as GainNode;
    };
    const context = {
      currentTime: 0,
      state: 'suspended',
      destination: {} as AudioNode,
      resume: vi.fn(async () => { context.state = 'running'; }),
      createGain,
    };
    const createContext = vi.fn(() => context as unknown as RadioContext);
    const played: Array<{ station: string; start: number }> = [];
    const titles: Array<string | null> = [];
    const playHiss = vi.fn();
    radio = createRadio({
      createContext,
      createVoice: (station) => ({
        output: { connect: vi.fn() } as unknown as GainNode,
        play: (_note, _velocity, _duration, start) => { played.push({ station: station.name, start }); },
      }),
      playHiss,
      random: () => 0,
      volume: 0.5,
      onTitle: (title) => titles.push(title),
      ...options,
    });
    const run = (seconds: number) => {
      for (let second = 0; second < seconds; second += 1) {
        context.currentTime += 1;
        vi.advanceTimersByTime(1000);
      }
    };
    return { radio, context, createContext, gains, played, titles, playHiss, run };
  }

  it('does nothing at all where there is no Web Audio', () => {
    const silent = createRadio({ createContext: () => null });
    expect(() => {
      silent.unlock();
      silent.setPlaying(true);
      vi.advanceTimersByTime(2000);
      silent.setStation('puls');
      silent.nextTrack();
      silent.setVolume(1);
      silent.setPlaying(false);
      silent.dispose();
    }).not.toThrow();
  });

  it('fades in and plays the score ahead of the audio clock, then fades out and stops', () => {
    const audio = fakeAudio();
    audio.radio.setPlaying(true);
    expect(audio.context.resume).toHaveBeenCalled();
    expect(audio.gains[0].targets.at(-1)).toBe(0.5);
    expect(audio.played.length).toBeGreaterThan(0);
    const first = audio.played.length;
    audio.run(20);
    expect(audio.played.length).toBeGreaterThan(first);
    // Handed over a little ahead of when they sound, never all at once.
    for (const { start } of audio.played) expect(start).toBeLessThan(audio.context.currentTime + 2);
    expect(audio.titles).toEqual([RADIO_STATIONS.klaver.tracks[0].title]);

    audio.radio.setPlaying(false);
    expect(audio.gains[0].targets.at(-1)).toBe(0);
    const stopped = audio.played.length;
    audio.run(10);
    expect(audio.played.length).toBe(stopped);
    expect(audio.titles.at(-1)).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('moves on to another song after a breath when one ends', () => {
    const rolls = [0, 0.5];
    const audio = fakeAudio({ random: () => rolls.shift() ?? 0.5 });
    audio.radio.setPlaying(true);
    audio.run(RADIO_STATIONS.klaver.tracks[0].seconds + 10);
    const heard = audio.titles.filter((title) => title !== null);
    expect(heard).toHaveLength(2);
    expect(heard[1]).not.toBe(heard[0]);
  });

  it('silences the notes already handed over when the dial is turned, and plays the new station', () => {
    const audio = fakeAudio();
    audio.radio.setPlaying(true);
    audio.run(3);
    const before = audio.played.length;
    audio.radio.setStation('puls');
    expect(audio.playHiss).toHaveBeenCalledTimes(1);
    expect(audio.gains).toHaveLength(3);
    expect(audio.gains[1].targets.at(-1)).toBe(0);
    expect(audio.gains[2].targets).toEqual([]);
    audio.run(3);
    const after = audio.played.slice(before);
    expect(after.length).toBeGreaterThan(0);
    expect(new Set(after.map(({ station }) => station))).toEqual(new Set(['Puls']));
    expect(audio.titles.at(-1)).toBe(RADIO_STATIONS.puls.tracks[0].title);
  });

  it('turns the dial silently while it is off', () => {
    const audio = fakeAudio();
    audio.radio.setStation('regn');
    audio.radio.nextTrack();
    expect(audio.playHiss).not.toHaveBeenCalled();
    audio.radio.setPlaying(true);
    expect(new Set(audio.played.map(({ station }) => station))).toEqual(new Set(['Regn']));
  });

  it('skips to another song on the same station', () => {
    const audio = fakeAudio({ station: 'natt' });
    audio.radio.setPlaying(true);
    audio.run(3);
    audio.radio.nextTrack();
    audio.run(3);
    const heard = audio.titles.filter((title) => title !== null);
    expect(heard).toEqual([RADIO_STATIONS.natt.tracks[0].title, RADIO_STATIONS.natt.tracks[1].title]);
  });

  it('keeps the volume asked for while off until it is on', () => {
    const audio = fakeAudio();
    audio.radio.unlock();
    audio.radio.setVolume(0.8);
    expect(audio.gains[0].targets).toEqual([]);
    audio.radio.setPlaying(true);
    expect(audio.gains[0].targets.at(-1)).toBe(0.8);
    audio.radio.setVolume(3);
    expect(audio.gains[0].targets.at(-1)).toBe(1);
  });

  it('lets the browser start the context at the first press, even with the radio off', () => {
    const audio = fakeAudio();
    audio.radio.unlock();
    audio.radio.unlock();
    expect(audio.createContext).toHaveBeenCalledTimes(1);
    expect(audio.context.resume).toHaveBeenCalledTimes(1);
    expect(audio.played).toHaveLength(0);
  });
});

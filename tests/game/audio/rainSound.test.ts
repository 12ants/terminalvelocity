import { describe, expect, it, vi } from 'vitest';

import type { SoundContext } from '@/game/audio/combatSounds';
import { createRainSound, RAIN_BANDS, RAIN_VOLUME } from '@/game/audio/rainSound';

function fakeContext(state = 'running') {
  const gains: Array<{ gain: { value: number; setTargetAtTime: ReturnType<typeof vi.fn> } }> = [];
  const sources: Array<{ start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; loop: boolean }> = [];
  const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
  const context = {
    currentTime: 1, state, sampleRate: 100, destination: {},
    resume: vi.fn(async () => { context.state = 'running'; }),
    createGain: () => {
      const made = { ...node(), gain: { value: 1, setTargetAtTime: vi.fn() } };
      gains.push(made);
      return made;
    },
    createBiquadFilter: () => ({ ...node(), type: '', frequency: { value: 0 }, Q: { value: 0 } }),
    createBufferSource: () => {
      const made = { ...node(), buffer: null, loop: false, start: vi.fn(), stop: vi.fn() };
      sources.push(made);
      return made;
    },
    createBuffer: (_channels: number, length: number) => ({ getChannelData: () => new Float32Array(length) }),
  };
  const target = (index: number) => gains[index].gain.setTargetAtTime.mock.lastCall?.[0];
  return { context: context as unknown as SoundContext, sources, target };
}

describe('the sound of rain', () => {
  it('makes nothing until it rains, loops while it does, and stops with it', () => {
    const { context, sources, target } = fakeContext();
    const rain = createRainSound({ createContext: () => context });
    rain.unlock();
    expect(sources).toHaveLength(0);
    rain.set(0.5, false);
    expect(sources[0].loop).toBe(true);
    expect(target(0)).toBeCloseTo(RAIN_VOLUME * 0.5);
    rain.set(1, false);
    expect(sources).toHaveLength(1);
    rain.set(0, false);
    expect(sources[0].stop).toHaveBeenCalled();
  });

  it('loses its hiss under a roof', () => {
    const { context, target } = fakeContext();
    const rain = createRainSound({ createContext: () => context });
    rain.unlock();
    rain.set(1, false);
    expect(target(1)).toBe(RAIN_BANDS.open.hiss);
    rain.set(1, true);
    expect(target(1)).toBe(RAIN_BANDS.sheltered.hiss);
  });

  it('waits for a press, and is quiet while sounds are off', async () => {
    const { context, sources } = fakeContext('suspended');
    const rain = createRainSound({ createContext: () => context });
    rain.set(1, false);
    rain.setEnabled(false);
    rain.unlock();
    await Promise.resolve();
    await Promise.resolve();
    expect(sources).toHaveLength(0);
    rain.setEnabled(true);
    expect(sources).toHaveLength(1);
    rain.dispose();
    expect(sources[0].stop).toHaveBeenCalled();
  });
});

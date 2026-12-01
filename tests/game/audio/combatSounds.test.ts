import { describe, expect, it, vi } from 'vitest';
import {
  COMBAT_SOUND_VOLUME, COMBAT_SOUNDS, createCombatSounds, recipeLength, type CombatSound, type SoundContext,
} from '@/game/audio/combatSounds';

function param(value = 0) {
  return {
    value,
    setValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    cancelScheduledValues: vi.fn(),
  };
}

function fakeContext(state = 'running') {
  const made = { gains: 0, oscillators: [] as Array<{ type: string; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }>, sources: [] as Array<{ start: ReturnType<typeof vi.fn> }>, filters: 0 };
  const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
  const context = {
    currentTime: 2,
    state,
    sampleRate: 8000,
    destination: {} as AudioNode,
    resume: vi.fn(async () => { context.state = 'running'; }),
    createGain: () => { made.gains += 1; return { ...node(), gain: param(1) }; },
    createOscillator: () => {
      const oscillator = { ...node(), type: 'sine', frequency: param(), start: vi.fn(), stop: vi.fn() };
      made.oscillators.push(oscillator);
      return oscillator;
    },
    createBiquadFilter: () => { made.filters += 1; return { ...node(), type: 'lowpass', Q: param(), frequency: param() }; },
    createBufferSource: () => {
      const source = { ...node(), buffer: null, start: vi.fn() };
      made.sources.push(source);
      return source;
    },
    createBuffer: (_channels: number, length: number) => {
      const data = new Float32Array(length);
      return { getChannelData: () => data };
    },
  };
  return { context: context as unknown as SoundContext & { state: string }, made, raw: context };
}

describe('the recipes', () => {
  it('are short, audible, and sweep only between positive values, which an exponential ramp needs', () => {
    for (const [name, recipe] of Object.entries(COMBAT_SOUNDS)) {
      expect(recipe.layers.length, name).toBeGreaterThan(0);
      expect(recipeLength(recipe), name).toBeLessThanOrEqual(1.5);
      for (const layer of recipe.layers) {
        expect(layer.gain, name).toBeGreaterThan(0);
        expect(layer.gain, name).toBeLessThanOrEqual(1);
        expect(layer.length, name).toBeGreaterThan(0);
        for (const sweep of [layer.pitch, layer.filter?.frequency]) {
          if (!sweep) continue;
          expect(sweep.from, name).toBeGreaterThan(0);
          expect(sweep.to, name).toBeGreaterThan(0);
        }
        if (layer.source !== 'noise') expect(layer.pitch, name).toBeDefined();
      }
    }
  });

  it('click on an empty gun, and blip on a pickup', () => {
    expect(COMBAT_SOUNDS.empty.layers.length).toBeGreaterThan(0);
    expect(recipeLength(COMBAT_SOUNDS.empty)).toBeLessThan(recipeLength(COMBAT_SOUNDS.pistol));
    expect(COMBAT_SOUNDS.pickup.layers.length).toBeGreaterThan(0);
  });

  it('make a shotgun heavier than a pistol', () => {
    expect(recipeLength(COMBAT_SOUNDS.shotgun)).toBeGreaterThan(recipeLength(COMBAT_SOUNDS.pistol));
  });
});

describe('createCombatSounds', () => {
  it('stays silent until a press makes its context, then plays each layer once', () => {
    const { context, made } = fakeContext();
    const sounds = createCombatSounds({ createContext: () => context, random: () => 0.5 });
    sounds.play('pistol');
    expect(made.oscillators).toHaveLength(0);

    sounds.unlock();
    sounds.play('pistol');
    const layers = COMBAT_SOUNDS.pistol.layers;
    expect(made.sources).toHaveLength(layers.filter((layer) => layer.source === 'noise').length);
    expect(made.oscillators).toHaveLength(layers.filter((layer) => layer.source !== 'noise').length);
    for (const oscillator of made.oscillators) {
      expect(oscillator.start).toHaveBeenCalledWith(2);
      expect(oscillator.stop).toHaveBeenCalledTimes(1);
    }
    expect(made.sources[0].start).toHaveBeenCalledTimes(1);
  });

  it('makes its context once, at its own volume, and lets a suspended one run', () => {
    const { context, raw } = fakeContext('suspended');
    const createContext = vi.fn(() => context);
    const sounds = createCombatSounds({ createContext });
    sounds.unlock();
    sounds.unlock();
    expect(createContext).toHaveBeenCalledTimes(1);
    expect(raw.resume).toHaveBeenCalled();
    expect(COMBAT_SOUND_VOLUME).toBeLessThan(0.5);
  });

  it('plays nothing switched off, or into a context still suspended', () => {
    const { context, made } = fakeContext('suspended');
    const sounds = createCombatSounds({ createContext: () => context });
    (context as unknown as { resume: () => Promise<void> }).resume = async () => {};
    sounds.unlock();
    sounds.play('shotgun');
    expect(made.sources).toHaveLength(0);

    const live = fakeContext();
    const quiet = createCombatSounds({ createContext: () => live.context });
    quiet.unlock();
    quiet.setEnabled(false);
    for (const sound of Object.keys(COMBAT_SOUNDS) as CombatSound[]) quiet.play(sound);
    expect(live.made.sources).toHaveLength(0);
    expect(live.made.oscillators).toHaveLength(0);
  });

  it('does without Web Audio where there is none', () => {
    const sounds = createCombatSounds({ createContext: () => null });
    expect(() => { sounds.unlock(); sounds.play('kill'); sounds.dispose(); }).not.toThrow();
  });
});

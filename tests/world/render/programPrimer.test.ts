import { describe, expect, it, vi } from 'vitest';
import type * as THREE from 'three';

import { createLinkWatch, createProgramPrimer } from '@/world/render/programPrimer';

const render = { frame: 0 } as THREE.WebGLInfo['render'];
const program = (ready = true) => ({ getUniforms: vi.fn(), isReady: vi.fn(() => ready) });

describe('program primer', () => {
  it('primes each program once, at least one a call however short the budget', () => {
    const programs = [program(), program(), program()];
    const renderer = { info: { programs: programs as unknown as THREE.WebGLProgram[], render } };
    let clock = 0;
    const primer = createProgramPrimer(renderer, () => (clock += 5));
    expect(primer.pump(1, true)).toBe(true);
    expect(programs.filter((p) => p.getUniforms.mock.calls.length === 1)).toHaveLength(1);
    expect(primer.pump(100, true)).toBe(false);
    for (const p of programs) expect(p.getUniforms).toHaveBeenCalledTimes(1);
    // Nothing new: nothing asked again.
    expect(primer.pump(100, true)).toBe(false);
    for (const p of programs) expect(p.getUniforms).toHaveBeenCalledTimes(1);
  });

  it('passes over a program still linking unless told to wait for it', () => {
    const linking = program(false);
    const linked = program(true);
    const renderer = { info: { programs: [linking, linked] as unknown as THREE.WebGLProgram[], render } };
    const primer = createProgramPrimer(renderer, () => 0);
    expect(primer.pump(10, false)).toBe(true);
    expect(linking.getUniforms).not.toHaveBeenCalled();
    expect(linked.getUniforms).toHaveBeenCalledTimes(1);
    expect(primer.pump(10, true)).toBe(false);
    expect(linking.getUniforms).toHaveBeenCalledTimes(1);
  });

  it('takes a renderer with no program list yet', () => {
    expect(createProgramPrimer({ info: { programs: null, render } }).pump(1, true)).toBe(false);
  });
});

describe('createLinkWatch', () => {
  it('asks the program where the browser reports links', () => {
    const { linked } = createLinkWatch(true);
    expect(linked({ isReady: () => false })).toBe(false);
    expect(linked({ isReady: () => true })).toBe(true);
  });

  it('gives a program time where it does not, since three then calls every one ready', () => {
    let time = 0;
    const { linked, finished } = createLinkWatch(false, () => time);
    const program = { isReady: () => true };
    expect(linked(program)).toBe(false);
    time = 600;
    expect(linked(program)).toBe(false);
    time = 700;
    expect(linked(program)).toBe(true);
    const waitedFor = { isReady: () => true };
    finished(waitedFor);
    expect(linked(waitedFor)).toBe(true);
  });
});

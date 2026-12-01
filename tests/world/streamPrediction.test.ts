import { describe, expect, it } from 'vitest';

import { MAX_STREAM_LEAD_METERS, predictStreamCenter, streamLeadMeters } from '@/world/streamPrediction';

describe('predictStreamCenter', () => {
  it('projects the active position forward along its heading', () => {
    expect(predictStreamCenter({ x: 10, z: 20 }, Math.PI / 2, 300)).toEqual({
      x: 310,
      z: 20,
    });
  });

  it('clamps look-ahead distance to a conservative bounded range', () => {
    expect(predictStreamCenter({ x: 0, z: 0 }, 0, 10).z).toBe(180);
    expect(predictStreamCenter({ x: 0, z: 0 }, 0, 2_000).z).toBe(1_700);
  });

  it('returns the current position for malformed input', () => {
    expect(predictStreamCenter({ x: 5, z: 7 }, Number.NaN)).toEqual({ x: 5, z: 7 });
  });
});

describe('streamLeadMeters', () => {
  it('builds round the player at town speeds and ahead of a faster one, up to a limit', () => {
    expect(streamLeadMeters(0)).toBe(0);
    expect(streamLeadMeters(15)).toBe(0);
    // Growing from nothing, not jumping in.
    expect(streamLeadMeters(16)).toBe(7);
    expect(streamLeadMeters(60)).toBe(315);
    expect(streamLeadMeters(100)).toBe(595);
    expect(streamLeadMeters(150)).toBe(MAX_STREAM_LEAD_METERS);
    expect(streamLeadMeters(Number.NaN)).toBe(0);
  });
});

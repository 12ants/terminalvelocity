import { describe, expect, it } from 'vitest';

import { DEV_MODE_QUERY_PARAMETER, isDevModeRequested } from '@/game/devMode';

describe('isDevModeRequested', () => {
  it('is off by default', () => {
    expect(isDevModeRequested('')).toBe(false);
    expect(isDevModeRequested('?other=1')).toBe(false);
  });

  it('is on for the exact opt-in value, matching the perfCapture gate shape', () => {
    expect(DEV_MODE_QUERY_PARAMETER).toBe('dev');
    expect(isDevModeRequested('?dev=1')).toBe(true);
  });

  it('rejects anything other than exactly "1"', () => {
    expect(isDevModeRequested('?dev=true')).toBe(false);
    expect(isDevModeRequested('?dev=0')).toBe(false);
    expect(isDevModeRequested('?dev')).toBe(false);
  });
});

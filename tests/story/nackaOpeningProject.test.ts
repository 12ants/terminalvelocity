import { describe, expect, it } from 'vitest';

import project from '@/story/projects/nacka-opening.json';
import { parseStoryProject } from '@/story/parseStoryProject';

describe('nacka opening story project', () => {
  it('validates and survives a JSON round trip', () => {
    const parsed = parseStoryProject(JSON.stringify(project));
    expect(parsed).toEqual({ ok: true, project });
  });
});

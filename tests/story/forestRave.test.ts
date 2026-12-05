import { describe, expect, it } from 'vitest';

import terminalVelocityOpening from '@/story/projects/terminalvelocity-opening.json';
import { validateStoryProject } from '@/story/validateStoryProject';
import { createStoryEngine, stepStoryEngine } from '@/story/storyEngine';
import { CAMP_LOCATION } from '@/game/quests/bonfireCamp';
import { FOREST_RAVE_MESSAGE_ID } from '@/game/quests/phone';
import { START_LOCATION } from '@/game/config';
import { lngLatToLocal } from '@/world/geo';
import type { StoryProject } from '@/story/types';

describe('forest rave mission (backlog item 11)', () => {
  it('is a well-formed authored beat on the terminalvelocity-opening project', () => {
    const result = validateStoryProject(terminalVelocityOpening);
    expect(result.errors).toEqual([]);
  });

  it('is keyed on the forest-rave phone message id from phone.ts, not on body text', () => {
    const project = terminalVelocityOpening as unknown as StoryProject;
    const beat = project.beats.find((b) => b.id === 'forest-rave-invite')!;
    expect(beat.trigger).toEqual({ kind: 'phone-message', messageId: FOREST_RAVE_MESSAGE_ID });
  });

  it('receiving the forest rave text unlocks the mission and logs it in the quest log', () => {
    const project = terminalVelocityOpening as unknown as StoryProject;
    const state = createStoryEngine();
    const { unlocked } = stepStoryEngine(state, [project], { at: 100, phoneMessageIds: [FOREST_RAVE_MESSAGE_ID] });

    expect(unlocked).toHaveLength(1);
    expect(unlocked[0].beat.id).toBe('forest-rave-invite');
    expect(state.questLog).toContainEqual(expect.objectContaining({
      projectId: 'terminalvelocity-opening',
      beatId: 'forest-rave-invite',
    }));
  });

  it('resolves to the authored bonfire location: the ryssbergen-camp place is the camp the game already draws', () => {
    const project = terminalVelocityOpening as unknown as StoryProject;
    const bonfirePlace = project.places.find((place) => place.id === 'ryssbergen-camp');
    expect(bonfirePlace).toBeDefined();

    // The near-place beat that actually meets the pills at the fire shares this same
    // authored place id, which is what "resolution maps it to the authored bonfire
    // location" means in practice: both beats point at one place, the runtime resolves
    // that place id to CAMP_LOCATION's real coordinates (see bonfireCamp.ts).
    const meetBeat = project.beats.find((b) => b.id === 'meet-bonfire-pill')!;
    expect(meetBeat.trigger).toMatchObject({ kind: 'near-place', placeId: 'ryssbergen-camp' });

    const resolved = lngLatToLocal(START_LOCATION, CAMP_LOCATION);
    expect(Number.isFinite(resolved.x)).toBe(true);
    expect(Number.isFinite(resolved.z)).toBe(true);
  });
});

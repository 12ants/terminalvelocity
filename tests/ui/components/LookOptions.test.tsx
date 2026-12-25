import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { LookOptions } from '@/ui/components/LookOptions';
import { DEFAULT_RENDER_OPTIONS } from '@/world/render/renderOptions';

describe('look options: the post effects', () => {
  it('shows the grade and each effect, all off by default', () => {
    render(<LookOptions renderOptions={DEFAULT_RENDER_OPTIONS} onUpdate={vi.fn()} />);
    const grade = screen.getByRole('group', { name: 'Color grade' });
    expect(within(grade).getByRole('button', { name: 'Neutral' })).toHaveAttribute('aria-pressed', 'true');
    for (const name of ['Bloom', 'Film grain', 'Chromatic aberration']) {
      expect(within(screen.getByRole('group', { name })).getByRole('button', { name: 'On' })).toHaveAttribute('aria-pressed', 'true');
    }
  });

  it('changes only the post effects', () => {
    const onUpdate = vi.fn();
    render(<LookOptions renderOptions={DEFAULT_RENDER_OPTIONS} onUpdate={onUpdate} />);
    fireEvent.click(within(screen.getByRole('group', { name: 'Color grade' })).getByRole('button', { name: 'Noir' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Bloom' })).getByRole('button', { name: 'Off' }));
    const [first] = onUpdate.mock.calls[0];
    expect(first.postEffects).toEqual({ ...DEFAULT_RENDER_OPTIONS.postEffects, grade: 'noir' });
    // Every other option the same value, so the runtime rebuilds nothing.
    expect({ ...first, postEffects: DEFAULT_RENDER_OPTIONS.postEffects }).toEqual(DEFAULT_RENDER_OPTIONS);
    expect(first.terrain).toBe(DEFAULT_RENDER_OPTIONS.terrain);
    expect(onUpdate.mock.calls[1][0].postEffects.bloom).toBe(false);
  });
});

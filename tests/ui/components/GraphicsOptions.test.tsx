import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { GraphicsOptions } from '@/ui/components/GraphicsOptions';
import { DEFAULT_RENDER_OPTIONS } from '@/world/render/renderOptions';

describe('graphics options: antialiasing', () => {
  it('shows the tier\'s mode and sets another', () => {
    const onUpdate = vi.fn();
    render(<GraphicsOptions renderOptions={DEFAULT_RENDER_OPTIONS} onUpdate={onUpdate} />);
    const group = screen.getByRole('group', { name: 'Antialiasing' });
    expect(within(group).getByRole('button', { name: 'FXAA' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(group).getByRole('button', { name: 'MSAA 4x' }));
    expect(onUpdate).toHaveBeenCalledWith({ ...DEFAULT_RENDER_OPTIONS, antialias: 'msaa4' });
  });
});

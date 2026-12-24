import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { GraphicsOptions } from '@/ui/components/GraphicsOptions';
import { LookOptions } from '@/ui/components/LookOptions';
import { WorldOptions } from '@/ui/components/WorldOptions';
import { SETTING_INFO } from '@/ui/settingInfo';
import { DEFAULT_RENDER_OPTIONS } from '@/world/render/renderOptions';

describe('the info symbol beside a setting', () => {
  it('opens the explanation under its own setting, and closes it again', () => {
    const onUpdate = vi.fn();
    render(<GraphicsOptions renderOptions={DEFAULT_RENDER_OPTIONS} onUpdate={onUpdate} />);
    const symbol = screen.getByRole('button', { name: /^About Shadows\. Effect on speed:/ });
    expect(symbol).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(SETTING_INFO.shadows.what)).toBeNull();
    fireEvent.click(symbol);
    expect(symbol).toHaveAttribute('aria-expanded', 'true');
    const note = document.getElementById(symbol.getAttribute('aria-controls') ?? '');
    expect(note).toHaveTextContent(SETTING_INFO.shadows.what);
    expect(note).toHaveTextContent(SETTING_INFO.shadows.cost);
    expect(screen.queryByText(SETTING_INFO.lighting.what)).toBeNull();
    fireEvent.click(symbol);
    expect(screen.queryByText(SETTING_INFO.shadows.what)).toBeNull();
    // Reading about a setting must not change it.
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('stands beside every row of the graphics, look and world settings', () => {
    const terrain = { ...DEFAULT_RENDER_OPTIONS.terrain, enabled: true };
    const options = { ...DEFAULT_RENDER_OPTIONS, terrain };
    render(
      <>
        <GraphicsOptions renderOptions={options} onUpdate={vi.fn()} />
        <LookOptions renderOptions={options} onUpdate={vi.fn()} />
        <WorldOptions renderOptions={options} onUpdate={vi.fn()} />
      </>,
    );
    for (const group of screen.getAllByRole('group')) {
      const label = group.getAttribute('aria-label');
      expect(screen.getAllByRole('button', { name: new RegExp(`^About ${label}\\.`) })).toHaveLength(1);
    }
  });
});

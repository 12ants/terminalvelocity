import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DevGameLogPanel } from '@/ui/components/DevGameLogPanel';
import { clearLog, logSystem, pushLog, setSystemLogging } from '@/game/gameLogger';

const lines = () => screen.queryAllByText(/^\[/).map((element) => element.textContent);

describe('DevGameLogPanel', () => {
  beforeEach(() => {
    setSystemLogging(true);
    clearLog();
    logSystem('build', 'street layer swapped in');
    logSystem('stream', 'load #2 ready');
    pushLog('info', 'mode', 'now car');
    pushLog('warn', 'console', 'slow tile');
  });
  afterEach(() => {
    setSystemLogging(false);
    clearLog();
  });

  it('shows everything newest first, the system entries labelled as such', () => {
    render(<DevGameLogPanel onClose={vi.fn()} />);
    expect(lines()).toEqual(['[console] slow tile', '[mode] now car', '[stream] load #2 ready', '[build] street layer swapped in']);
    expect(screen.getAllByText('sys')).toHaveLength(2);
  });

  it('narrows to one subject, the older one-word categories included', () => {
    render(<DevGameLogPanel onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Builds' }));
    expect(lines()).toEqual(['[build] street layer swapped in']);
    fireEvent.click(screen.getByRole('button', { name: 'Game' }));
    expect(lines()).toEqual(['[mode] now car']);
    fireEvent.click(screen.getByRole('button', { name: 'Problems' }));
    expect(lines()).toEqual(['[console] slow tile']);
  });

  it('holds what is on screen while paused, and catches up on resume', () => {
    render(<DevGameLogPanel onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    act(() => logSystem('render', 'shader warm-up done'));
    expect(lines()).not.toContain('[render] shader warm-up done');
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(lines()[0]).toBe('[render] shader warm-up done');
  });
});

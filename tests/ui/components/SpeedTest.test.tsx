import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TerminalVelocityRuntime } from '@/game/terminalVelocityRuntime';
import { SpeedTest } from '@/ui/components/SpeedTest';

const setup = () => {
  let left: number | null = 60;
  const runtime = {
    startSpeedTest: vi.fn(), speedTestLeft: vi.fn(() => left), finishSpeedTest: vi.fn(() => 'the report'),
  };
  const onClose = vi.fn();
  const view = render(<SpeedTest runtimeRef={{ current: runtime as unknown as TerminalVelocityRuntime }} onClose={onClose} />);
  const wait = (seconds: number | null) => act(() => { left = seconds; vi.advanceTimersByTime(1000); });
  return { runtime, onClose, wait, view };
};

describe('SpeedTest', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('counts down, then shows a report to copy', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const { runtime, wait } = setup();
    expect(runtime.startSpeedTest).toHaveBeenCalledOnce();
    wait(41.5);
    expect(screen.getByRole('status', { name: 'Speed test' })).toHaveTextContent('42 s');
    wait(0);
    expect(screen.getByRole('status', { name: 'Speed test' })).toHaveTextContent('Timing the picture');
    wait(null);
    expect(screen.getByRole('textbox', { name: 'Report' })).toHaveValue('the report');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy report' })); });
    expect(writeText).toHaveBeenCalledWith('the report');
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Record again' }));
    expect(runtime.startSpeedTest).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('status', { name: 'Speed test' })).toHaveTextContent('60 s');
  });

  it('selects the text where the browser will not copy it', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
    const { wait } = setup();
    wait(null);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy report' })); });
    expect(screen.getByRole('alert')).toHaveTextContent('selected');
    expect(screen.getByRole('textbox', { name: 'Report' })).toHaveFocus();
  });

  it('stops recording when it is cancelled', () => {
    const { runtime, onClose, view } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledOnce();
    view.unmount();
    expect(runtime.finishSpeedTest).toHaveBeenCalledOnce();
  });
});

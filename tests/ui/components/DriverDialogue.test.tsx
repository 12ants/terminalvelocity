import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DRIVER_REPLY_HOLD_MS, DriverDialogue } from '@/ui/components/DriverDialogue';

/** The driver's lines exactly as the brief wrote them, in order. */
const LINES = [
  'hey kid,',
  'this is the last bus.',
  'this is a sketchy neighborhood.',
  'are you sure you want to get off here?',
];

/** A key the way a browser sends one: to whatever has focus, through the window. */
const press = (key: string, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init });

const lines = () => [...screen.getByRole('dialog').querySelectorAll('.driver-dialogue-lines p')].map((line) => line.textContent);

function setup() {
  const onChoose = vi.fn();
  const onFinish = vi.fn();
  const view = render(<DriverDialogue onChoose={onChoose} onFinish={onFinish} />);
  return { onChoose, onFinish, ...view };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('the errand on the opening ride', () => {
  function setupErrand() {
    const onErrandTold = vi.fn();
    const onFinish = vi.fn();
    const onChoose = vi.fn();
    render(<DriverDialogue errand onErrandTold={onErrandTold} onChoose={onChoose} onFinish={onFinish} />);
    return { onErrandTold, onFinish, onChoose };
  }

  it('comes first, and is told once the player moves on to the question', () => {
    const { onErrandTold, onFinish, onChoose } = setupErrand();
    expect(lines()).toContain('go to kaknästornet and buy a gps.');
    expect(screen.queryByRole('group', { name: 'Your answer' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toHaveFocus();
    // An answer to a question he has not asked yet.
    press('y');
    expect(onChoose).not.toHaveBeenCalled();
    expect(onErrandTold).not.toHaveBeenCalled();
    press('e');
    expect(onErrandTold).toHaveBeenCalledTimes(1);
    expect(lines()).toEqual(LINES.slice(1));
    expect(screen.getByRole('button', { name: 'yes' })).toHaveFocus();
    press('Enter');
    expect(onChoose).toHaveBeenCalledWith('yes');
    expect(onErrandTold).toHaveBeenCalledTimes(1);
    expect(onFinish).not.toHaveBeenCalled();
  });

  it.each(['Continue', 'dialog'])('moves on one step with a tap on %s', (target) => {
    const { onErrandTold, onFinish } = setupErrand();
    fireEvent.click(target === 'dialog' ? screen.getByRole('dialog') : screen.getByRole('button', { name: target }));
    expect(onErrandTold).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('group', { name: 'Your answer' })).toBeInTheDocument();
    expect(onFinish).not.toHaveBeenCalled();
  });

  it('is not told by walking away from it', () => {
    const { onErrandTold, onFinish } = setupErrand();
    press('Escape');
    expect(onFinish).toHaveBeenCalledWith(null);
    expect(onErrandTold).not.toHaveBeenCalled();
  });
});

describe('DriverDialogue', () => {
  it('is a modal dialog, named for the driver, whose description is his lines in order', () => {
    setup();
    const dialog = screen.getByRole('dialog', { name: 'Driver' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(lines()).toEqual(LINES);
    const description = document.getElementById(dialog.getAttribute('aria-describedby')!);
    expect(description).toHaveAttribute('aria-live', 'polite');
    expect([...description!.querySelectorAll('p')].map((line) => line.textContent)).toEqual(LINES);
  });

  it('offers yes and no, and moves focus to the first', () => {
    setup();
    const answers = within(screen.getByRole('group', { name: 'Your answer' })).getAllByRole('button');
    expect(answers.map((button) => button.textContent)).toEqual(['yes', 'no']);
    expect(answers[0]).toHaveFocus();
  });

  it('answers ok after yes, and acts on it only once ok has had its time', () => {
    vi.useFakeTimers();
    const { onChoose, onFinish } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'yes' }));

    expect(onChoose).toHaveBeenCalledWith('yes');
    expect(lines()).toEqual([...LINES, 'yes', 'ok']);
    expect(screen.queryByRole('group', { name: 'Your answer' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toHaveFocus();
    expect(onFinish).not.toHaveBeenCalled();

    act(() => { vi.advanceTimersByTime(DRIVER_REPLY_HOLD_MS - 1); });
    expect(onFinish).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(onFinish).toHaveBeenCalledWith('yes');
  });

  it('answers ok after no, too, and a press moves on from it before the timer', () => {
    vi.useFakeTimers();
    const { onChoose, onFinish } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'no' }));
    expect(onChoose).toHaveBeenCalledWith('no');
    expect(lines()).toEqual([...LINES, 'no', 'ok']);

    press('Enter');
    expect(onFinish).toHaveBeenCalledWith('no');
    // The timer that would also have moved on acts on nothing now.
    act(() => { vi.advanceTimersByTime(DRIVER_REPLY_HOLD_MS * 2); });
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it('moves on from ok with a click or tap anywhere on the box, once', () => {
    const { onFinish } = setup();
    press('y');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('dialog'));
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(onFinish).toHaveBeenCalledWith('yes');
  });

  it.each([
    ['y', 'yes'], ['Y', 'yes'], ['1', 'yes'],
    ['n', 'no'], ['N', 'no'], ['2', 'no'],
  ] as const)('answers %s as %s from the keyboard', (key, answer) => {
    const { onChoose } = setup();
    press(key);
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith(answer);
  });

  it('walks the answers with the arrows, wrapping, and answers the one selected with Enter or Space', () => {
    const { onChoose } = setup();
    const [yes, no] = within(screen.getByRole('group', { name: 'Your answer' })).getAllByRole('button');
    press('ArrowRight');
    expect(no).toHaveFocus();
    expect(no).toHaveAttribute('data-selected', 'true');
    expect(yes).toHaveAttribute('data-selected', 'false');
    press('ArrowRight');
    expect(yes).toHaveFocus();
    press('ArrowUp');
    expect(no).toHaveFocus();
    press(' ');
    expect(onChoose).toHaveBeenCalledWith('no');
  });

  it('answers whichever button Tab has moved focus to', () => {
    const { onChoose } = setup();
    const no = screen.getByRole('button', { name: 'no' });
    // Tab is the browser's to move, inside the trap useDialogFocus keeps.
    no.focus();
    press('Enter');
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith('no');
  });

  it('closes with no answer on Escape at the question', () => {
    const { onChoose, onFinish } = setup();
    press('Escape');
    expect(onChoose).not.toHaveBeenCalled();
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(onFinish).toHaveBeenCalledWith(null);
  });

  it('keeps the answer when Escape moves on from ok', () => {
    const { onFinish } = setup();
    press('y');
    press('Escape');
    expect(onFinish).toHaveBeenCalledWith('yes');
  });

  it('keeps its keys from App and the runtime, and lets the rest through', () => {
    const behind = vi.fn();
    window.addEventListener('keydown', behind);
    try {
      setup();
      for (const key of ['ArrowLeft', 'ArrowDown', 'Escape']) press(key);
      expect(behind).not.toHaveBeenCalled();
      // B still gets off the bus, and C still cycles the camera.
      press('b');
      press('c');
      expect(behind.mock.calls.map(([event]) => (event as KeyboardEvent).key)).toEqual(['b', 'c']);
    } finally {
      window.removeEventListener('keydown', behind);
    }
  });

  it('keeps the E that moves on from ok from reaching App, which would start the conversation again', () => {
    const behind = vi.fn();
    window.addEventListener('keydown', behind);
    try {
      const { onFinish } = setup();
      press('n');
      press('e');
      expect(onFinish).toHaveBeenCalledWith('no');
      expect(behind).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', behind);
    }
  });

  it('does not let a held Enter answer and dismiss ok in one press', () => {
    const { onChoose, onFinish } = setup();
    press('Enter');
    press('Enter', { repeat: true });
    press('Enter', { repeat: true });
    expect(onChoose).toHaveBeenCalledWith('yes');
    expect(onFinish).not.toHaveBeenCalled();
  });

  it('gives focus back to where it was when it closes', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    try {
      const { unmount } = setup();
      expect(opener).not.toHaveFocus();
      unmount();
      expect(opener).toHaveFocus();
    } finally {
      opener.remove();
    }
  });
});

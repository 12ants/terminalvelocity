import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { usePointerFocusRelease } from '@/ui/hooks/usePointerFocusRelease';

function Harness({ onRandom }: { onRandom: () => void }) {
  usePointerFocusRelease();
  return (
    <>
      <button type="button" onClick={onRandom}>RANDOM</button>
      <input type="range" aria-label="Time of day" />
      <input type="text" aria-label="Search" />
      <section role="dialog" aria-label="Driver">
        <button type="button">yes</button>
      </section>
    </>
  );
}

/** A mouse click as a browser delivers it: pointerdown, focus, click. */
function clickWithPointer(element: HTMLElement) {
  fireEvent.pointerDown(element);
  element.focus();
  fireEvent.click(element);
}

describe('usePointerFocusRelease', () => {
  it('gives Space and Enter back to the game after a HUD button was clicked', () => {
    render(<Harness onRandom={vi.fn()} />);
    const random = screen.getByRole('button', { name: 'RANDOM' });
    clickWithPointer(random);
    // A prevented keydown is what stops Enter's click and a slider's step.
    expect(fireEvent.keyDown(random, { key: ' ' })).toBe(false);
    expect(document.activeElement).not.toBe(random);

    clickWithPointer(random);
    expect(fireEvent.keyDown(random, { key: 'Enter' })).toBe(false);
    expect(document.activeElement).not.toBe(random);
  });

  it('gives the arrows back after the time slider was dragged', () => {
    render(<Harness onRandom={vi.fn()} />);
    const slider = screen.getByLabelText('Time of day');
    clickWithPointer(slider);
    expect(fireEvent.keyDown(slider, { key: 'ArrowLeft' })).toBe(false);
    expect(document.activeElement).not.toBe(slider);
  });

  it('leaves a button reached by Tab alone, so a keyboard user can still press it', () => {
    render(<Harness onRandom={vi.fn()} />);
    const random = screen.getByRole('button', { name: 'RANDOM' });
    fireEvent.pointerDown(document.body);
    fireEvent.keyDown(document.body, { key: 'Tab' });
    random.focus();
    expect(fireEvent.keyDown(random, { key: ' ' })).toBe(true);
    expect(document.activeElement).toBe(random);
  });

  it('leaves text fields and dialogs to their own keys', () => {
    render(<Harness onRandom={vi.fn()} />);
    const search = screen.getByLabelText('Search');
    clickWithPointer(search);
    expect(fireEvent.keyDown(search, { key: ' ' })).toBe(true);
    expect(document.activeElement).toBe(search);

    const yes = screen.getByRole('button', { name: 'yes' });
    clickWithPointer(yes);
    expect(fireEvent.keyDown(yes, { key: 'Enter' })).toBe(true);
    expect(document.activeElement).toBe(yes);
  });

  it('ignores every other key', () => {
    render(<Harness onRandom={vi.fn()} />);
    const random = screen.getByRole('button', { name: 'RANDOM' });
    clickWithPointer(random);
    expect(fireEvent.keyDown(random, { key: 'w' })).toBe(true);
    expect(document.activeElement).toBe(random);
  });
});

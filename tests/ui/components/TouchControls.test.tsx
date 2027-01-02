import { PLAYER_FORMS } from '@/game/gameplayConfig';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TouchControls } from '@/ui/components/TouchControls';

const baseProps = {
  mode: 'vehicle' as const,
  cameraMode: 'chase' as const,
  onInput: vi.fn(),
  onRelease: vi.fn(),
  onInteract: vi.fn(),
  onToggleBlobForm: vi.fn(),
  blobControlScheme: 'direct' as const,
};

describe('TouchControls', () => {
  it('feeds joystick movement directly to input and releases on pointer cancel', () => {
    const onInput = vi.fn();
    render(<TouchControls {...baseProps} onInput={onInput} />);
    const joystick = screen.getByRole('slider', { name: 'Movement joystick', hidden: true });
    fireEvent.pointerDown(joystick, { pointerId: 1, clientX: 50, clientY: 50 });
    fireEvent.pointerMove(joystick, { pointerId: 1, clientX: 25, clientY: 10 });
    expect(onInput).toHaveBeenLastCalledWith(expect.objectContaining({
      forward: expect.any(Number),
      turn: expect.any(Number),
    }));
    fireEvent.pointerCancel(joystick, { pointerId: 1 });
    expect(onInput).toHaveBeenLastCalledWith({ forward: 0, turn: 0 });
  });

  it('offers a weapon on foot, and FIRE, held like R, only while one is drawn', () => {
    const onInput = vi.fn();
    const onCycleWeapon = vi.fn();
    const { rerender } = render(<TouchControls {...baseProps} mode="foot" onInput={onInput} onCycleWeapon={onCycleWeapon} />);
    const arm = screen.getByRole('button', { name: 'Change weapon', hidden: true });
    expect(arm).toHaveTextContent('ARM');
    fireEvent.click(arm);
    expect(onCycleWeapon).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Fire', hidden: true })).toBeNull();

    rerender(<TouchControls {...baseProps} mode="foot" onInput={onInput} onCycleWeapon={onCycleWeapon} weapon="shotgun" />);
    expect(screen.getByRole('button', { name: 'Change weapon', hidden: true })).toHaveTextContent('SHOTGUN');
    const fire = screen.getByRole('button', { name: 'Fire', hidden: true });
    fireEvent.pointerDown(fire, { pointerId: 6 });
    expect(onInput).toHaveBeenLastCalledWith({ attack: true });
    fireEvent.pointerUp(fire, { pointerId: 6 });
    expect(onInput).toHaveBeenLastCalledWith({ attack: false });

    rerender(<TouchControls {...baseProps} mode="vehicle" onInput={onInput} onCycleWeapon={onCycleWeapon} weapon="shotgun" />);
    expect(screen.queryByRole('button', { name: 'Fire', hidden: true })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Change weapon', hidden: true })).toBeNull();
  });

  it('offers SCOPE with the sniper rifle in hand, and no other weapon', () => {
    const onScope = vi.fn();
    const props = { ...baseProps, mode: 'foot' as const, onCycleWeapon: vi.fn(), onScope };
    const { rerender } = render(<TouchControls {...props} weapon="rifle" />);
    expect(screen.queryByRole('button', { name: 'Scope', hidden: true })).toBeNull();
    rerender(<TouchControls {...props} weapon="sniper" />);
    fireEvent.click(screen.getByRole('button', { name: 'Scope', hidden: true }));
    expect(onScope).toHaveBeenCalledTimes(1);
  });

  it('gives a boat a way to slow down and no auto drive, which follows roads', () => {
    const props = { ...baseProps, mode: 'vehicle' as const, onAutoDrive: vi.fn() };
    const { rerender } = render(<TouchControls {...props} vehicleKind="traffic" />);
    expect(screen.getByRole('button', { name: 'Auto drive', hidden: true })).toBeInTheDocument();
    rerender(<TouchControls {...props} vehicleKind="boat" />);
    expect(screen.queryByRole('button', { name: 'Auto drive', hidden: true })).toBeNull();
    expect(screen.getByRole('button', { name: 'Slow down', hidden: true })).toBeInTheDocument();
  });

  it('takes a press on the view that did not look round as a tap', () => {
    const onTap = vi.fn();
    render(<TouchControls {...baseProps} onLook={vi.fn()} onTap={onTap} />);
    const pad = screen.getByTestId('touch-look-pad');
    fireEvent.pointerDown(pad, { pointerId: 3, clientX: 200, clientY: 200 });
    fireEvent.pointerUp(pad, { pointerId: 3, clientX: 260, clientY: 200 });
    expect(onTap).not.toHaveBeenCalled();
    fireEvent.pointerDown(pad, { pointerId: 3, clientX: 200, clientY: 200 });
    fireEvent.pointerUp(pad, { pointerId: 3, clientX: 202, clientY: 201 });
    expect(onTap).toHaveBeenCalledWith(202, 201);
  });

  it('supports simultaneous boost and movement without keyboard events', () => {
    const onInput = vi.fn();
    const keyboard = vi.fn();
    window.addEventListener('keydown', keyboard);
    render(<TouchControls {...baseProps} onInput={onInput} />);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Boost', hidden: true }), { pointerId: 2 });
    expect(onInput).toHaveBeenCalledWith({ boost: true });
    expect(keyboard).not.toHaveBeenCalled();
    fireEvent.pointerUp(screen.getByRole('button', { name: 'Boost', hidden: true }), { pointerId: 2 });
    expect(onInput).toHaveBeenLastCalledWith({ boost: false });
    window.removeEventListener('keydown', keyboard);
  });

  it('gives road vehicles HANDBRAKE and a headlights toggle, and neither on foot', () => {
    const onInput = vi.fn();
    const onToggleHeadlights = vi.fn();
    const { rerender } = render(
      <TouchControls {...baseProps} mode="vehicle" onInput={onInput} headlightsOn onToggleHeadlights={onToggleHeadlights} />,
    );
    const handbrake = screen.getByRole('button', { name: 'Handbrake', hidden: true });
    expect(handbrake).toHaveTextContent('HANDBRAKE');
    fireEvent.pointerDown(handbrake, { pointerId: 3 });
    expect(onInput).toHaveBeenLastCalledWith({ brake: true });
    fireEvent.pointerUp(handbrake, { pointerId: 3 });
    expect(onInput).toHaveBeenLastCalledWith({ brake: false });

    const lights = screen.getByRole('button', { name: 'Turn headlights off', hidden: true });
    expect(lights).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(lights);
    expect(onToggleHeadlights).toHaveBeenCalledTimes(1);

    rerender(<TouchControls {...baseProps} mode="foot" onInput={onInput} headlightsOn onToggleHeadlights={onToggleHeadlights} />);
    expect(screen.queryByRole('button', { name: 'Handbrake', hidden: true })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /headlights/i, hidden: true })).not.toBeInTheDocument();
  });

  it('gives cars, vehicles and the horse an AUTO toggle, and not on foot', () => {
    const onAutoDrive = vi.fn();
    const { rerender } = render(<TouchControls {...baseProps} mode="vehicle" onAutoDrive={onAutoDrive} />);
    const auto = screen.getByRole('button', { name: 'Auto drive', hidden: true });
    expect(auto).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(auto);
    expect(onAutoDrive).toHaveBeenCalledTimes(1);

    rerender(<TouchControls {...baseProps} mode="horse" autoDriveOn onAutoDrive={onAutoDrive} />);
    const stop = screen.getByRole('button', { name: 'Stop auto drive', hidden: true });
    expect(stop).toHaveAttribute('aria-pressed', 'true');
    expect(stop).toHaveTextContent('ON');

    rerender(<TouchControls {...baseProps} mode="foot" onAutoDrive={onAutoDrive} />);
    expect(screen.queryByRole('button', { name: /auto drive/i, hidden: true })).not.toBeInTheDocument();
  });

  it('shows the interact button on foot only while E would do something, named by its prompt', () => {
    const onInteract = vi.fn();
    const { rerender } = render(<TouchControls {...baseProps} mode="foot" onInteract={onInteract} />);
    expect(screen.queryByRole('button', { name: /^Enter/, hidden: true })).not.toBeInTheDocument();

    rerender(<TouchControls {...baseProps} mode="foot" onInteract={onInteract} interact="ENTER CAR" />);
    const enter = screen.getByRole('button', { name: 'Enter car', hidden: true });
    expect(enter).toHaveTextContent('ENTER');
    fireEvent.click(enter);
    expect(onInteract).toHaveBeenCalledTimes(1);

    rerender(<TouchControls {...baseProps} mode="foot" onInteract={onInteract} interact="LISTEN" />);
    expect(screen.getByRole('button', { name: 'Listen', hidden: true })).toHaveTextContent('LISTEN');
  });

  it('keeps everything that is not a control in the hand off the screen', () => {
    // The camera, the bus planner, spawning, the phone and the blob are in the game menu.
    render(<TouchControls {...baseProps} mode="foot" />);
    for (const name of [/camera/i, /bus picker/i, /spawn/i, /phone/i, /become blob/i, /menu/i]) {
      expect(screen.queryByRole('button', { name, hidden: true })).not.toBeInTheDocument();
    }
  });

  it('gives a train\'s rider GET OFF and nothing to drive with', () => {
    const onInteract = vi.fn();
    render(<TouchControls {...baseProps} mode="train" onInteract={onInteract} />);
    fireEvent.click(screen.getByRole('button', { name: 'Get off the train', hidden: true }));
    expect(onInteract).toHaveBeenCalledTimes(1);
    for (const name of [/^run$/i, /^brake$/i, /^boost$/i]) {
      expect(screen.queryByRole('button', { name, hidden: true })).not.toBeInTheDocument();
    }
  });

  it('leaves the bus no action buttons, and gives freecam its own', () => {
    const { rerender } = render(<TouchControls {...baseProps} mode="bus" interact="TALK TO DRIVER" />);
    // GET OFF and TALK float on the door and the driver instead; the aisle has no RUN.
    for (const name of [/get off/i, /talk/i, /^run$/i]) {
      expect(screen.queryByRole('button', { name, hidden: true })).not.toBeInTheDocument();
    }

    rerender(<TouchControls {...baseProps} cameraMode="freecam" onLook={vi.fn()} />);
    expect(screen.getByTestId('touch-look-pad')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Move up', hidden: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Move down', hidden: true })).toBeInTheDocument();
  });

  it.skipIf(!PLAYER_FORMS.ball)('offers BALL on foot and as the blob, held like X, and never on the horse', () => {
    const onInput = vi.fn();
    const { rerender } = render(<TouchControls {...baseProps} mode="foot" onInput={onInput} />);
    const ball = screen.getByRole('button', { name: 'Ball', hidden: true });
    expect(ball).toHaveTextContent('BALL');
    fireEvent.pointerDown(ball, { pointerId: 4 });
    expect(onInput).toHaveBeenLastCalledWith({ crouch: true });
    fireEvent.pointerCancel(ball, { pointerId: 4 });
    expect(onInput).toHaveBeenLastCalledWith({ crouch: false });

    rerender(<TouchControls {...baseProps} mode="blob" onInput={onInput} />);
    expect(screen.getByRole('button', { name: 'Ball', hidden: true })).toBeInTheDocument();
    for (const mode of ['vehicle', 'bus', 'horse'] as const) {
      rerender(<TouchControls {...baseProps} mode={mode} onInput={onInput} />);
      expect(screen.queryByRole('button', { name: 'Ball', hidden: true })).not.toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: 'Jump', hidden: true })).toHaveTextContent('JUMP');
  });

  it('lays out ENTER, USE, RUN and JUMP on foot by a car', () => {
    render(<TouchControls {...baseProps} mode="foot" interact="ENTER CAR" />);
    for (const name of PLAYER_FORMS.ball ? ['Enter car', 'Ball', 'Run', 'Jump'] : ['Enter car', 'Run', 'Jump']) {
      expect(screen.getByRole('button', { name, hidden: true })).toBeInTheDocument();
    }
  });

  it('holds JUMP as the jump input, as Space is', () => {
    const onInput = vi.fn();
    render(<TouchControls {...baseProps} mode="foot" onInput={onInput} />);
    const jump = screen.getByRole('button', { name: 'Jump', hidden: true });
    fireEvent.pointerDown(jump, { pointerId: 5 });
    expect(onInput).toHaveBeenLastCalledWith({ jump: true });
    fireEvent.pointerUp(jump, { pointerId: 5 });
    expect(onInput).toHaveBeenLastCalledWith({ jump: false });
  });

  it('turns a drag on the look pad into look deltas, doubled as gta11 does', () => {
    const onLook = vi.fn();
    render(<TouchControls {...baseProps} mode="foot" onLook={onLook} />);
    const pad = screen.getByTestId('touch-look-pad');
    fireEvent.pointerDown(pad, { pointerId: 7, clientX: 300, clientY: 200 });
    fireEvent.pointerMove(pad, { pointerId: 7, clientX: 310, clientY: 195 });
    expect(onLook).toHaveBeenLastCalledWith(20, -10);
    fireEvent.pointerUp(pad, { pointerId: 7 });
    fireEvent.pointerMove(pad, { pointerId: 7, clientX: 400, clientY: 195 });
    expect(onLook).toHaveBeenCalledTimes(1);
  });

  it('leaves the blobby scheme its drag, which the look pad would swallow', () => {
    render(<TouchControls {...baseProps} mode="blob" blobControlScheme="blobby" onLook={vi.fn()} />);
    expect(screen.queryByTestId('touch-look-pad')).not.toBeInTheDocument();
  });

  it('words the buttons for the vehicle the player is in', () => {
    const onInput = vi.fn();
    const { rerender } = render(<TouchControls {...baseProps} mode="vehicle" vehicleKind="helicopter" onInput={onInput} />);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Ascend', hidden: true }), { pointerId: 8 });
    expect(onInput).toHaveBeenLastCalledWith({ jump: true });
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Descend', hidden: true }), { pointerId: 9 });
    expect(onInput).toHaveBeenLastCalledWith({ crouch: true });
    expect(screen.getByRole('button', { name: 'Get out of helicopter', hidden: true })).toHaveTextContent('EXIT');

    rerender(<TouchControls {...baseProps} mode="vehicle" vehicleKind="airplane" onInput={onInput} />);
    expect(screen.getByRole('button', { name: 'Throttle', hidden: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Brake', hidden: true })).toBeInTheDocument();

    rerender(<TouchControls {...baseProps} mode="vehicle" vehicleKind="traffic" onInput={onInput} />);
    expect(screen.getByRole('button', { name: 'Boost', hidden: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Handbrake', hidden: true })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ascend', hidden: true })).not.toBeInTheDocument();
  });

  it('releases touch input on visibility loss and unmount', () => {
    const onRelease = vi.fn();
    const view = render(<TouchControls {...baseProps} onRelease={onRelease} />);
    fireEvent(document, new Event('visibilitychange'));
    expect(onRelease).toHaveBeenCalled();
    view.unmount();
    expect(onRelease).toHaveBeenCalledTimes(2);
  });
});

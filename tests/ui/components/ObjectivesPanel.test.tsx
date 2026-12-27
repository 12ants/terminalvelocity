import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { KAKNASTORNET } from '@/game/lookFor';
import { BOARDED_FLAG, GPS_ERRAND_FLAG, objectivesFor } from '@/game/quests/objectives';
import { ObjectivesPanel } from '@/ui/components/ObjectivesPanel';

const show = (flags: string[], ledId: string | null = null) => {
  const props = { onLead: vi.fn(), onStop: vi.fn(), onClose: vi.fn() };
  render(<ObjectivesPanel objectives={objectivesFor(flags)} ledId={ledId} {...props} />);
  return props;
};

describe('ObjectivesPanel', () => {
  it('says so when there is nothing to do', () => {
    show([]);
    expect(screen.getByText('Nothing to do right now.')).toBeInTheDocument();
  });

  it('has no finder for an objective without a place', () => {
    show([BOARDED_FLAG]);
    expect(screen.getByText('Talk to the bus driver')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /way/ })).not.toBeInTheDocument();
  });

  it('turns a finder on and gets out of the way, and lists what is done', () => {
    const { onLead, onClose } = show([GPS_ERRAND_FLAG]);
    expect(screen.getByRole('list', { name: 'Done' })).toHaveTextContent('Talk to the bus driver');
    fireEvent.click(screen.getByRole('button', { name: /^Show the way/ }));
    expect(onLead).toHaveBeenCalledWith(KAKNASTORNET);
    expect(onClose).toHaveBeenCalled();
  });

  it('turns it off again', () => {
    const { onStop } = show([GPS_ERRAND_FLAG], KAKNASTORNET.id);
    const button = screen.getByRole('button', { name: /^Stop showing the way/ });
    expect(button).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button);
    expect(onStop).toHaveBeenCalled();
  });
});

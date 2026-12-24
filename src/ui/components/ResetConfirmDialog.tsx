import { useRef } from 'react';
import { Icon } from '@/ui/components/Icon';
import { useDialogFocus } from '@/ui/hooks/useDialogFocus';

/**
 * The "reset all settings and restart" confirmation. Names exactly what goes and states
 * plainly that confirming reloads the page — a reset with no warning is the kind of
 * thing a player hits by accident once and never trusts the menu again.
 */
export function ResetConfirmDialog({
  onConfirm,
  onCancel,
}: {
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const dialogRef = useRef<HTMLElement>(null);
  useDialogFocus(dialogRef, onCancel);
  return (
    <section ref={dialogRef} className="reset-confirm-dialog" tabIndex={-1} role="dialog" aria-modal="true" aria-label="Reset all settings">
      <div className="panel-heading">
        <div><small>RESET</small><h2>Reset all settings</h2></div>
        <button type="button" aria-label="Cancel reset" onClick={onCancel}><Icon name="close" size={18} /></button>
      </div>
      <p>
        This clears render quality, camera and sky preferences, story progress, and the
        stamina items collected, then reloads the game with default settings. It does not touch anything outside Terminal Velocity's
        own settings.
      </p>
      <div className="reset-confirm-actions">
        <button type="button" onClick={onCancel}>Cancel</button>
        <button type="button" className="reset-confirm-confirm" onClick={onConfirm}>
          Reset and restart
        </button>
      </div>
    </section>
  );
}

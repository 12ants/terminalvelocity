import { useState } from 'react';
import type { ChatMessage, MultiplayerStatus } from '@/game/multiplayer/multiplayerClient';
import { normalizeRoom } from '@/game/multiplayer/protocol';
import { cleanName } from '@/game/multiplayer/multiplayerConfig';

const CONNECTION_LABELS: Record<MultiplayerStatus['connection'], string> = {
  connecting: 'Connecting…',
  connected: 'Connected',
  reconnecting: 'Lost the server, retrying…',
  failed: 'Could not join',
};

const ERROR_LABELS: Record<string, string> = {
  'auth-refused': 'The server refused this room code.',
  'auth-failed': 'Could not reach the sign-in for rooms. Is multiplayer set up on this server?',
  'bad-key': 'The Apinator app key is not valid.',
  'bad-config': 'Multiplayer is not configured.',
  unavailable: 'Cannot reach the multiplayer service.',
  refused: 'The multiplayer service turned this connection away.',
};

interface MultiplayerPanelProps {
  /** The room this page is in, or null. */
  room: string | null;
  status: MultiplayerStatus | null;
  name: string;
  onJoin: (room: string, name: string) => void;
  onCreate: (name: string) => void;
  onLeave: () => void;
  /** Copies the room's link; resolves to whether it was copied. */
  onCopyLink: () => Promise<boolean>;
  /** The last lines said in the room, oldest first, this player's own included. */
  chat: ReadonlyArray<ChatMessage>;
  /** Says a line; false when it was not sent (too soon, or not joined yet). */
  onSendChat: (text: string) => boolean;
  /** Teleports to a player in the room. */
  onGoTo: (id: string) => void;
}

/**
 * The Multiplayer section of the game menu: a name, a room code, and who else is in the
 * room. Joining is a room code or a `?room=` link; there is no lobby to browse, so a room
 * is only found by being told its code.
 */
export function MultiplayerPanel({
  room, status, name, onJoin, onCreate, onLeave, onCopyLink, chat, onSendChat, onGoTo,
}: MultiplayerPanelProps) {
  const [draftName, setDraftName] = useState(name);
  const [draftRoom, setDraftRoom] = useState('');
  const [copied, setCopied] = useState<boolean | null>(null);
  const [draftChat, setDraftChat] = useState('');
  const roomCode = normalizeRoom(draftRoom);

  if (room) {
    const peers = status?.peers ?? [];
    return (
      <div className="multiplayer-panel">
        <p className="game-menu-note" role="status" aria-live="polite">
          Room <strong className="multiplayer-room">{room}</strong> · {status ? CONNECTION_LABELS[status.connection] : CONNECTION_LABELS.connecting}
          {status?.error ? <><br />{ERROR_LABELS[status.error] ?? status.error}</> : null}
        </p>
        <div className="game-menu-subheading" id="multiplayer-peers">
          {peers.length === 0 ? 'Nobody else here yet' : `${peers.length} other ${peers.length === 1 ? 'player' : 'players'}`}
        </div>
        {peers.length > 0 ? (
          <ul className="multiplayer-peers" aria-labelledby="multiplayer-peers">
            {peers.map((peer) => (
              <li key={peer.id} className="multiplayer-peer">
                <span>{peer.name}</span>
                <button type="button" aria-label={`Go to ${peer.name}`} onClick={() => onGoTo(peer.id)}>Go to</button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="game-menu-subheading" id="multiplayer-chat">Chat</div>
        <ul className="multiplayer-chat" aria-labelledby="multiplayer-chat" aria-live="polite">
          {chat.length === 0 ? <li>No messages yet</li> : chat.map((line, index) => (
            <li key={`${line.at}-${index}`}><strong>{line.name}</strong> {line.text}</li>
          ))}
        </ul>
        <form
          className="multiplayer-field"
          onSubmit={(event) => {
            event.preventDefault();
            if (draftChat.trim() && onSendChat(draftChat)) setDraftChat('');
          }}
        >
          <input
            value={draftChat}
            maxLength={140}
            placeholder="Say something"
            aria-label="Chat message"
            autoComplete="off"
            onChange={(event) => setDraftChat(event.target.value)}
          />
        </form>
        <button
          type="button"
          className="game-menu-item"
          onClick={() => { void onCopyLink().then(setCopied); }}
        >
          <span className="game-menu-spacer" aria-hidden="true" />
          <span className="game-menu-label">{copied === true ? 'Link copied' : copied === false ? 'Copy failed: share the address bar' : 'Copy invite link'}</span>
        </button>
        <button type="button" className="game-menu-item" onClick={onLeave}>
          <span className="game-menu-spacer" aria-hidden="true" />
          <span className="game-menu-label">Leave room</span>
        </button>
      </div>
    );
  }

  const cleanedName = cleanName(draftName);
  return (
    <form
      className="multiplayer-panel"
      onSubmit={(event) => {
        event.preventDefault();
        if (roomCode) onJoin(roomCode, cleanedName);
      }}
    >
      <label className="multiplayer-field">
        <span>Your name</span>
        <input
          value={draftName}
          maxLength={20}
          placeholder="Guest"
          autoComplete="nickname"
          onChange={(event) => setDraftName(event.target.value)}
        />
      </label>
      <label className="multiplayer-field">
        <span>Room code</span>
        <input
          value={draftRoom}
          maxLength={32}
          placeholder="e.g. k7m2qp"
          autoCapitalize="none"
          spellCheck={false}
          onChange={(event) => setDraftRoom(event.target.value)}
        />
      </label>
      <button type="submit" className="game-menu-item" disabled={!roomCode}>
        <span className="game-menu-spacer" aria-hidden="true" />
        <span className="game-menu-label">Join room</span>
      </button>
      <button type="button" className="game-menu-item" onClick={() => onCreate(cleanedName)}>
        <span className="game-menu-spacer" aria-hidden="true" />
        <span className="game-menu-label">Create a new room</span>
      </button>
      <p className="game-menu-note">Room codes are letters, digits and dashes.</p>
    </form>
  );
}

/**
 * The room in the scene: sends the player's state to the room and draws everyone else.
 *
 * Its own component under the Canvas, beside WorldScene rather than inside its frame
 * callback, so multiplayer adds one small frame callback and nothing to the world's. It
 * reads the client through a getter each frame because joining and leaving a room happens
 * outside React (TerminalVelocityRuntime.setMultiplayer) and must not re-render the scene.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import type { MultiplayerClient, RemotePeer } from './multiplayerClient';
import type { PeerState } from './protocol';
import { RemoteAvatars, type LocalSeating, type RideBoard } from './remoteAvatars';
import { installMultiplayerDebugBridge } from './multiplayerDebugBridge';
import { lngLatToLocal } from '@/world/geo';
import { WORLD_ORIGIN } from '@/game/worldOrigin';

const NO_PEERS: ReadonlyMap<string, RemotePeer> = new Map();

export function RemotePlayersLayer({
  getClient,
  getLocalState,
  getLocalSeating,
  onBoard,
}: {
  getClient: () => MultiplayerClient | null;
  getLocalState: () => PeerState;
  /** The vehicle this page drives and the seat it rides in, for the avatars to seat peers by. */
  getLocalSeating?: () => LocalSeating | null;
  /** Hands the runtime the board the avatars rewrite each frame: driven vehicles, seats, solids. */
  onBoard?: (board: RideBoard | null) => void;
}) {
  const scene = useThree((state) => state.scene);
  const avatars = useMemo(() => new RemoteAvatars(), []);
  // Through refs: the parent passes fresh closures on every render, and an effect keyed on
  // them would take every peer out of the scene and put them back each time it re-rendered.
  const getClientRef = useRef(getClient);
  const getLocalStateRef = useRef(getLocalState);
  const getLocalSeatingRef = useRef(getLocalSeating);
  const onBoardRef = useRef(onBoard);
  useEffect(() => {
    getClientRef.current = getClient;
    getLocalStateRef.current = getLocalState;
    getLocalSeatingRef.current = getLocalSeating;
    onBoardRef.current = onBoard;
  });

  useEffect(() => {
    scene.add(avatars.group);
    onBoardRef.current?.(avatars.board);
    const removeBridge = installMultiplayerDebugBridge(() => {
      const local = getLocalStateRef.current();
      return { self: { ...lngLatToLocal(WORLD_ORIGIN, local), heading: local.h }, peers: avatars.snapshot() };
    });
    return () => {
      removeBridge?.();
      onBoardRef.current?.(null);
      avatars.dispose();
    };
  }, [scene, avatars]);

  useFrame((_, delta) => {
    const client = getClientRef.current();
    if (client) client.update(getLocalStateRef.current());
    // Run with no client too: that is what takes the last room's players out of the scene.
    if (client || avatars.count > 0) avatars.update(client?.peers ?? NO_PEERS, performance.now(), delta, client ? getLocalSeatingRef.current?.() ?? null : null);
  });

  return null;
}

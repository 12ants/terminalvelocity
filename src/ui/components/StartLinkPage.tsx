import { useEffect, useState } from 'react';
import { findMyLocation } from '@/game/myLocation';
import { lookUpPlace } from '@/game/placeLookup';
import { writeResume } from '@/game/saveGame';
import { prepareSpeedTestRun } from '@/game/speedTestRun';
import { addressAfter, type StartLink } from '@/game/startLink';
import { loadUserSettings } from '@/game/userSettings';
import './start-link.css';

type Trouble = 'unknown' | 'unreachable' | 'denied' | 'unavailable' | 'storage';

/** On to the game's own address, in a new page. */
function openGame(address: string): void {
  window.history.replaceState(null, '', address);
  window.location.reload();
}

/**
 * What a link to a place, to the player's own or to the speed test opens on (game/startLink.ts), instead of the
 * game: each is started by leaving a resume and reloading, as a far jump is, since the
 * world's origin is read from that resume before anything else runs (worldOrigin.ts). So no
 * world is built here only to be thrown away.
 */
export function StartLinkPage({ link, open = openGame }: {
  link: Exclude<StartLink, { kind: 'new' }>;
  open?: (address: string) => void;
}) {
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const [tries, setTries] = useState(0);
  const address = addressAfter(link, window.location.search);

  useEffect(() => {
    const controller = new AbortController();
    const start = async (): Promise<Trouble | null> => {
      if (link.kind === 'test') return prepareSpeedTestRun(sessionStorage, localStorage, null) ? null : 'storage';
      const place = link.kind === 'me' ? await findMyLocation() : await lookUpPlace(link.name, controller.signal);
      if (controller.signal.aborted) return null;
      if (typeof place === 'string') return place;
      if (!place) return 'unknown';
      return writeResume(localStorage, { place, timeOfDay: loadUserSettings(localStorage).timeOfDay }) ? null : 'storage';
    };
    start().catch((): Trouble => 'unreachable').then((problem) => {
      if (controller.signal.aborted) return;
      if (problem) setTrouble(problem);
      else open(address);
    });
    return () => controller.abort();
  }, [link, address, open, tries]);

  const name = link.kind === 'place' ? link.name : null;
  const waiting = name ? `Finding ${name}` : link.kind === 'me' ? 'Finding where you are' : 'Starting the speed test';
  const said: Record<Trouble, string> = {
    unknown: `No place called ${name} was found.`,
    unreachable: `Could not look up ${name} just now.`,
    denied: 'The browser may not tell the game where you are. Allow location for this site, then try again.',
    unavailable: 'Your device could not say where you are just now.',
    storage: 'The browser refused to store where to start.',
  };
  return (
    <main className="start-link">
      {trouble === null ? <p role="status">{waiting}</p> : (
        <>
          <p role="alert">
            {said[trouble]}
          </p>
          <div className="start-link-actions">
            {trouble !== 'unknown' && trouble !== 'storage' ? (
              <button type="button" onClick={() => { setTrouble(null); setTries((count) => count + 1); }}>Try again</button>
            ) : null}
            <a href={address}>To the title screen</a>
          </div>
        </>
      )}
      {name ? (
        <small>
          Search by <a href="https://nominatim.org" target="_blank" rel="noreferrer">Nominatim</a>
          {', © '}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>
        </small>
      ) : null}
    </main>
  );
}

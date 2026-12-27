import { useEffect, useState } from 'react';
import { lookUpPlace } from '@/game/placeLookup';
import { writeResume } from '@/game/saveGame';
import { prepareSpeedTestRun } from '@/game/speedTestRun';
import { addressAfter, type StartLink } from '@/game/startLink';
import { loadUserSettings } from '@/game/userSettings';
import './start-link.css';

type Trouble = 'unknown' | 'unreachable' | 'storage';

/** On to the game's own address, in a new page. */
function openGame(address: string): void {
  window.history.replaceState(null, '', address);
  window.location.reload();
}

/**
 * What a link to a place or to the speed test opens on (game/startLink.ts), instead of the
 * game: either is started by leaving a resume and reloading, as a far jump is, since the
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
      const place = await lookUpPlace(link.name, controller.signal);
      if (controller.signal.aborted) return null;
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
  return (
    <main className="start-link">
      {trouble === null ? <p role="status">{name ? `Finding ${name}` : 'Starting the speed test'}</p> : (
        <>
          <p role="alert">
            {trouble === 'unknown' ? `No place called ${name} was found.`
              : trouble === 'unreachable' ? `Could not look up ${name} just now.`
                : 'The browser refused to store where to start.'}
          </p>
          <div className="start-link-actions">
            {trouble === 'unreachable' ? (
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

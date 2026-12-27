import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import '@/ui/styles/index.css';
import '@/ui/styles/top-hud.css';
import { bootPlace, startFirstArea } from '@/game/firstArea';
import { resetForNewGameLink } from '@/game/resetGame';
import { addressAfter, readStartLink } from '@/game/startLink';
import { AT_HOME } from '@/game/worldOrigin';
import { StartLinkPage } from '@/ui/components/StartLinkPage';
import { registerServiceWorker } from './registerServiceWorker';

registerServiceWorker();
const link = readStartLink(window.location.pathname);
const root = createRoot(document.getElementById('root')!);

if (link && link.kind !== 'new') {
  root.render(<StrictMode><StartLinkPage link={link} /></StrictMode>);
} else {
  // Before the app, which reads all of it as it mounts.
  if (link) resetForNewGameLink(localStorage);
  if (link && !AT_HOME) {
    // A far jump that never arrived had left its resume, and this page its origin there,
    // where the bus does not run. The resume is gone now; the link is still in the address.
    window.location.reload();
  } else {
    if (link) window.history.replaceState(null, '', addressAfter(link, window.location.search));
    startFirstArea(bootPlace());
    root.render(<StrictMode><App newGame={link !== null} /></StrictMode>);
  }
}

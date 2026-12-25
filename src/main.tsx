import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import '@/ui/styles/index.css';
import '@/ui/styles/top-hud.css';
import { bootPlace, startFirstArea } from '@/game/firstArea';
import { registerServiceWorker } from './registerServiceWorker';

registerServiceWorker();
startFirstArea(bootPlace());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

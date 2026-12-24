import { INSPECTION_AIM_HEIGHT } from '@/game/inspectionAim';
import type { InspectionHit } from '@/game/terminalVelocityRuntime';

import './world-inspector.css';

/** The world inspector's reading: a card beside the view, never over what is aimed at. */
export function WorldInspectorPanel({
  hit,
  touchMode,
  aimed,
  onRelease,
  onClose,
}: {
  hit: InspectionHit | null;
  touchMode: boolean;
  /** Reading at the ring, rather than under a mouse. */
  aimed: boolean;
  onRelease: () => void;
  onClose: () => void;
}) {
  const press = touchMode ? 'Tap' : 'Click';
  const raw = hit ? Object.entries(hit.properties) : [];
  return (
    <>
      {aimed && !hit?.held ? <div className="world-inspector-crosshair" style={{ top: `${INSPECTION_AIM_HEIGHT * 100}%` }} aria-hidden="true" /> : null}
      <aside className={hit?.held ? 'world-inspector is-held' : 'world-inspector'} aria-label="Rendered world inspector">
        <header>
          <span>{hit?.held ? 'Holding' : 'Inspector'}</span>
          {hit ? <span className="world-inspector-distance">{hit.distanceMeters} m away</span> : null}
          <button type="button" className="world-inspector-close" aria-label="Close inspector" onClick={onClose}>✕</button>
        </header>
        {!hit ? (
          <p>{aimed ? 'Aim at something to see what it is.' : 'Point at something to see what it is.'}</p>
        ) : (
          <>
            {/* The name alone is announced: the distance changes with every step. */}
            <div aria-live="polite">
              <h2>{hit.details.title}</h2>
              {hit.details.subtitle ? <p className="world-inspector-subtitle">{hit.details.subtitle}</p> : null}
            </div>
            {hit.details.facts.length ? (
              <dl>
                {hit.details.facts.map(({ label, value }) => (
                  <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
                ))}
              </dl>
            ) : null}
            <footer>
              <details>
                <summary>Map data</summary>
                <dl>
                  <div><dt>id</dt><dd>{hit.id}</dd></div>
                  <div><dt>source</dt><dd>{hit.source === 'runtime' ? 'the game' : 'the map'}</dd></div>
                  {raw.map(([key, value]) => (
                    <div key={key}><dt>{key.replaceAll('_', ' ')}</dt><dd>{String(value)}</dd></div>
                  ))}
                </dl>
              </details>
              {hit.held
                ? <button type="button" className="world-inspector-release" onClick={onRelease}>Let go</button>
                : <p className="world-inspector-hint">{press} to hold on to it.</p>}
            </footer>
          </>
        )}
      </aside>
    </>
  );
}

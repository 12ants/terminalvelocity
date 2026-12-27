import { useRef, type ReactNode } from 'react';
import { CAMERA_LABELS, CAMERA_MODES } from '@/game/camera/cameraModes';
import {
  CAMERA_SETTING_BOUNDS, DEFAULT_CAMERA_SETTINGS, isDefaultCameraSettings, type CameraSettings,
} from '@/game/camera/cameraSettings';
import { formatClock } from '@/game/formatClock';
import type { CameraMode } from '@/game/terminalVelocityRuntime';
import type { UserSettings } from '@/game/userSettings';
import { QUICK_MENU_ENTRIES, withQuickMenuEntry } from '@/game/quickMenu';
import {
  applyQualityPreset, GRASS_AVAILABLE, matchesQualityPreset, type RenderOptions, type RenderQuality,
} from '@/world/render/renderOptions';
import type { WeatherChoice } from '@/world/render/weather';
import { ChoiceRow, type Choice } from '@/ui/components/ChoiceRow';
import { GraphicsOptions } from '@/ui/components/GraphicsOptions';
import { Icon, type IconName } from '@/ui/components/Icon';
import { ImpactBars } from '@/ui/components/ImpactBars';
import { LookOptions } from '@/ui/components/LookOptions';
import { SettingRow } from '@/ui/components/SettingRow';
import { WorldOptions } from '@/ui/components/WorldOptions';
import { useDialogFocus } from '@/ui/hooks/useDialogFocus';
import type { HudRegion, HudVisibility } from '@/ui/hooks/useHudVisibility';
import type { SettingId } from '@/ui/settingInfo';
import './settings-panel.css';

export type SettingsTab = 'game' | 'screen' | 'camera' | 'graphics' | 'look' | 'world';

const TABS: ReadonlyArray<{ id: SettingsTab; label: string; icon: IconName }> = [
  { id: 'game', label: 'Game', icon: 'settings' },
  { id: 'screen', label: 'Screen', icon: 'eye' },
  { id: 'camera', label: 'Camera', icon: 'camera' },
  { id: 'graphics', label: 'Graphics', icon: 'gauge' },
  { id: 'look', label: 'Look', icon: 'sun' },
  { id: 'world', label: 'World', icon: 'map' },
];

/** The tabs whose settings cost speed, where the bars need explaining. */
const COSTLY_TABS: ReadonlySet<SettingsTab> = new Set<SettingsTab>(['graphics', 'look', 'world']);

/** Each HUD region named for what is in it. */
const REGIONS: ReadonlyArray<{ key: HudRegion; label: string; info: SettingId }> = [
  { key: 'status', label: 'Speed & clock', info: 'hudStatus' },
  { key: 'context', label: 'Places & speech', info: 'hudContext' },
  { key: 'controls', label: 'Controls', info: 'hudControls' },
];

const QUALITIES: ReadonlyArray<{ value: RenderQuality; label: string }> = [
  { value: 'performance', label: 'Performance' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'high', label: 'High' },
];

// Quality tier, camera mode, time of day and what the world is generated from are the
// player surface — visible on every load. Physics wireframe, the performance monitor and
// game log, per-surface toggles and the terrain sliders are developer tools and only
// render in dev mode (see devMode.ts).
const QUALITY_OPTIONS: ReadonlyArray<{
  key: keyof Pick<RenderOptions, 'retro' | 'cinematicMaterials' | 'streetLights' | 'facadeDetails' | 'groundPatterns' | 'grass'>;
  label: string;
}> = [
  { key: 'retro', label: 'PS2 look' },
  { key: 'cinematicMaterials', label: 'Cinematic materials' },
  { key: 'streetLights', label: 'Street lights' },
  { key: 'facadeDetails', label: 'Facade details' },
  { key: 'groundPatterns', label: 'Ground patterns' },
  // Switched off for now (GRASS_AVAILABLE): no switch for what cannot be had.
  ...(GRASS_AVAILABLE ? [{ key: 'grass' as const, label: 'Grass' }] : []),
];

const WEATHER_CHOICES: Choice<WeatherChoice>[] = [
  { value: 'changing', label: 'Changing' }, { value: 'clear', label: 'Clear' }, { value: 'fair', label: 'Fair' },
  { value: 'cloudy', label: 'Cloudy' }, { value: 'mist', label: 'Mist' }, { value: 'overcast', label: 'Overcast' },
  { value: 'rain', label: 'Rain' }, { value: 'clearing', label: 'After rain' },
];

type CameraDial = 'distance' | 'pitch' | 'responsiveness' | 'fov' | 'speedEffects';

/** One dial per row, each a transform on whichever body rig is active — see
 * cameraSettings.ts for why these are relative rather than absolute metres. Each input
 * spreads its own bounds, so a slider cannot offer a value normalizeCameraSettings would
 * clamp away. */
const CAMERA_DIALS: ReadonlyArray<{
  key: CameraDial; label: string; name: string; info: SettingId; format: (value: number) => string;
}> = [
  { key: 'distance', label: 'Distance', name: 'Camera distance', info: 'cameraDistance', format: (value) => `${value.toFixed(2)}x` },
  { key: 'pitch', label: 'Pitch', name: 'Camera pitch', info: 'cameraPitch', format: (value) => `${value > 0 ? '+' : ''}${value}°` },
  { key: 'responsiveness', label: 'Response', name: 'Camera responsiveness', info: 'cameraResponse', format: (value) => `${Math.round(value * 100)}%` },
  { key: 'fov', label: 'Field of view', name: 'Camera field of view', info: 'cameraFov', format: (value) => `${value}°` },
  { key: 'speedEffects', label: 'Speed effects', name: 'Camera speed effects', info: 'cameraSpeedEffects', format: (value) => `${Math.round(value * 100)}%` },
];

function SwitchRow({ info, label, name = label, hint, checked, onToggle }: {
  info: SettingId;
  label: string;
  /** The accessible name, where it says more than the visible words. */
  name?: string;
  hint?: string;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <SettingRow info={info} label={label}>
      <div className={hint ? 'render-option auto-quality' : 'render-option'}>
        <span>{label}{hint ? <small>{hint}</small> : null}</span>
        <button type="button" role="switch" aria-label={name} aria-checked={checked} onClick={onToggle}>
          {checked ? 'On' : 'Off'}
        </button>
      </div>
    </SettingRow>
  );
}

function Section({ icon, title, children }: { icon: IconName; title: string; children: ReactNode }) {
  return (
    <>
      <h3 className="render-section-title"><Icon name={icon} size={12} />{title}</h3>
      <div className="settings-rows">{children}</div>
    </>
  );
}

interface SettingsPanelProps {
  /** Held by App, so the panel opens again on the tab it was left at. */
  tab: SettingsTab;
  onTab: (tab: SettingsTab) => void;
  settings: UserSettings;
  onSettings: (patch: Partial<UserSettings>) => void;
  onToggleEnemies: () => void;
  visibility: HudVisibility;
  onRegion: (region: HudRegion, visible: boolean) => void;
  cameraMode: CameraMode;
  onCameraMode: (mode: CameraMode) => void;
  onCamera: (patch: Partial<CameraSettings>) => void;
  renderOptions: RenderOptions;
  onRenderOptions: (next: RenderOptions) => void;
  devMode: boolean;
  onToggleDevMode: () => void;
  /** What the world is built from and how far it has got, shown in dev mode. */
  worldSource: string;
  worldPhase: string;
  /** Whether the phone has been found; until then its buttons are not offered. */
  hasPhone: boolean;
  onReset: () => void;
  onRestart: () => void;
  /** Records a minute of play and reports how fast it ran (SpeedTest.tsx). Absent, with the
   * automatic one, on the title screen, where there is no play to measure. */
  onSpeedTest?: () => void;
  /** Reloads into a speed test that drives itself (AutoSpeedTest.tsx). */
  onAutoSpeedTest?: () => void;
  onClose: () => void;
}

/**
 * The settings, a tab for each thing they are about, so any one of them is a tab and a short
 * scroll away. A panel beside the game, which is played on while it is up: what a setting
 * does to the picture is seen as it is changed.
 */
export function SettingsPanel(props: SettingsPanelProps) {
  const { tab, settings, renderOptions } = props;
  const panelRef = useRef<HTMLElement>(null);
  useDialogFocus(panelRef, props.onClose);

  const body: Record<SettingsTab, () => ReactNode> = {
    game: () => (
      <>
        <Section icon="settings" title="Play">
          <SwitchRow info="soundEffects" label="Sound effects" checked={settings.soundEffects}
            onToggle={() => props.onSettings({ soundEffects: !settings.soundEffects })} />
          <SwitchRow info="enemies" label="Enemies" checked={settings.enemies} onToggle={props.onToggleEnemies} />
        </Section>
        <Section icon="sun" title="Sky">
          <SwitchRow info="autoTimeOfDay" label="Cycle time of day" name="Cycle time of day automatically" checked={settings.autoTimeOfDay}
            onToggle={() => props.onSettings({ autoTimeOfDay: !settings.autoTimeOfDay })} />
          <ChoiceRow info="weather" label="Weather" hint="changing makes every day different" choices={WEATHER_CHOICES} columns={4}
            value={settings.weather} onPick={(weather) => props.onSettings({ weather })} />
          <SettingRow info="timeOfDay" label="Time of day">
            <label className="render-slider">
              <span>Time</span>
              {/* Setting the hour stops the clock there, as the slider on the screen does. */}
              <input type="range" aria-label="Set time of day" min={0} max={24} step={0.25} value={settings.timeOfDay}
                onChange={(event) => props.onSettings({ timeOfDay: Number(event.target.value), autoTimeOfDay: false })} />
              <output>{formatClock(settings.timeOfDay)}</output>
            </label>
          </SettingRow>
        </Section>
        <Section icon="code" title="Advanced">
          <SwitchRow info="devMode" label="Developer mode" checked={props.devMode} onToggle={props.onToggleDevMode} />
          <div className="render-option">
            <span>Restart the game</span>
            <button type="button" aria-label="Restart the game" onClick={props.onRestart}>Restart</button>
          </div>
          <div className="render-option">
            <span>Reset all settings and restart</span>
            <button type="button" aria-label="Reset all settings and restart" onClick={props.onReset}>Reset</button>
          </div>
        </Section>
      </>
    ),
    screen: () => (
      <>
        <Section icon="eye" title="Always on screen">
          {REGIONS.map(({ key, label, info }) => (
            <SwitchRow key={key} info={info} label={label} checked={props.visibility[key]}
              onToggle={() => props.onRegion(key, !props.visibility[key])} />
          ))}
          <SwitchRow info="showFrameRate" label="Frame rate" name="Show frame rate" checked={settings.showFrameRate}
            onToggle={() => props.onSettings({ showFrameRate: !settings.showFrameRate })} />
        </Section>
        <p className="settings-note is-keys"><kbd>Z</kbd> hides or brings back everything but the buttons below.</p>
        <Section icon="grid" title="Buttons under the menu">
          {QUICK_MENU_ENTRIES.filter((entry) => !entry.needsPhone || props.hasPhone).map(({ id, label, when }) => {
            const shown = settings.quickMenu.includes(id);
            return (
              <div key={id} className="render-option">
                <span>{label}{when ? `, ${when}` : ''}</span>
                <button type="button" role="switch" aria-label={`${label} button`} aria-checked={shown}
                  onClick={() => props.onSettings({ quickMenu: withQuickMenuEntry(settings.quickMenu, id, !shown) })}>
                  {shown ? 'On' : 'Off'}
                </button>
              </div>
            );
          })}
        </Section>
        <Section icon="pin" title="Now and then">
          <SwitchRow info="showNearby" label="Nearby areas & POIs" name="Show nearby information" checked={settings.showNearby}
            onToggle={() => props.onSettings({ showNearby: !settings.showNearby })} />
          <SwitchRow info="showSmsToast" label="SMS & message toasts" name="Show SMS and message toasts" checked={settings.showSmsToast}
            onToggle={() => props.onSettings({ showSmsToast: !settings.showSmsToast })} />
        </Section>
      </>
    ),
    camera: () => (
      <Section icon="camera" title="Camera">
        <SettingRow info="cameraMode" label="Camera mode">
          <div className="camera-switch" role="group" aria-label="Camera mode">
            {CAMERA_MODES.map((value) => (
              <button key={value} type="button" aria-pressed={props.cameraMode === value} onClick={() => props.onCameraMode(value)}>
                {CAMERA_LABELS[value]}
              </button>
            ))}
          </div>
        </SettingRow>
        {CAMERA_DIALS.map(({ key, label, name, info, format }) => (
          <SettingRow key={key} info={info} label={label}>
            <label className="render-slider">
              <span>{label}</span>
              <input type="range" aria-label={name} {...CAMERA_SETTING_BOUNDS[key]} value={settings.camera[key]}
                onChange={(event) => props.onCamera({ [key]: Number(event.target.value) })} />
              <output>{format(settings.camera[key])}</output>
            </label>
          </SettingRow>
        ))}
        <div className="render-option">
          <span>Camera defaults</span>
          <button type="button" aria-label="Reset camera settings" disabled={isDefaultCameraSettings(settings.camera)}
            onClick={() => props.onCamera(DEFAULT_CAMERA_SETTINGS)}>
            Reset
          </button>
        </div>
      </Section>
    ),
    graphics: () => (
      <>
        <Section icon="gauge" title="Quality">
          <SwitchRow info="autoQuality" label="Automatic quality" checked={renderOptions.autoQuality}
            hint="lowers the detail below while the game runs slowly, and raises it again"
            onToggle={() => props.onRenderOptions({ ...renderOptions, autoQuality: !renderOptions.autoQuality })} />
          <SwitchRow info="steadyFrames" label="Steady frame rate" checked={renderOptions.steadyFrames}
            hint="an even 30 or 20 a second when the device cannot keep up with the screen"
            onToggle={() => props.onRenderOptions({ ...renderOptions, steadyFrames: !renderOptions.steadyFrames })} />
          {/* A tier is a preset: pressing one sets every option below it, and changing one
              afterwards shows Custom, which is a state rather than a button to press. */}
          <SettingRow info="quality" label="Render quality">
            <div className="quality-switch" role="group" aria-label="Render quality">
              {QUALITIES.map(({ value, label }) => (
                <button key={value} type="button" aria-pressed={renderOptions.quality === value && matchesQualityPreset(renderOptions)}
                  onClick={() => props.onRenderOptions(applyQualityPreset(renderOptions, value))}>
                  {label}
                </button>
              ))}
              <button type="button" disabled aria-pressed={!matchesQualityPreset(renderOptions)}>Custom</button>
            </div>
          </SettingRow>
          {QUALITY_OPTIONS.map(({ key, label }) => (
            <SwitchRow key={key} info={key} label={label} checked={renderOptions[key]}
              onToggle={() => props.onRenderOptions({ ...renderOptions, [key]: !renderOptions[key] })} />
          ))}
        </Section>
        <Section icon="grid" title="Detail">
          <GraphicsOptions renderOptions={renderOptions} onUpdate={props.onRenderOptions} />
        </Section>
        {props.onSpeedTest && props.onAutoSpeedTest ? (
          <Section icon="gauge" title="Speed test">
            <div className="render-option auto-quality">
              <span>Speed test<small>measures a minute of your own play</small></span>
              <button type="button" aria-label="Start the speed test" onClick={props.onSpeedTest}>Start</button>
            </div>
            <div className="render-option auto-quality">
              <span>Automatic speed test<small>drives by itself for some minutes, posts what it measured and brings you back here</small></span>
              <button type="button" aria-label="Start the automatic speed test" onClick={props.onAutoSpeedTest}>Start</button>
            </div>
          </Section>
        ) : null}
      </>
    ),
    look: () => (
      <Section icon="sun" title="Look">
        <LookOptions renderOptions={renderOptions} onUpdate={props.onRenderOptions} />
      </Section>
    ),
    world: () => (
      <>
        <Section icon="map" title="World">
          <WorldOptions renderOptions={renderOptions} onUpdate={props.onRenderOptions} />
        </Section>
        {props.devMode ? (
          <dl className="pipeline-list">
            <div><dt>Map stack</dt><dd>MapLibre / OSM, Mapterhorn elevation</dd></div>
            <div><dt>World state</dt><dd>{props.worldPhase}</dd></div>
            <div><dt>Active source</dt><dd>{props.worldSource}</dd></div>
          </dl>
        ) : null}
        <p className="world-panel-credit">
          Live OpenStreetMap data via MapLibre vector tiles, decoded into one local world
          that Three.js renders. Ground elevation © Mapterhorn and its sources
          (mapterhorn.com/attribution).
        </p>
      </>
    ),
  };

  return (
    <section ref={panelRef} className="world-panel" data-game-panel role="dialog" aria-label="World settings panel" tabIndex={-1}>
      <div className="panel-top">
        <div className="panel-heading">
          <h2>Settings</h2>
          <button type="button" onClick={props.onClose} aria-label="Close world settings"><Icon name="close" size={18} /></button>
        </div>
        <div className="settings-tabs" role="group" aria-label="Settings sections">
          {TABS.map(({ id, label, icon }) => (
            <button key={id} type="button" aria-pressed={tab === id}
              onClick={(event) => {
                // Each tab starts at its top, not where the one before it was scrolled to.
                const panel = event.currentTarget.closest('.world-panel');
                if (panel) panel.scrollTop = 0;
                props.onTab(id);
              }}>
              <Icon name={icon} size={15} />
              {label}
            </button>
          ))}
        </div>
      </div>
      {body[tab]()}
      {COSTLY_TABS.has(tab) ? (
        <p className="setting-legend">
          <span><ImpactBars impact="low" />small</span>
          <span><ImpactBars impact="medium" />medium</span>
          <span><ImpactBars impact="high" />large</span>
          <small>How much a setting affects the speed of the game. Press the symbol beside one to read more. The figures come from a test computer, so your device will differ.</small>
        </p>
      ) : null}
    </section>
  );
}

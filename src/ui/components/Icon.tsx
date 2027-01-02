/**
 * The HUD's symbols: one line-drawn set on a 24px grid, stroked in currentColor so every
 * button colours its own. Inline rather than an icon font or sprite sheet: a dozen paths
 * are smaller than either, and they arrive with the bundle instead of popping in after it.
 *
 * Always decorative. The button carrying an icon names itself (aria-label or its text), so
 * the svg is hidden from the accessibility tree rather than read out as "image".
 */
const PATHS = {
  fullscreen: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  'fullscreen-exit': 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5',
  // A sun coming up over the horizon, for waking up.
  settings: 'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM19.4 13.5l1.6 1.2-2 3.4-1.9-.7a7.5 7.5 0 0 1-2.1 1.2L14.6 21h-4l-.4-2.4a7.5 7.5 0 0 1-2.1-1.2l-1.9.7-2-3.4 1.6-1.2a7.6 7.6 0 0 1 0-3l-1.6-1.2 2-3.4 1.9.7a7.5 7.5 0 0 1 2.1-1.2L10.6 3h4l.4 2.4a7.5 7.5 0 0 1 2.1 1.2l1.9-.7 2 3.4-1.6 1.2a7.6 7.6 0 0 1 0 3z',
  map: 'M9 4 3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5L9 4zM9 4v13.5M15 6.5V20',
  bus: 'M6 17V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v11M6 17h12M6 11h12M8.5 20v-3M15.5 20v-3M8.5 14.2h.01M15.5 14.2h.01',
  dice: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM8.5 8.5h.01M15.5 8.5h.01M12 12h.01M8.5 15.5h.01M15.5 15.5h.01',
  car: 'M4 16v-3.5L6 8a2 2 0 0 1 1.8-1h8.4A2 2 0 0 1 18 8l2 4.5V16M3 16h18v2H3zM7.5 12.5h.01M16.5 12.5h.01M4.5 12.5h15',
  inspect: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.2 15.2 20 20',
  phone: 'M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM10 6h4v5h-4zM10 14h.01M12 14h.01M14 14h.01M10 17h.01M12 17h.01M14 17h.01',
  code: 'M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14',
  close: 'M6 6l12 12M18 6 6 18',
  eye: 'M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12zM12 14.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6z',
  // An open door with an arrow leaving through it: getting off.
  'door-out': 'M13 4H6v16h7M13 4l5 2v12l-5 2zM3 12h7M7.5 9.5 10 12l-2.5 2.5',
  // An arrow going in through the same door: getting in.
  'door-in': 'M11 4h7v16h-7M11 4 6 6v12l5 2zM21 12h-7M16.5 9.5 14 12l2.5 2.5',
  camera: 'M4 8h3l2-2.5h6L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zM12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  blob: 'M12 4c4.4 0 7 3.6 7 7.6 0 4.6-3.2 8.4-7 8.4s-7-3.8-7-8.4C5 7.6 7.6 4 12 4zM9.5 11h.01M14.5 11h.01',
  sliders: 'M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4',
  play: 'M8 5.5v13l10.5-6.5z',
  pause: 'M8 5v14M16 5v14',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4',
  cloud: 'M7 18.5a4 4 0 0 1-.4-8 5.5 5.5 0 0 1 10.6-1.2A4.6 4.6 0 0 1 17 18.5z',
  'cloud-sun': 'M8.5 20a3.4 3.4 0 0 1-.3-6.8 4.6 4.6 0 0 1 8.9-1A3.9 3.9 0 0 1 17 20zM4.7 11.6a4 4 0 0 1 6.5-4.3M8 2v1.8M2 8h1.8M3.8 3.8 5 5M12.2 3.8 11 5',
  overcast: 'M6 20a3.5 3.5 0 0 1-.3-7 4.8 4.8 0 0 1 9.3-1A4 4 0 0 1 15 20zM9.5 6.2a4.4 4.4 0 0 1 8.2 1.3 3.7 3.7 0 0 1 1.3 7',
  rain: 'M7 14.5a4 4 0 0 1-.4-8 5.5 5.5 0 0 1 10.6-1.2 4.6 4.6 0 0 1-.2 9.2zM8 18l-1 3M12.5 18l-1 3M17 18l-1 3',
  mist: 'M4 7h12M19 7h1M4 12h3M10 12h10M4 17h9M16 17h4',
  // Two arrows going round: weather that comes and goes.
  cycle: 'M4 11a8 8 0 0 1 14-4.3L20 9M20 4v5h-5M20 13a8 8 0 0 1-14 4.3L4 15M4 20v-5h5',
  // Low sun over the horizon.
  horizon: 'M2.5 18h19M6.5 18a5.5 5.5 0 0 1 11 0M12 6v2.5M4.2 10.2 6 12M19.8 10.2 18 12M8 21.5h8',
  rainbow: 'M3 18a9 9 0 0 1 18 0M6.5 18a5.5 5.5 0 0 1 11 0M10 18a2 2 0 0 1 4 0',
  moon: 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z',
  gauge: 'M4.5 17a8.5 8.5 0 1 1 15 0M12 13l4-4.5',
  keyboard: 'M3 6h18a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10',
  skull: 'M12 3a8 8 0 0 0-8 8c0 2.6 1.2 4.6 3 5.9V20h10v-3.1c1.8-1.3 3-3.3 3-5.9a8 8 0 0 0-8-8zM9 12.5a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4zM15 12.5a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4zM10.5 20v-2.5M13.5 20v-2.5',
  pin: 'M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11zM12 12.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4z',
  grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  menu: 'M4 7h16M4 12h16M4 17h16',
  music: 'M9 18V5.5l11-2V16M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  chevron: 'M9 6l6 6-6 6',
  restart: 'M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5',
  save: 'M5 4h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM8 4v5h7V4M8 20v-6h8v6',
  // A speech bubble: talking to someone.
  talk: 'M4 5h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-8l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 10.5h.01M12 10.5h.01M16 10.5h.01',
  player: 'M12 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM5 20a7 7 0 0 1 14 0',
  // Two people, one behind the other: the multiplayer room.
  players: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20a6 6 0 0 1 12 0M15.5 5.2a3 3 0 0 1 0 5.6M17 14.3A6 6 0 0 1 21 20',
  // A helicopter side on: the rotor, its mast, the cabin and the skids.
  helicopter: 'M3 5h18M12 5v3M6.5 13a5.5 4.5 0 0 1 11 0 5.5 4.5 0 0 1-11 0zM17.5 12H21M8 20h8M10 17.5V20M14 17.5V20',
  backpack: 'M7 8V6a5 5 0 0 1 10 0v2M5 8h14a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9a1 1 0 0 1 1-1zM9 13h6',
  building: 'M4 21V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v16M14 10h5a1 1 0 0 1 1 1v10M2 21h20M7.5 8h2M7.5 12h2M7.5 16h2M16.5 14h1M16.5 17h1',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5.5M12 7.5h.01',
  flashlight: 'M7 3h10v4l-2.5 4v9a1 1 0 0 1-1 1h-3a1 1 0 0 1-1-1v-9L7 7zM7 7h10M12 13.5v2',
  // A lamp from the side, its beam going left, as on a dashboard.
  headlights: 'M13 5h1.5a7 7 0 0 1 0 14H13a22 22 0 0 0 0-14zM9 6.5 3 8M9.5 12H3M9 17.5 3 16',
  grass: 'M12 21c0-6 0-10 0-15M12 21c-1-5-3-9-7-11M12 21c1-5 3-9 7-11M4 21h16',
  // The arrow a map draws where its reader is.
  locate: 'M20.5 3.5 3.5 10.8l7.2 2.5 2.5 7.2z',
  // A list with its first line done.
  objectives: 'M3.5 6.5 5 8l3-3.5M11.5 6.5H20M4 13h3v3H4zM11.5 14.5H20M11.5 20.5H20M4 20.5h3',
  // A handheld with an aerial, and an arrow on its screen.
  satnav: 'M6 6h12a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM7.5 6V2.5M12 9l3 6-3-1.5L9 15zM9 18h6',
  gps: 'M12 2v3M12 19v3M2 12h3M19 12h3M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 12h.01',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      className={className ? `hud-icon ${className}` : 'hud-icon'}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

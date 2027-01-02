import type { PostEffects } from '@/world/render/colorGrade';

/** How much a setting changes how fast the game runs, between its cheapest and its dearest
 * choice. High is half as long again to draw a frame or more, medium a tenth or more (or a
 * fifth on building the city), low less than that, none nothing. */
export type Impact = 'none' | 'low' | 'medium' | 'high';

export const IMPACT_LABELS: Readonly<Record<Impact, string>> = {
  none: 'None', low: 'Small', medium: 'Medium', high: 'Large',
};

interface SettingInfo {
  impact: Impact;
  /** What the setting does, for someone who has never met the word. */
  what: string;
  /** What it does to the speed, and when. */
  cost: string;
}

/**
 * What the info symbol beside each setting says. The figures were measured on 2026-12-23
 * (docs/logs/2026-12-24-what-each-setting-costs.md): one setting changed at a time from the
 * defaults, at a phone's screen size, drawn by a processor in place of a graphics chip. They
 * rank the settings; a phone's own shares differ, which the panel's legend says. Whatever
 * was not measured says so. Measure again before changing a figure.
 */
export const SETTING_INFO = {
  cameraMode: {
    impact: 'low',
    what: 'Where you see the game from: behind, from inside, from above and so on.',
    cost: 'What counts is how much of the city is in view. Not measured on its own.',
  },
  cameraDistance: {
    impact: 'none',
    what: 'How far behind you the camera sits.',
    cost: 'The same city is drawn from a few steps nearer or further away.',
  },
  cameraPitch: {
    impact: 'none',
    what: 'Tilts the camera to look from higher up or lower down.',
    cost: 'Looking down shows less of the city, but too little less to count on.',
  },
  cameraResponse: {
    impact: 'none',
    what: 'How tightly the camera follows you: low glides after, high sticks to every move.',
    cost: 'It only changes how the camera moves. A tight camera can make a low frame rate look more jerky.',
  },
  cameraFov: {
    impact: 'low',
    what: 'How wide the lens is. Wide feels faster and shows more to the sides.',
    cost: 'A narrower lens leaves more of the city outside the picture, so there is less to draw. Not measured.',
  },
  cameraSpeedEffects: {
    impact: 'none',
    what: 'The lens widening and shaking as you go fast. Turn it down if it makes you queasy.',
    cost: 'It only moves the camera.',
  },
  autoTimeOfDay: {
    impact: 'low',
    what: 'Lets the day pass by itself instead of standing still.',
    cost: 'The light and the shadows are worked out again as the sun moves. Not measured.',
  },
  weather: {
    impact: 'low',
    what: 'Changing lets clear sky, clouds, mist and rain come and go, and gives each day its own length and sunset. Rain soaks streets, walls and cars for a while, and makes the road slippery. Pick one to keep it.',
    cost: 'Rain adds a little to draw, and wet streets made a night frame about 4% slower when tested without a graphics chip. Mist can make the game a bit faster, since less of the city shows.',
  },
  timeOfDay: {
    impact: 'high',
    what: 'What the clock shows in the game. Setting it stops the clock there.',
    cost: 'Night took about twice as long to draw as day, because of the street lamps, headlights and lit windows. Automatic quality takes some of those lights away when the game runs slowly.',
  },
  showNearby: {
    impact: 'none',
    what: 'Name tags that hover over the places near you, with what each one is and how far away. They show while the HUD is on.',
    cost: 'At most three small tags over the picture.',
  },
  showFrameRate: {
    impact: 'none',
    what: 'Shows how many pictures a second the game draws, and how far automatic quality has lowered the detail. 60 is smooth, under 20 is jerky.',
    cost: 'Use it to see what the other settings do on your own device.',
  },
  showSmsToast: {
    impact: 'none',
    what: 'Shows new messages in the middle of the screen as they arrive.',
    cost: 'It is a little text over the picture.',
  },
  autoQuality: {
    impact: 'high',
    what: 'Watches the frame rate, and while it is too low draws simpler shadows and night lights and less detail far away, down to 35%. It never lowers the resolution. On aims for a smooth game. When slow waits until it is under about 20 pictures a second. Off never lowers anything.',
    cost: 'The best help a slow device has. With Off, everything is drawn as you chose it, however slow that is. It starts at When slow.',
  },
  steadyFrames: {
    impact: 'low',
    what: 'When the device cannot keep up with the screen, shows every picture for equally long, at 30 or 20 a second, instead of some for twice as long as others. It goes back up by itself.',
    cost: 'It costs nothing. The frame rate reads lower but holds still. It does nothing while automatic quality is On.',
  },
  quality: {
    impact: 'high',
    what: 'Sets most of the graphics settings below in one press. Custom means you have changed one since.',
    cost: 'Against Balanced, Performance took about a third less time to draw and High about four times as long. Much of what High costs is its MSAA antialiasing.',
  },
  retro: {
    impact: 'high',
    what: 'Draws the game like a PlayStation 2: a small picture blown up with hard pixels, fewer colours and thicker fog.',
    cost: 'It is what keeps the game fast. Without it a picture took about six times as long to draw at a phone’s screen size, because there are so many more pixels.',
  },
  cinematicMaterials: {
    impact: 'low',
    what: 'Ripples on the water and richer street lamps.',
    cost: 'Off saved about 7% by day and nothing by night on a city street.',
  },
  streetLights: {
    impact: 'low',
    what: 'The lamp posts along the streets, and their light at night.',
    cost: 'Off made no difference we could measure by night, and leaves the streets dark.',
  },
  facadeDetails: {
    impact: 'low',
    what: 'Balconies, awnings and things on the roofs of the buildings close to you.',
    cost: 'Off saved less than we could measure.',
  },
  groundPatterns: {
    impact: 'medium',
    what: 'Paving, mown stripes and patches on the ground. Off, a lawn is one flat green.',
    cost: 'Off saved about a sixth by day and little by night.',
  },
  grass: {
    impact: 'medium',
    what: 'A field of tall grass round you while you walk, with the wind rolling through it.',
    cost: 'In an open park a frame took about a quarter longer without a graphics chip, on a street nothing. Half the area costs about half, a quarter of it a fifth.',
  },
  grassOrigin: {
    impact: 'none',
    what: 'Whether the grass stands round you or round the camera. The camera is a few metres behind you, so a small area round it is mostly out of the picture.',
    cost: 'The same grass, somewhere else.',
  },
  grassArea: {
    impact: 'medium',
    what: 'How far out the grass goes, in metres. The blades keep their size. Far out in a large area there are fewer of them, and they are broader.',
    cost: 'More of it is more to plant and to draw, up to about three times as many blades as normal.',
  },
  grassSize: {
    impact: 'none',
    what: 'The whole of it larger or smaller, the area and the blades together.',
    cost: 'As many blades are drawn at any size. Not measured on its own.',
  },
  grassHeight: {
    impact: 'none',
    what: 'How tall the blades are.',
    cost: 'The same blades, longer. Not measured on its own.',
  },
  grassDensity: {
    impact: 'low',
    what: 'How many blades stand on the same ground.',
    cost: 'As many more to draw, up to about three times as many as normal. Not measured on its own.',
  },
  grassWidth: {
    impact: 'none',
    what: 'How broad each blade is.',
    cost: 'The same blades, broader. Not measured on its own.',
  },
  grassWind: {
    impact: 'none',
    what: 'How far the wind bends the grass. At 0% it stands still.',
    cost: 'It is a number handed to the graphics chip.',
  },
  grassWindSpeed: {
    impact: 'none',
    what: 'How fast the wind goes through the grass. At 0% it stands bent as it is.',
    cost: 'It is a number handed to the graphics chip.',
  },
  grassContrast: {
    impact: 'none',
    what: 'How much the blades stand out from the ground: darker at the root, lighter at the tip. At 0% they are the ground’s own colour.',
    cost: 'It is a number handed to the graphics chip.',
  },
  lighting: {
    impact: 'medium',
    what: 'How light falls on the ground and the pavements. Full gives them a sheen, Simple is matt.',
    cost: 'Simple saved about a sixth by day and 5% by night.',
  },
  lampLight: {
    impact: 'low',
    what: 'The pools of light under the street lamps at night, worked out once and laid over the street. High has softer edges than Low.',
    cost: 'Off saved less than we could measure, and it lets the game use cheaper nights when it runs slowly. Leave it on.',
  },
  shadows: {
    impact: 'medium',
    what: 'Shadows from the sun and the moon. Baked keeps the buildings’ shadows and redraws them only when needed, Live redraws all of them for every picture. Off leaves only a small round one under you.',
    cost: 'Off saved about a tenth. It probably saves more on a phone, whose graphics chip works hard on shadows.',
  },
  shadowResolution: {
    impact: 'low',
    what: 'How sharp the shadows are and how far from you they reach.',
    cost: 'None at all while the PS2 look is on, which always uses the smallest. Without it, High took about a tenth longer than Medium.',
  },
  drawDistance: {
    impact: 'high',
    what: 'How far the city is drawn, and with it where the haze closes. Buildings come in as you drag. The furthest roads and trees follow as you travel.',
    cost: 'A shorter one saves about a sixth by day. The furthest draws many times as many buildings, and has not been measured.',
  },
  haze: {
    impact: 'medium',
    what: 'How thick the haze is. It starts at 35%. 100% hides the edge where the city stops, and the further below that, the more you see of it, unless you raise the draw distance too. At 0% there is none.',
    cost: 'What the haze hides is not drawn, so less of it draws more. Not measured on its own.',
  },
  detailDistance: {
    impact: 'medium',
    what: 'How far away trees, lamps, benches and signs are drawn in full.',
    cost: 'A long one draws many more of them, trees above all. Not measured on its own.',
  },
  facadeDistance: {
    impact: 'medium',
    what: 'How far away buildings keep their full fronts and roofs. On Medium that is as far as you can see in the PS2 look. On Near they get simpler a block or two away.',
    cost: 'Near saved less than we could measure. Far is the same as Medium while the PS2 look is on.',
  },
  distantBuildings: {
    impact: 'low',
    what: 'Whether buildings far away keep their own windows and shops, or all share a plain grid.',
    cost: 'No difference we could measure in drawing or building the city.',
  },
  groundDetail: {
    impact: 'medium',
    what: 'How finely the hills are shaped. Fine and Ultra follow the real land more closely.',
    cost: 'Fine took about a seventh longer to draw, and Ultra a fifth to a third longer, with three times as many triangles. A place also took about a third longer to load on Fine and twice as long on Ultra.',
  },
  props: {
    impact: 'low',
    what: 'Benches, bins and other things along the streets.',
    cost: 'None saved about a tenth in a park and nothing we could measure on a city street.',
  },
  artworks: {
    impact: 'low',
    what: 'Statues and sculptures where the map has them, from simple shapes to ornate ones.',
    cost: 'No difference we could measure. Only a few are ever in view.',
  },
  resolution: {
    impact: 'high',
    what: 'How many pixels the picture is drawn with before it is stretched over the screen. Fewer is blurrier. Over 100% the PS2 look gets sharper than a PS2 was. Automatic quality leaves it alone.',
    cost: 'About as many pixels as it says, both ways: at 200% there are four times as many to draw. With the PS2 look off, 50% took a third of the time of 100%.',
  },
  antialias: {
    impact: 'high',
    what: 'Smooths jagged edges. FXAA softens them afterwards, MSAA draws the edges several times over.',
    cost: 'FXAA costs next to nothing. Both kinds of MSAA took more than twice as long with the PS2 look on, which hides most of the difference anyway.',
  },
  celShaded: {
    impact: 'low',
    what: 'Light in a few hard steps, like a cartoon, on walls and roads.',
    cost: 'No difference we could measure.',
  },
  grade: {
    impact: 'low',
    what: 'A colour filter over the whole picture, as films have.',
    cost: 'Under a twelfth, too close to nothing to measure well. The filters all cost the same.',
  },
  brightness: {
    impact: 'none',
    what: 'Makes the whole picture lighter or darker.',
    cost: 'Part of a pass that is there anyway. Not measured on its own.',
  },
  contrast: {
    impact: 'none',
    what: 'How far apart the dark and the light of the picture are.',
    cost: 'Part of a pass that is there anyway. Not measured on its own.',
  },
  saturation: {
    impact: 'none',
    what: 'How strong the colours are. At 0% the picture is black and white.',
    cost: 'Part of a pass that is there anyway. Not measured on its own.',
  },
  bloom: {
    impact: 'low',
    what: 'A soft glow around lamps, neon signs and headlights.',
    cost: 'About 8% by night. Performance goes without it, and automatic quality turns it off when the game runs slowly.',
  },
  filmGrain: {
    impact: 'low',
    what: 'Fine moving noise over the picture, like old film.',
    cost: 'No difference we could measure.',
  },
  chromaticAberration: {
    impact: 'low',
    what: 'Red and blue fringes toward the edges of the picture, like a cheap lens.',
    cost: 'About 5%, close to nothing. Performance goes without it. It stays on when the game runs slowly.',
  },
  outlines: {
    impact: 'low',
    what: 'Soft dark ink lines along building edges, tree crowns and character silhouettes.',
    cost: 'Four extra reads in the composite pass; no extra render target.',
  },
  buildings: {
    impact: 'medium',
    what: 'How many of the city’s buildings are there. The smallest disappear first.',
    cost: 'None saved about a third, in drawing and in building the city. 50% saved nothing: the big buildings that are left fill the view just as much.',
  },
  buildingHeight: {
    impact: 'medium',
    what: 'Makes every building lower or taller than it really is.',
    cost: 'Taller took about a quarter longer on a narrow street, where walls take the place of sky.',
  },
  landmarks: {
    impact: 'low',
    what: 'Detailed models of well-known buildings, downloaded from Mapbox as you come near.',
    cost: 'Uses some data and memory near a landmark, and nothing elsewhere. Not measured.',
  },
  roads: {
    impact: 'medium',
    what: 'Which roads are there: only the main ones, all streets, or walking paths as well.',
    cost: 'Main saved about a seventh in drawing and a third in building the city. All took half as long again to build, with little difference in drawing.',
  },
  roadWidth: {
    impact: 'low',
    what: 'Makes every road narrower or wider than it really is.',
    cost: 'No difference we could measure.',
  },
  cycleways: {
    impact: 'low',
    what: 'The cycle paths beside the streets.',
    cost: 'About 5% longer to build the city, and no difference we could measure in drawing.',
  },
  tunnels: {
    impact: 'medium',
    what: 'Tunnels for cars and trains. Without them, roads and rails end where they would go underground.',
    cost: 'The city took about a fifth longer to build, with 30% more triangles on the street we measured. Drawing took no longer there.',
  },
  trees: {
    impact: 'medium',
    what: 'How many trees stand in parks and woods.',
    cost: 'In a park, None saved about a third by day and a quarter by night, and Lush cost a tenth more. On a city street it makes no difference.',
  },
  hills: {
    impact: 'low',
    what: 'The shape of the land. Real is measured ground, OSM peaks raises only the hilltops the map gives a height for, Flat has no hills.',
    cost: 'Flat was not faster to draw. Switching to another kind of land loads the place again.',
  },
  relief: {
    impact: 'medium',
    what: 'Raises parks, woods and rock above the streets, by an amount the game makes up.',
    cost: 'The city took about a fifth longer to build on Mapped and a third longer on Steep. No difference we could measure in drawing.',
  },
  slopes: {
    impact: 'low',
    what: 'How gently raised ground runs down to the street.',
    cost: 'It changes the shape of the banks, not how many there are. Not measured.',
  },
  reach: {
    impact: 'low',
    what: 'Which ground is raised: only woods and rock, parks too, or every block.',
    cost: 'All cost no more than Green.',
  },
  soundEffects: {
    impact: 'none',
    what: 'The rain, and shots, hits and being hurt when enemies are on.',
    cost: 'Nothing plays until it rains or something happens.',
  },
  enemies: {
    impact: 'low',
    what: 'Bearmen with axes that come after you when you are on foot. At night, zombies by graveyards, works and railways, men in hazmat suits round the works, railways and hospitals, and stalkers and wolves in woods and parks.',
    cost: 'A few more things to move and draw while they are near. Not measured.',
  },
  devMode: {
    impact: 'low',
    what: 'Tools for building the game: a performance monitor, logs and switches for parts of the world.',
    cost: 'Nothing by itself. The panels and logs it brings cost a little while they are open.',
  },
  radio: {
    impact: 'none',
    what: 'Music while you play, from four stations. It is off until you turn it on, except in a new game.',
    cost: 'Sound is not part of drawing the picture. Not measured.',
  },
  hudStatus: {
    impact: 'none',
    what: 'Your speed and the time, in the corner of the screen. Press the time to change the hour and the weather.',
    cost: 'It is a little text over the picture.',
  },
  hudContext: {
    impact: 'none',
    what: 'The name of the place you are in, and what people say to you.',
    cost: 'It is a little text over the picture.',
  },
  hudControls: {
    impact: 'none',
    what: 'The buttons to steer with on a touch screen, or the list of keys on a computer.',
    cost: 'On a phone, hiding them leaves you with no way to steer.',
  },
} as const satisfies Record<string, SettingInfo> & Record<Exclude<keyof PostEffects, `${string}Strength`>, SettingInfo>;

export type SettingId = keyof typeof SETTING_INFO;

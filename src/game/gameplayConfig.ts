/**
 * Centralized, tunable gameplay/physics/camera values.
 *
 * These are the numbers a developer plausibly wants to nudge for feel or balance —
 * character speeds, camera easing, physics timing, offsets. Values that are structural
 * or derived (world-generation/location config, persisted user prefs, fallback labels,
 * one-off geometry constants) stay where they were defined; see terminalVelocityRuntime.tsx,
 * config.ts and userSettings.ts.
 *
 * This is a pure relocation of existing module-level constants: grouped here for
 * discoverability, not renamed in meaning.
 */

/** On-foot movement speeds and turn rates for the two playable pedestrian bodies. */
export const MOVEMENT = {
  personWalkSpeed: 5,
  personRunSpeed: 9,
  /** rad/s */
  personTurnRate: 2.6,
  /** Walking the bus while it moves, and the same with Shift held. The outdoor walk is
   * really a jog (3.1 m/s), and down a swaying aisle a metre wide it read as someone
   * hurrying for the door on every step; a passenger shuffles. No sprint aboard, so the
   * brisk pace plays the jog clip slowed rather than the sprint at a crawl. At 1.2 m/s the
   * stride played at under four tenths of its authored rate and read as slow motion rather
   * than as a shuffle; a little brisker keeps it a passenger's walk with feet that move. */
  cabinWalkSpeed: 1.5,
  cabinBriskSpeed: 2.4,
  /** Deliberately different from the person's: a lighter, quicker-turning pace so the
   * blob reads as its own body rather than the pill wearing a different mesh. */
  blobWalkSpeed: 2.4,
  blobRunSpeed: 5.6,
  /** rad/s */
  blobTurnRate: 3.4,
} as const;

/** Jump and climb for the on-foot pill and blob (backlog: physics/movement wishlist item
 * 3). One shared set of tunables for both playable on-foot bodies, since they run the
 * same vertical-motion and world-collision code path. Crouch is no longer a slow walk:
 * it curls either body into the ball (BALL below). */
export const CHARACTER = {
  /** Sphere collider radius used for the pill/blob-vs-world sweep-and-slide (task 1) —
   * matches the existing personBody collider's own radius. */
  radius: 0.42,
  /** Height, in meters, the collider's centre sits above the feet while standing. */
  standColliderHeight: 0.85,
  /** Upward speed given on a jump press, m/s. */
  jumpVelocity: 5.4,
  /** Downward acceleration applied while airborne, m/s^2. */
  gravity: 8,
  /** How close to the ground (vertically) the pill counts as landed. */
  groundSnapTau: 0.18,
  /** Obstacle top height, above the feet, that is mantled onto automatically instead of
   * blocking movement — a kerb or low wall, not a climb. */
  mantleHeight: 0.85,
  /** Vertical speed while scaling a marked-climbable surface (trees, building edges),
   * m/s. */
  climbSpeed: 1.6,
  /** How far above the current ground a climb may carry the pill before it is capped —
   * keeps "climb" scoped to a mantle-plus rather than unbounded free climbing. */
  maxClimbHeight: 6,
} as const;

/**
 * The on-foot forms beyond the boxman. Off for now: the blob (G) and the ball it and the
 * boxman curl into (hold X) are switched off at their entry points and out of the menus,
 * not removed, so the models, controls and tests stay ready to flip back on.
 */
export const PLAYER_FORMS = { blob: false, ball: false } as const;

/**
 * The ball either on-foot body curls into while crouch is held (see ballMotion.ts), and
 * the stamina it climbs on (stamina.ts) and the items that extend it (staminaItems.ts).
 */
export const BALL = {
  /** The walking collider's own radius, so curling up or standing back up never changes
   * the body's footprint: a larger ball would start the tick inside the wall the pill was
   * standing against and be shoved out sideways, a smaller one would let the pill stand
   * up inside it. */
  radius: CHARACTER.radius,
  /** m/s. Faster than the pill's run (6.4) and the blob's (5.6): the ball is the quick way
   * across town, paid for with having no jump. */
  rollSpeed: 7.2,
  boostSpeed: 10.5,
  /** rad/s. Between the pill's and the blob's, so curling up does not change how either
   * one steers by much. */
  turnRate: 3,
  /** m/s up a wall. With the starting stamina this carries the ball about 12 m, the
   * eaves of a five-storey block; each item collected adds 3 m. */
  climbSpeed: 3,
  /** m/s up a ledge low enough to be mantled (a kerb, a wall under 0.85 m, a wood's edge),
   * which costs no stamina. Quick, so the hop does not read as a climb. */
  hopSpeed: 6,
  /** A ledge higher than this holds the ball at its foot while it hops up, rather than
   * rolling on into the obstacle while it rises; anything lower is rolled straight over. */
  hopHeight: 0.3,
  /** A drop deeper than this under a rolling ball is a fall, under gravity; anything
   * shallower (a kerb, a step down off a ramp) is followed straight down. */
  stepDown: 0.3,
  /** Seconds the pill or blob takes to shrink into the ball, and back. Short enough that a
   * tap of X still shows the change. */
  morphSeconds: 0.18,
  stamina: {
    /** What the player starts with, and what the meter's base length is drawn for. */
    base: 100,
    /** The most items can raise the maximum to. */
    cap: 250,
    /** Per second while climbing: four seconds of climb from a full base bar. */
    climbDrainPerSecond: 25,
    /** Per second once regeneration has started: a full base bar back in five seconds. */
    regenPerSecond: 20,
    /** Seconds after a climb before regeneration starts, so letting go of a wall and
     * grabbing it again at once is not a way to climb for free. */
    regenDelaySeconds: 1,
    /** Needed to start a climb. Without it a ball with a sliver of stamina left would
     * start, drain and drop every few ticks, stuttering at the foot of the wall. */
    climbStartThreshold: 25,
    /** Added to the maximum by each item collected, which also refills the bar. */
    itemBonus: 25,
    /** The meter is pushed to the HUD only when stamina crosses a multiple of this: a
     * climb drains 25 a second, and pushing every tick would re-render the HUD at the
     * tick rate. */
    meterStep: 5,
  },
} as const;

/** Freecam flight, in m/s and radians. The unboosted speed is a brisk walk over the
 * rooftops — fast enough to cross a block without waiting, slow enough to line a shot
 * up. */
export const FREECAM = {
  speed: 28,
  boostSpeed: 90,
  /** Just under a right angle, so looking straight up or down never flips the horizon. */
  maxPitch: 1.5,
  /** Look rate in radians per second — a full turn in about 3.5s of held key. */
  lookSpeed: 1.8,
  /**
   * Longest frame the look integration will honour, in seconds. Aiming is integrated
   * against the real frame time rather than the physics-capped `dt` (see the freecam block
   * in terminalVelocityRuntime's useFrame), so this is the only thing standing between a multi-second
   * stall and the view spinning through a full revolution on the frame after it. Generous
   * enough that any frame a player would actually sit through is honoured in full.
   */
  maxLookStep: 0.25,
} as const;

/** Shadow-map "baking": how stale the frustum is allowed to get before the shadow pass
 * re-renders. See the shadow-recentre block in terminalVelocityRuntime's useFrame. */
export const SHADOW = {
  /** How far the (texel-snapped) shadow-frustum target has to drift from where the map on
   * screen was drawn, in metres, before the next map is begun. What casts stands where it
   * stood, and bodies are drawn into the map every frame, so all this moves is the map's
   * edge, a hundred metres off and faded. At 0.75, as it was while bodies shared the pass,
   * a car had the whole city drawn again every third frame. */
  recentreThresholdMeters: 3,
  /** A move no body makes between two maps, metres, and a turn no step of the day's cycle
   * makes, radians: the map is drawn at once, whole. */
  jumpMeters: 40,
  jumpRadians: 0.03,
} as const;

/** Follow-camera easing. */
export const CAMERA = {
  /**
   * Exponential time constant for the follow camera settling onto its target pose. Now
   * the *midpoint* of an adjustable range rather than the whole story — see
   * cameraSettings.ts's `cameraEaseTau`, which is built around this so the default
   * responsiveness reproduces exactly this feel.
   */
  easeTau: 0.45,
  /**
   * How far above the surface the follow camera is held, in metres. Chase and cinematic
   * both swing a boom that a rising slope, or the drop off the side of a bridge deck, can
   * put under the world — and a camera under the world sees the backs of its faces, which
   * reads as the shot going black. Roughly a head's clearance: enough to be clear of the
   * surface, small enough that a camera pushed up by it still frames the body.
   */
  groundClearance: 0.6,
} as const;

/** Fixed-tick simulation timing and physics thresholds. */
export const SIMULATION = {
  /** Fixed tick for bus/car/person movement and bus-lifecycle timing — the parts of a
   * frame where a frame-rate-coupled dt would either teleport a fast-moving body through
   * geometry (a huge single step) or, if that step is capped, quietly run the world in
   * slow motion below ~20fps (real time keeps passing but the capped step no longer
   * covers it). Everything else in the frame — camera easing, fog, the flashlight, HUD
   * throttling — stays keyed to the real per-frame delta; only this always-consistent
   * 60Hz tick needs decoupling from render rate. See accumulateFixedSteps. */
  fixedDt: 1 / 60,
  /** Bounds catch-up after a stall (a backgrounded tab, a GC pause) to this many ticks
   * per real frame — about 133ms, down to ~7.5fps-equivalent — before the remainder is
   * dropped rather than owed to the next frame. Without a bound, a multi-second stall
   * would demand hundreds of ticks in one frame and the catch-up itself would take long
   * enough to cause the next stall. */
  maxCatchupSteps: 8,
  /** A positionally-driven body that moves further than this in one tick was teleported,
   * not driven, and arrives with no velocity. Comfortably above what a bus covers at
   * speed in a 60Hz tick (about 25cm) and far below any real relocation. */
  drivenBodyTeleport: 3,
  /** How far the physics wireframe overlay reaches from the player. Far enough to cover
   * everything that could be hit in the next few seconds, near enough that a forest's
   * worth of trunks does not overrun the overlay's fixed line budget. */
  debugRadius: 140,
} as const;

/** Pill fade-in and shadow-onset timing. */
export const PERSON_FADE = {
  /** Seconds the pill takes to fade in when it appears. */
  fadeSeconds: 0.9,
  /** How far into that fade the pill starts casting a shadow. Late, because a shadow map
   * has no notion of opacity: whatever casts, casts solid. */
  shadowFade: 0.85,
} as const;

/** Where the car sits relative to the bus stop, and where the pill lands relative to a
 * vehicle when alighting. */
export const CAR = {
  /** Where the car is waiting, relative to the point the bus set the player down: far
   * enough up the road to read as "parked over there", close enough to be in frame from
   * the stop. */
  pickupForward: 22,
  pickupSide: 3,
  /** Distance from the vehicle the pill is set down at when alighting. Doors on the
   * right of travel, since this world drives on the right. */
  alightSideOffset: 2.4,
} as const;

/** Bus stop placement and lane positioning. */
export const BUS = {
  /** Extra meters past the pure braking distance a requested bus stop is placed at, so
   * pressing B at a crawl still reads as pulling in rather than stopping dead. Was 2m,
   * which the last stretch of the stop crept through at walking pace. */
  stopMargin: 1,
  /** How far the bus sits off the centreline it is routed along, in metres, toward the
   * kerb of the side traffic keeps to there (busGeometry's laneShift). Kept under half a
   * typical lane so it still reads as being on the road at every width the world uses,
   * from an 8m street up to an 11.6m motorway. */
  laneOffset: 1.9,
} as const;

/** The "blob" playable form's authored-asset scale and foot placement. */
export const BLOB_MODEL = {
  /** The GLB's raw rest pose stands about 2.4m tall in its own units — see the
   * bounding-box check this constant was tuned against. Scaled down to a believable
   * human height rather than the capsule's exact 1.66m, since "a different body" is the
   * point of this form. */
  scale: 0.73,
  /** The GLB's origin sits at the character's hip, not its feet like every procedural
   * model here — this is the local Y that plants its feet on `group.position.y`. */
  footOffsetY: 0,
} as const;

/** The horse: gait speeds, turn rate, and mount proximity. */
export const HORSE = {
  /** Metres per second at each gait. Speed comes from which gait the rider has chosen,
   * not from a throttle blended against a top speed the way the car works — a horse does
   * not have intermediate speeds within a gait the way an engine has intermediate RPM. */
  gaitSpeedMps: {
    stand: 0,
    walk: 1.6,
    trot: 4.2,
    canter: 8.5,
    gallop: 15,
  } as Record<'stand' | 'walk' | 'trot' | 'canter' | 'gallop', number>,
  /** Off the ground: how fast it leaves it, m/s, and what brings it back, m/s². Heavier than
   * real gravity, which hangs a horse in the air for longer than a game's jump should: 1.4 m
   * up and just under a second there and back, 14 m of ground at a gallop. */
  jump: { speed: 5.8, gravity: 12 },
  /** How fast heading turns at speed, radians/second — a horse steers by leaning and
   * does not pivot in place, so turn rate is deliberately modest next to the car's. */
  turnRateRadPerS: 1.4,
  /** How close the player must be to mount, in metres — the same order of magnitude as
   * the car's enter-prompt proximity in terminalVelocityRuntime.tsx. Measured from the horse's middle,
   * and far enough that MOUNT comes up as a walker arrives at the horse rather than once
   * they are pressed against it. */
  mountRangeMeters: 4,
  /** Where the horse is tied up relative to the bus stop, same convention as
   * CAR.pickupForward/pickupSide (see beginAutomaticAlight in terminalVelocityRuntime.tsx) — a
   * different spot from the car's so the two don't overlap once the car is re-enabled. */
  pickupForward: 14,
  pickupSide: -5,
  /** Distance from the horse the rider is set down at on dismount. Smaller than the
   * car's alightSideOffset — stepping off a horse is a shorter move than getting out of
   * a car door. */
  dismountSideOffset: 1.4,
} as const;

/** The "blobby" alternate control scheme for the blob (see playerInput.ts's
 * BlobControlScheme and blobControls.ts, which resolves it), ported from
 * the blobby prototype's CharacterController.jsx (nacka repo, docs/misc/blobby/). */
export const BLOBBY = {
  /** How fast the camera's own orbit yaw turns in response to the turn axis (A/D, or a
   * held drag's x-offset), rad/s. blobby's own ROTATION_SPEED (0.087 rad/frame) at an
   * assumed 60fps is ~5.2 rad/s — expressed per second rather than per frame so it reads
   * the same at any frame rate.
   *
   * Lowered from that 5.2 because the prototype's number is only comfortable against an
   * analog mouse offset: on this project's keyboard the turn axis is a full +/-1 the
   * instant A or D goes down, and 5.2 rad/s is ~300 deg/s, which whips the view round
   * faster than the camera's own easing can follow. 3 rad/s is ~172 deg/s — brisk, still
   * arcade, and steerable. Raise it back to 5.2 to feel the prototype exactly. */
  cameraYawRateRadPerS: 3,
  /** Exponential time constant the character's own facing eases toward the direction
   * implied by the current movement input. blobby itself snapped this instantly
   * (lerpAngle's own t was hardcoded to 1); a short ease reads less like a glitch on a
   * character with a real skinned mesh instead of blobby's original capsule-simple one. */
  facingTau: 0.12,
  /** How far a held pointer must sit from the view's vertical centre line before it
   * steers, in -1..1 view units. blobby's own threshold, unchanged: without it a hold
   * that only means "walk forward" also creeps the camera round, because a pointer is
   * never exactly on the centre line. */
  pointerTurnDeadZone: 0.1,
  /** Forward component every held pointer carries, in -1..1 view units. blobby's own
   * `mouse.y + 0.4`, unchanged, and the reason a plain hold walks instead of standing:
   * the pointer says which way to lean, the hold itself says go. */
  pointerForwardBias: 0.4,
  /** Movement magnitude (0..1) at or below which the blob stands still and plays 'idle'.
   * blobby compared its axes to exactly 0, which an analog stick resting fractionally off
   * centre never reaches. */
  moveEpsilon: 0.05,
  /** Movement magnitude above which a *held pointer* runs without Shift. blobby ran
   * whenever either axis passed 0.5 while the mouse was down, which — since every hold
   * already carries the 0.4 forward bias — meant a barely-upward drag was already a run
   * and the walk band was almost unreachable. Set past the bias so a hold near the centre
   * walks and only a deliberate reach out to the edge runs. Pointer-only, like blobby's
   * own rule: on keys and on a stick Shift runs, as it does for every other body here. */
  runMagnitude: 0.75,
} as const;

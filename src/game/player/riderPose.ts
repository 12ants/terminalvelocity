/**
 * The rider's body on a horse, and getting up there and down again.
 *
 * None of the boxman's 34 clips straddles anything: his seated ones are for a chair, knees
 * together. So the rider is posed by where the hips, hands and feet are, and riderRig.ts
 * bends the arms and legs to reach. Mounting and dismounting are the same poses in a row:
 * hands on the withers, a spring up onto them, the off leg over the croup, down astride. He
 * rides bareback, legs hanging and hands in the mane.
 *
 * Everything is in the horse's own frame, in metres: +z its nose, +x its left (the side it
 * is drawn being mounted from; mirrorPose gives the other), y up from the ground it stands
 * on. Pure, so the moves can be tested.
 */

export interface Point { x: number; y: number; z: number }

export interface RiderPose {
  hips: Point;
  /** Which way the hips face, radians left of the horse's nose. */
  facing: number;
  /** The back tipped forward, radians. */
  lean: number;
  /** The chest turned from the hips, and the head from the chest, radians left. */
  twist: number;
  headTurn: number;
  handL: Point;
  handR: Point;
  footL: Point;
  footR: Point;
}

/** The hips over the horse's back: the boxman's legs join him a little under his middle. */
const SEAT_TO_HIPS = 0.09;
const point = (x: number, y: number, z: number): Point => ({ x, y, z });

/** Where a walker stands to mount: just off the horse's side, facing its back. */
export const MOUNT_STAND = { x: 0.82, z: 0.02, facing: -Math.PI / 2 } as const;
/** The seat's height when nobody is moving: what the moves below are drawn against. */
export const SEAT_HEIGHT = 1.415;

/** How long each takes, seconds. */
export const MOUNT_SECONDS = 1.45;
export const DISMOUNT_SECONDS = 1.15;

/** Sat astride, both hands in the mane, legs hanging. */
export const SEATED: RiderPose = {
  hips: point(0, SEAT_HEIGHT + SEAT_TO_HIPS, -0.04), facing: 0, lean: 0.06, twist: 0, headTurn: 0,
  handL: point(0.09, 1.6, 0.38), handR: point(-0.09, 1.6, 0.36),
  footL: point(0.37, 0.97, 0.1), footR: point(-0.37, 0.97, 0.1),
};

/** Stood as the boxman's idle stands, in the body's own frame rather than a horse's. */
export const STANDING: RiderPose = {
  hips: point(0, 0.6, 0), facing: 0, lean: 0.03, twist: 0, headTurn: 0,
  handL: point(0.4, 0.68, 0.03), handR: point(-0.4, 0.68, 0.03),
  footL: point(0.13, 0.02, 0), footR: point(-0.13, 0.02, 0),
};

/** A pose in a body's own frame, stood at (x, z) in the horse's and turned to `facing`. */
function placePose(pose: RiderPose, x: number, z: number, facing: number): RiderPose {
  const cos = Math.cos(facing);
  const sin = Math.sin(facing);
  const place = (p: Point) => point(x + p.x * cos + p.z * sin, p.y, z - p.x * sin + p.z * cos);
  return {
    ...pose, facing: pose.facing + facing,
    hips: place(pose.hips), handL: place(pose.handL), handR: place(pose.handR), footL: place(pose.footL), footR: place(pose.footR),
  };
}

/** Stood at its side, facing its back. */
const STOOD = placePose(STANDING, MOUNT_STAND.x, MOUNT_STAND.z, MOUNT_STAND.facing);

/** The same pose from the horse's other side. */
export function mirrorPose(pose: RiderPose): RiderPose {
  const flip = (p: Point) => point(-p.x, p.y, p.z);
  return {
    hips: flip(pose.hips), facing: -pose.facing, lean: pose.lean, twist: -pose.twist, headTurn: -pose.headTurn,
    handL: flip(pose.handR), handR: flip(pose.handL), footL: flip(pose.footR), footR: flip(pose.footL),
  };
}

interface Key { at: number; pose: RiderPose }

/** Up from the ground, at shares of MOUNT_SECONDS. Facing the horse his left is toward
 * the horse's nose, so the left leg hangs down the near side and the right goes round behind. */
const MOUNTING: readonly Key[] = [
  { at: 0, pose: STOOD },
  {
    at: 0.26,
    pose: {
      // Down into the knees, hands up on the withers.
      hips: point(0.74, 0.46, 0), facing: -1.3, lean: 0.12, twist: 0, headTurn: 0,
      handL: point(0.2, 1.42, 0.3), handR: point(0.26, 1.4, 0.06),
      footL: point(0.7, 0.02, 0.13), footR: point(0.72, 0.02, -0.13),
    },
  },
  {
    at: 0.54,
    pose: {
      // Sprung up, his weight on his hands.
      hips: point(0.44, 1.46, -0.02), facing: -0.75, lean: 0.5, twist: 0.1, headTurn: 0,
      handL: point(0.12, 1.55, 0.34), handR: point(-0.04, 1.53, 0.24),
      footL: point(0.5, 0.92, 0.02), footR: point(0.62, 1.06, -0.24),
    },
  },
  {
    at: 0.76,
    pose: {
      hips: point(0.16, 1.7, -0.02), facing: -0.35, lean: 0.6, twist: 0.1, headTurn: 0,
      handL: point(0.1, 1.58, 0.36), handR: point(-0.08, 1.58, 0.34),
      footL: point(0.4, 1.08, 0.02), footR: point(-0.1, 1.78, -0.54),
    },
  },
  {
    at: 0.9,
    pose: {
      hips: point(0.02, 1.62, -0.04), facing: -0.05, lean: 0.25, twist: 0, headTurn: 0,
      handL: SEATED.handL, handR: SEATED.handR,
      footL: point(0.37, 1.02, 0.07), footR: point(-0.45, 1.32, -0.16),
    },
  },
  { at: 1, pose: SEATED },
];

/** Down again: the same way back, but dropped the last of it, so landed with bent knees. */
const DISMOUNTING: readonly Key[] = [
  { at: 0, pose: SEATED },
  { at: 0.14, pose: { ...MOUNTING[4].pose, lean: 0.4 } },
  { at: 0.34, pose: MOUNTING[3].pose },
  { at: 0.56, pose: MOUNTING[2].pose },
  {
    at: 0.8,
    pose: {
      ...STOOD, hips: point(MOUNT_STAND.x - 0.04, 0.46, MOUNT_STAND.z), facing: -1.35, lean: 0.42,
      handL: point(0.42, 1.0, 0.3), handR: point(0.42, 1.0, -0.22),
    },
  },
  { at: 1, pose: STOOD },
];

const smooth = (t: number) => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c); };
const mix = (a: number, b: number, t: number) => a * (1 - t) + b * t;
const mixPoint = (a: Point, b: Point, t: number): Point => ({ x: mix(a.x, b.x, t), y: mix(a.y, b.y, t), z: mix(a.z, b.z, t) });

export function mixRiderPose(a: RiderPose, b: RiderPose, t: number): RiderPose {
  return {
    hips: mixPoint(a.hips, b.hips, t), facing: mix(a.facing, b.facing, t), lean: mix(a.lean, b.lean, t),
    twist: mix(a.twist, b.twist, t), headTurn: mix(a.headTurn, b.headTurn, t),
    handL: mixPoint(a.handL, b.handL, t), handR: mixPoint(a.handR, b.handR, t),
    footL: mixPoint(a.footL, b.footL, t), footR: mixPoint(a.footR, b.footR, t),
  };
}

function sampleKeys(keys: readonly Key[], progress: number): RiderPose {
  const at = Math.min(1, Math.max(0, progress));
  let index = 0;
  while (index < keys.length - 2 && at > keys[index + 1].at) index += 1;
  const from = keys[index];
  const to = keys[index + 1];
  return mixRiderPose(from.pose, to.pose, smooth((at - from.at) / (to.at - from.at)));
}

/** The body `progress` (0 to 1) of the way up onto the horse, or down off it. */
export const mountingPose = (progress: number): RiderPose => sampleKeys(MOUNTING, progress);
export const dismountingPose = (progress: number): RiderPose => sampleKeys(DISMOUNTING, progress);

/** Moves a pose drawn against the seat at rest onto where the horse has carried it. The
 * nearer the body is to the seat the more of the ride it feels, and a body still on the
 * ground feels none: `share` 0 to 1. */
export function carryPose(pose: RiderPose, seat: Point, share: number): RiderPose {
  const dy = (seat.y - SEAT_HEIGHT) * share;
  const dz = seat.z * share;
  const dx = seat.x * share;
  const move = (p: Point): Point => ({ x: p.x + dx, y: p.y + dy, z: p.z + dz });
  return {
    ...pose, hips: move(pose.hips), handL: move(pose.handL), handR: move(pose.handR), footL: move(pose.footL), footR: move(pose.footR),
  };
}

export interface RidingInput {
  /** Ground speed, m/s, and where in its stride the horse is, 0 to 1. */
  speed: number;
  phase: number;
  /** rad/s, positive left. */
  turning: number;
  /** 0 to 1: how far the gun is up. */
  aiming: number;
  /** Where it points: radians left of the horse's nose, and up. */
  aimYaw: number;
  aimPitch: number;
  /** 0 to 1 of the crowbar's swing, or null when it is a gun in hand. */
  swing: number | null;
  /** 0 to 1: how far into a leap the horse is, and how fast it is rising, m/s. */
  aloft?: number;
  rising?: number;
}

/** How far round he can turn on its back, chest and hips together. Past it, straight
 * back over the horse's tail, the arm does the rest. */
const MOST_TWIST = 2.2;
/** The gun hand: how far it is held out from the shoulders' middle, and how high. */
const GUN_REACH = 0.58;
const SHOULDERS_OVER_HIPS = 0.54;

/** Sat and riding: rising to the trot, up off its back and forward at a canter, leaning
 * into a turn, and turned to whatever is being aimed at with one hand left in the mane. */
export function ridingPose(input: RidingInput): RiderPose {
  const { speed, phase, aiming } = input;
  const trot = smooth((speed - 2) / 1.6) * (1 - smooth((speed - 5) / 1.6));
  const canter = smooth((speed - 5) / 2.5);
  const gallop = smooth((speed - 9) / 5);
  const aloft = input.aloft ?? 0;
  const rising = Math.max(-1, Math.min(1, (input.rising ?? 0) / 5));
  const post = trot * 0.06 * (0.5 - 0.5 * Math.cos(phase * Math.PI * 2));
  const lift = post + canter * (0.055 + 0.02 * Math.sin(phase * Math.PI * 2));
  // Over a jump he goes with the horse: folded forward going up, sat back coming down.
  const lean = SEATED.lean + trot * 0.12 + canter * 0.3 + gallop * 0.3 + post * 1.2 + aloft * (0.2 + 0.25 * rising);
  const give = canter * 0.05 * Math.sin(phase * Math.PI * 2 + 1);
  const pose: RiderPose = {
    ...SEATED,
    hips: point(-input.turning * speed * 0.004, SEATED.hips.y + lift + aloft * 0.1, SEATED.hips.z - canter * 0.05),
    lean: lean * (1 - aiming * 0.7),
    twist: input.turning * 0.12, headTurn: input.turning * 0.2,
    handL: point(SEATED.handL.x + input.turning * 0.04, SEATED.handL.y + canter * 0.02, SEATED.handL.z + canter * 0.07 + gallop * 0.05 + aloft * 0.08 + give),
    handR: point(SEATED.handR.x + input.turning * 0.04, SEATED.handR.y + canter * 0.02, SEATED.handR.z + canter * 0.07 + gallop * 0.05 + aloft * 0.08 + give),
  };
  if (aiming <= 0) return pose;
  const twist = Math.max(-MOST_TWIST, Math.min(MOST_TWIST, input.aimYaw));
  pose.twist = mix(pose.twist, twist * 0.85, aiming);
  pose.headTurn = mix(pose.headTurn, Math.max(-0.7, Math.min(0.7, input.aimYaw - twist * 0.85)), aiming);
  // From the right shoulder, straight out along the aim, so the barrel lies on the arm.
  const chest = twist * 0.85;
  const shoulder = point(pose.hips.x - Math.cos(chest) * 0.3, pose.hips.y + SHOULDERS_OVER_HIPS, pose.hips.z + Math.sin(chest) * 0.3);
  const raised = input.swing === null ? input.aimPitch : 1.25 - 1.9 * Math.sin(Math.min(1, input.swing) * Math.PI);
  const flat = Math.cos(raised) * GUN_REACH;
  pose.handR = mixPoint(pose.handR, point(
    shoulder.x + Math.sin(input.aimYaw) * flat, shoulder.y + Math.sin(raised) * GUN_REACH, shoulder.z + Math.cos(input.aimYaw) * flat,
  ), aiming);
  pose.handL = mixPoint(pose.handL, point(0.02, 1.59, 0.36), aiming);
  return pose;
}

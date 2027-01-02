/**
 * The per-character tuning rig-characters.mjs bakes from: how each source model's own rig
 * (if it has one) maps onto the boxman's fourteen bones, where its joints are, and how far
 * its arms hang from the body.
 *
 * Bone patterns are matched against three.js's sanitised node names, which drop `.`, `:`,
 * `/`, `[` and `]`. Each pattern is tried in order and the first
 * hit wins, so a narrow pattern goes before the broad one it would otherwise lose to.
 *
 * A target of 'auto' hands the bone's weight to the geometric classifier, as is every
 * vertex of a model with no rig at all.
 *
 * `joints` name the source bone whose head is each landmark; `landmarks` place one by hand
 * in the baked model's own metres (feet on 0, 1.75 tall, facing +z, its left on +x), and
 * win over `joints`. A right-side landmark left out is the left one mirrored.
 *
 * The classifier's arm is a capsule along shoulder, elbow and half a hand past the wrist:
 * `armRadius` (metres, default 0.085) is its girth, and nothing nearer the spine than
 * `armInner` times the shoulder's offset (default 0.7) is arm. A body whose arms are
 * pieces of mesh of their own needs neither: each piece goes to its arm whole.
 */

/** The characters are built on bones that already carry the boxman's names. */
const MAIN_CHARACTER_JOINTS = {
  hips: /^body_lower$/, chest: /^body_upper$/, neck: /^head$/,
  shoulderL: /^arm_upperL$/, elbowL: /^arm_lowerL$/, wristL: /^wristL$/,
  shoulderR: /^arm_upperR$/, elbowR: /^arm_lowerR$/, wristR: /^wristR$/,
  hipL: /^leg_upperL$/, kneeL: /^leg_lowerL$/, ankleL: /^ankleL$/,
  hipR: /^leg_upperR$/, kneeR: /^leg_lowerR$/, ankleR: /^ankleR$/,
};
const MAIN_CHARACTER_BONES = ['body_lower', 'body_upper', 'head', 'arm_upperL', 'arm_lowerL', 'arm_upperR', 'arm_lowerR',
  'leg_upperL', 'leg_lowerL', 'leg_upperR', 'leg_lowerR'].map((bone) => [new RegExp(`^${bone}$`), bone]);

/**
 * One entry per selectable character. `armSplay` is how far, in degrees, the arms hang
 * out from where the boxman's do: the boxman is a slab with its arms beside it, and a
 * body with a waist and hips needs its hands clear of them or the walk drags them through.
 */
export const CHARACTER_RIGS = [
  // Built by build-main-characters.mjs, which writes them where --source then points.
  ...['maja', 'elias', 'signe', 'amir'].map((id) => ({
    id, source: `${id}.glb`, bones: MAIN_CHARACTER_BONES, joints: MAIN_CHARACTER_JOINTS, armSplay: 6,
  })),
];

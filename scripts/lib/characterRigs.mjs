/**
 * The per-character tuning rig-characters.mjs bakes from: how each source model's own rig
 * (if it has one) maps onto the boxman's fourteen bones, where its joints are, and how far
 * its arms hang from the body.
 *
 * Bone patterns are matched against three.js's sanitised node names, which drop `.`, `:`,
 * `/`, `[` and `]`: Rigify's `DEF-upper_arm.L` arrives as `DEF-upper_armL_135`, Mixamo's
 * `mixamorig:LeftArm` as `mixamorigLeftArm_09`. Each pattern is tried in order and the first
 * hit wins, so a narrow pattern goes before the broad one it would otherwise lose to.
 *
 * A target of 'auto' hands the bone's weight to the geometric classifier: the janitor's
 * body bone, which is also its legs, and every vertex of a model with no rig at all.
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

/** Rigify's deform bones. Only the DEF- set carries weights; the ORG-/MCH- bones are
 * the rig's machinery and stay unmapped. */
const RIGIFY_BONES = [
  [/^DEF-(spine|spine001)_|^DEF-pelvis/, 'body_lower'],
  [/^DEF-(spine002|spine003)_|^DEF-shoulder|^DEF-breast/, 'body_upper'],
  [/^DEF-spine00[4-6]/, 'head'],
  [/^DEF-upper_armL/, 'arm_upperL'],
  [/^DEF-upper_armR/, 'arm_upperR'],
  [/^DEF-(forearm|hand|thumb|palm|f_)[a-z0-9]*L/, 'arm_lowerL'],
  [/^DEF-(forearm|hand|thumb|palm|f_)[a-z0-9]*R/, 'arm_lowerR'],
  [/^DEF-thighL/, 'leg_upperL'],
  [/^DEF-thighR/, 'leg_upperR'],
  [/^DEF-(shin|foot|toe|heel)L/, 'leg_lowerL'],
  [/^DEF-(shin|foot|toe|heel)R/, 'leg_lowerR'],
];
const RIGIFY_JOINTS = {
  hips: /^DEF-spine_/, chest: /^DEF-spine002_/, neck: /^DEF-spine004_/,
  shoulderL: /^DEF-upper_armL_/, elbowL: /^DEF-forearmL_/, wristL: /^DEF-handL_/,
  shoulderR: /^DEF-upper_armR_/, elbowR: /^DEF-forearmR_/, wristR: /^DEF-handR_/,
  hipL: /^DEF-thighL_/, kneeL: /^DEF-shinL_/, ankleL: /^DEF-footL_/,
  hipR: /^DEF-thighR_/, kneeR: /^DEF-shinR_/, ankleR: /^DEF-footR_/,
};
/** Rigify's shoulder bone is the clavicle: posed half the way the arm is, so the deltoid
 * stretches over the turn rather than creasing at the armpit. */
const RIGIFY_CLAVICLE = { L: /^DEF-shoulderL/, R: /^DEF-shoulderR/ };

const MIXAMO_BONES = [
  [/mixamorig(Hips|Spine)_/, 'body_lower'],
  [/mixamorig(Spine1|Spine2|LeftShoulder|RightShoulder)_/, 'body_upper'],
  [/mixamorig(Neck|Head|HeadTop_End)_/, 'head'],
  [/mixamorigLeftArm_/, 'arm_upperL'],
  [/mixamorigRightArm_/, 'arm_upperR'],
  [/mixamorigLeft(ForeArm|Hand)/, 'arm_lowerL'],
  [/mixamorigRight(ForeArm|Hand)/, 'arm_lowerR'],
  [/mixamorigLeftUpLeg/, 'leg_upperL'],
  [/mixamorigRightUpLeg/, 'leg_upperR'],
  [/mixamorigLeft(Leg|Foot|Toe)/, 'leg_lowerL'],
  [/mixamorigRight(Leg|Foot|Toe)/, 'leg_lowerR'],
];
const MIXAMO_JOINTS = {
  hips: /mixamorigHips_/, chest: /mixamorigSpine1_/, neck: /mixamorigNeck_/,
  shoulderL: /mixamorigLeftArm_/, elbowL: /mixamorigLeftForeArm_/, wristL: /mixamorigLeftHand_/,
  shoulderR: /mixamorigRightArm_/, elbowR: /mixamorigRightForeArm_/, wristR: /mixamorigRightHand_/,
  hipL: /mixamorigLeftUpLeg_/, kneeL: /mixamorigLeftLeg_/, ankleL: /mixamorigLeftFoot_/,
  hipR: /mixamorigRightUpLeg_/, kneeR: /mixamorigRightLeg_/, ankleR: /mixamorigRightFoot_/,
};
const MIXAMO_CLAVICLE = { L: /mixamorigLeftShoulder_/, R: /mixamorigRightShoulder_/ };

/** The main characters are built on bones that already carry the boxman's names. */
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
  {
    id: 'diver',
    source: 'psx_diver__character__player__ps1_rigged.glb',
    bones: RIGIFY_BONES,
    joints: RIGIFY_JOINTS,
    clavicle: RIGIFY_CLAVICLE,
    armSplay: 5,
  },
  {
    id: 'ps1-character',
    source: 'ps1_character_with_actions.glb',
    bones: RIGIFY_BONES,
    joints: RIGIFY_JOINTS,
    clavicle: RIGIFY_CLAVICLE,
    armSplay: 6,
  },
  {
    id: 'old-man',
    source: 'old_man_psx.glb',
    bones: MIXAMO_BONES,
    joints: MIXAMO_JOINTS,
    clavicle: MIXAMO_CLAVICLE,
    armSplay: 5,
  },
  {
    id: 'player-1',
    source: 'player_1_ani.glb',
    bones: [
      [/^Rig_(Hips|Spine)$/, 'body_lower'],
      [/^Rig_(Chest|Shoulder_L|Shoulder_R)$/, 'body_upper'],
      [/^Rig_(Neck|Head)$/, 'head'],
      [/^Rig_UpperArm_L$/, 'arm_upperL'],
      [/^Rig_UpperArm_R$/, 'arm_upperR'],
      [/^Rig_(ForeArm|Hand)_L$/, 'arm_lowerL'],
      [/^Rig_(ForeArm|Hand)_R$/, 'arm_lowerR'],
      [/^Rig_Thigh_L$/, 'leg_upperL'],
      [/^Rig_Thigh_R$/, 'leg_upperR'],
      [/^Rig_(Shin|Foot)_L$/, 'leg_lowerL'],
      [/^Rig_(Shin|Foot)_R$/, 'leg_lowerR'],
    ],
    joints: {
      hips: /^Rig_Hips$/, chest: /^Rig_Chest$/, neck: /^Rig_Neck$/,
      shoulderL: /^Rig_UpperArm_L$/, elbowL: /^Rig_ForeArm_L$/, wristL: /^Rig_Hand_L$/,
      shoulderR: /^Rig_UpperArm_R$/, elbowR: /^Rig_ForeArm_R$/, wristR: /^Rig_Hand_R$/,
      hipL: /^Rig_Thigh_L$/, kneeL: /^Rig_Shin_L$/, ankleL: /^Rig_Foot_L$/,
      hipR: /^Rig_Thigh_R$/, kneeR: /^Rig_Shin_R$/, ankleR: /^Rig_Foot_R$/,
    },
    clavicle: { L: /^Rig_Shoulder_L$/, R: /^Rig_Shoulder_R$/ },
    armSplay: 5,
  },
  {
    // Ships with a bird's rig (body, tail, three-bone wings) whose wing roots sit a third
    // of a metre below his shoulders and whose neck is at his chest: its weights would bend
    // him in the wrong places, so it is ignored and he is weighted and posed as if unrigged.
    // Joints read off a front and a side render of the T-pose, in the baked metres.
    id: 'janitor',
    source: 'stylized_janitor_-_low_poly_npc-edited.glb',
    bones: [[/./, 'auto']],
    joints: {},
    landmarks: {
      neck: [0, 1.49, 0],
      shoulderL: [0.19, 1.34, 0], elbowL: [0.48, 1.31, 0], wristL: [0.72, 1.25, 0.01],
      hipL: [0.105, 0.86, 0], kneeL: [0.115, 0.48, 0], ankleL: [0.12, 0.13, 0],
    },
    armSplay: 6,
    // His overall sleeves are twice the boxman's arm: a narrower reach left half of each
    // sleeve on the torso, and the swing down drew it into a web from shoulder to hand.
    armRadius: 0.15,
    armInner: 0.8,
  },
  {
    // No rig at all: every weight is the classifier's, and every joint is placed by hand,
    // read off a front and a side render of his A-pose.
    id: 'male-ps1',
    source: 'male_character_ps1-styley-edited.glb',
    bones: [],
    joints: {},
    landmarks: {
      neck: [0, 1.47, 0],
      shoulderL: [0.17, 1.34, 0], elbowL: [0.245, 1.04, 0], wristL: [0.295, 0.83, 0.02],
      hipL: [0.09, 0.88, 0], kneeL: [0.115, 0.48, 0.01], ankleL: [0.14, 0.10, -0.01],
    },
    // His arms hang against his sides, closer than any reach from the shoulder can tell
    // apart, but they are modelled as pieces of their own, and rig-characters.mjs gives
    // each such piece to its arm whole (armPieces).
    armSplay: 4,
  },
  {
    // No rig at all: an A-posed low-poly mesh (with separate sunglasses on the head),
    // already facing +z. Landmarks measured from vertex slices in the baked 1.75 m frame.
    id: 'dude',
    source: 'dude.glb',
    bones: [],
    joints: {},
    landmarks: {
      neck: [0, 1.50, 0.01],
      shoulderL: [0.21, 1.38, -0.04], elbowL: [0.30, 1.15, -0.07], wristL: [0.39, 0.92, -0.04],
      hipL: [0.11, 0.85, 0], kneeL: [0.16, 0.47, -0.03], ankleL: [0.21, 0.12, -0.05],
    },
    armSplay: 5,
    // Wide enough to capture the back of the blocky hands (z ~ -0.11) without reaching the torso.
    armRadius: 0.14,
    armInner: 0.85,
  },
  // Built by build-main-characters.mjs, which writes them where --source then points.
  ...['maja', 'elias', 'signe', 'amir'].map((id) => ({
    id, source: `${id}.glb`, bones: MAIN_CHARACTER_BONES, joints: MAIN_CHARACTER_JOINTS, armSplay: 6,
  })),
];

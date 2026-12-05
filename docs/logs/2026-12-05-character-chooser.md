# Six more bodies for the walker, on the boxman's skeleton

Date: 2026-12-05
Branch: `worktree-character-chooser`, from `feat/ground-first` (open)
Worktree: `.claude/worktrees/character-chooser`

## Scope

1. A character chooser: pick between the models in `src/assets/models/player`.
2. The models inherit the boxman's skeleton and animations.
3. Refine and tune them until they move the way the boxman does.

Asked before building: the chooser lives in Game menu › Player; the rig is baked offline
into new GLBs rather than retargeted at load; all six models plus the boxman are offered.

## The bake: `scripts/rig-characters.mjs`

The six sources are rigged six ways: Rigify (diver, ps1 character, ~200-300 bones),
Mixamo (old man), a 19-bone humanoid (player_1), a bird's 10-bone rig on the janitor
(body, tail, wings; no legs), and nothing at all on the male PS1 model. Retargeting 34
clips onto each at runtime would be six retargeters. Instead each mesh is moved onto a copy
of the boxman's fourteen bones, once, and ships with his clips. Nothing in the game then
tells the bodies apart: `loadBoxmanModel(url)` and `stepBoxmanAnimator` are unchanged.

Per model, in this order (the order matters):

- **Bind pose, upright, in metres.** The weights only mean what they say in the bind pose;
  player_1's file is saved mid-stride. But the bind pose is in the skin's own frame, and
  player_1's and the janitor's are z-up centimetres that look upright only because their
  bones carry the turn. The turn is whichever of the 24 axis-aligned rotations best lays
  the bind-pose vertex cloud over the file-pose one; a stride's lean is no axis turn, so
  it is not taken along. (Two dead ends first: three's `getVertexPosition` returned
  player_1's vertices hundreds of metres out, so vertices are skinned by hand; and
  `skeleton.pose()` reads stale parent matrices unless `updateMatrixWorld` runs first.)
- **Weigh before posing.** The source's weights are summed onto the fourteen bones by the
  regex maps in `characterRigs.mjs`. Whatever has no usable bone is classified by where it
  is: arm by reach from the shoulder, head above the neck, legs below the hips split by
  side, the rest torso, blended over joints. Weighed in the bind pose, so a hanging hand
  is not handed to the thigh it ends up beside.
- **Swing the arms down** to the boxman's rest direction plus `armSplay` degrees, with the
  source's own weights (the clavicle turns half as far, so the deltoid stretches rather
  than creases). A T-posed body bound as it stands would be rotated ninety degrees by
  every frame of every clip, and four-weight linear skinning pinches a shoulder turned
  that far.
- **Fit the skeleton**: the boxman's names, parents and joint order, bones moved onto the
  hips, chest, neck, shoulders, elbows, hips and knees. A limb that still points elsewhere
  has its bind rotation swung to match; every clip keys every bone's rotation, so the
  swing never shows.
- **Copy the clips.** Rotations as they are. The boxman's clips also key position on
  `root`, `butt_bone`, `body_IK`, `head` and both `arm_upper` bones (his shoulders hang off
  the hips, not the chest). Copied verbatim those would put every bone back where the
  boxman's is and leave the arms off the shoulders, so each key is re-based:
  `newRest + (key - boxmanRest) * scale`, carried through his armature's 0.38 scale and
  scaled by hip height (hips, root) or torso length (shoulders, head).
- **Write** into the source document with glTF-Transform, so its materials and textures
  come through. Unlit materials are made lit (an unlit body glows at night), spec/gloss is
  converted to metal/rough (ps1's rendered black: three no longer reads spec/gloss), and
  the output is compressed as `compress-models.mjs` does (meshopt, WebP). Sizes 280-450 KB,
  ps1 960 KB (its texture); each is fetched only when chosen.

The boxman's GLB in this repo is already meshopt-compressed and there is no original in
history, so the clips are quantised a second time. At 16-bit rotations it does not show.

## Tuning, by render

Every change below was found by rendering all six beside the boxman in idle, run, sprint,
running jump, the hard landing's roll, sitting down and driving (front and side), with a
throwaway three.js page and Playwright:

- **Arm splay** 8-9° down to 4-6°: the boxman's idle already holds his arms out, and the
  extra read as a gunslinger's.
- **Janitor**: the bird rig's wing roots sit a third of a metre below his shoulders and
  its neck is at his chest, so its weights would bend him in the wrong places. It is
  ignored; he is weighted and posed as if unrigged, joints placed by hand. His sleeves
  are twice the boxman's arm (`armRadius` 0.15), and his forearms droop, which the
  landmarks follow; until both, the swing down left a web of sleeve from shoulder to hand.
- **Hoodie (ps1)**: two vertices at its feet are weighted to the top of its head in the
  source. A roll stretched them into black strings to below the ground. A source weight
  onto a bone more than 45 cm from the vertex is now distrusted and the vertex classified
  instead (`reaches`).
- **T-shirt (male PS1)**: his arms hang against his sides, closer than any reach can tell
  apart: one setting dragged a flap of flank after a reaching arm, the other left the
  inside of the arm on the flank. But his arms are separate pieces of mesh, and a piece
  wholly to one side lying along that arm is now given to the arm whole (`armPieces`).

## The game side

- `characterCatalog.ts`: ids, menu labels, URLs (spelled out; Vite bundles only a literal
  `new URL`). `boxmanModel.ts` takes a URL, and now frees textures on dispose, since a
  body can be swapped away.
- `userSettings.character`, validated: an id this build lacks falls back to the boxman.
- The runtime's `setCharacter(id)`. App applies the saved one before the scene mounts, so
  the saved body is the first loaded, not a boxman swapped a moment later. A swap is
  numbered so a slow load overtaken by a later pick is dropped; the old body comes off
  only once the new one is in; the animator's state is the walker's, so a swap mid-stride
  stays mid-stride.
- The menu: a Character list under Player, the worn one pressed.

## Trade-offs and things left undone

In `docs/todo/player-forms.md` (Characters): every body is the boxman's 1.75 m; hands are
mittens (no hand bones in the boxman's skeleton); the two unrigged bodies bend a little
less cleanly; no preview in the menu; no e2e drives the swap.

To re-bake after changing a model or its tuning:

```
mkdir -p /tmp/gltf-tools && cd /tmp/gltf-tools && echo '{}' > package.json
pnpm add @gltf-transform/core@4.5.1 @gltf-transform/extensions@4.5.1 \
  @gltf-transform/functions@4.5.1 meshoptimizer@1.3.0 sharp@0.35.6
node scripts/rig-characters.mjs --tools /tmp/gltf-tools [id ...]
```

## Verification

See the commit and the job report for the counts of `pnpm check` and `pnpm test:lean`.
`pnpm lint` runs out of the default 2 GB Node heap on `nackaRuntime.tsx` in this
environment, the unchanged file at HEAD included; it was run with
`NODE_OPTIONS=--max-old-space-size=8192`.

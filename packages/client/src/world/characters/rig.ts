// Skeleton layout for the character kit (rendered meters, feet at y = 0, facing +Z, character's left = +X).
// One rigid-weighted SkinnedMesh per figure: every vertex belongs to exactly one bone, so the figure animates like a
// jointed puppet but renders in a single draw call.
import * as THREE from 'three';

export const B = {
  root: 0, hips: 1, spine: 2, chest: 3, head: 4,
  uaL: 5, faL: 6, hdL: 7, uaR: 8, faR: 9, hdR: 10,
  thL: 11, shL: 12, ftL: 13, thR: 14, shR: 15, ftR: 16,
  /** Coat-skirt panels: children of the hips that follow the thighs part-way. */
  skL: 17, skR: 18,
  /**
   * Secondary-motion bones (appended; captain-motion.ts drives them with damped springs, only the 'player-captain'
   * model weights vertices to them, every other figure leaves them at identity): hat feather, two bandana tails (head),
   * the necklace bundle (chest) and the baldric pouch (hips).
   */
  feather: 19, tailL: 20, tailR: 21, beads: 22, pouch: 23,
} as const;
export const BONE_COUNT = 24;
export const PARENT: readonly number[] = [-1, 0, 1, 2, 3, 3, 5, 6, 3, 8, 9, 1, 11, 12, 1, 14, 15, 1, 1, 4, 4, 4, 3, 1];

/** Vertical landmarks (m). Head top ≈ CHARACTER_HEIGHT. Chunky stylized proportions (~5 heads tall). */
// Authored for CHARACTER_HEIGHT = HUMAN_HEIGHT * READABILITY_SCALE = 2.1 m (index.ts; not imported to avoid a cycle).
const k = (1.75 * 1.2) / 2.1;
export const Y = {
  ankle: 0.10 * k,
  knee: 0.50 * k,
  hipJoint: 0.93 * k,
  hips: 0.95 * k,
  spine: 1.05 * k,
  chest: 1.30 * k,
  shoulder: 1.52 * k,
  neck: 1.60 * k,
  headTop: 2.06 * k,
};
export const LEN = {
  upperArm: 0.31 * k,
  foreArm: 0.28 * k,
  thigh: Y.hipJoint - Y.knee,
  shin: Y.knee - Y.ankle,
  /** Wrist → grip centre along the hand. */
  grip: 0.08 * k,
};

export interface BuildDims {
  /** Shoulder joint x. */ sh: number;
  /** Chest half width / half depth. */ tw: number; td: number;
  /** Waist half width / depth, belly bulge. */ ww: number; wd: number; belly: number;
  /** Hip joint x. */ hw: number;
  /** Arm / leg half thickness. */ arm: number; leg: number;
}

export const BUILD_DIMS: readonly BuildDims[] = [
  // lean
  { sh: 0.27, tw: 0.2, td: 0.13, ww: 0.17, wd: 0.12, belly: 0, hw: 0.105, arm: 0.068, leg: 0.08 },
  // average
  { sh: 0.31, tw: 0.24, td: 0.15, ww: 0.21, wd: 0.145, belly: 0.015, hw: 0.12, arm: 0.078, leg: 0.09 },
  // broad
  { sh: 0.36, tw: 0.29, td: 0.18, ww: 0.27, wd: 0.19, belly: 0.05, hw: 0.14, arm: 0.094, leg: 0.105 },
  // Appended builds (archetypes.ts; indices 0..2 above never change). 3 slight: youths, assistants, small adults
  { sh: 0.25, tw: 0.185, td: 0.12, ww: 0.155, wd: 0.11, belly: 0, hw: 0.098, arm: 0.06, leg: 0.072 },
  // 4 stocky: short-waisted labourers and smiths
  { sh: 0.33, tw: 0.27, td: 0.17, ww: 0.25, wd: 0.17, belly: 0.03, hw: 0.13, arm: 0.088, leg: 0.098 },
  // 5 heavy: big belly (tavern keepers, well-fed merchants)
  { sh: 0.33, tw: 0.27, td: 0.19, ww: 0.3, wd: 0.22, belly: 0.09, hw: 0.135, arm: 0.084, leg: 0.1 },
  // 6 wiry: narrow-shouldered, thin limbs (elders, hermits, castaways)
  { sh: 0.28, tw: 0.205, td: 0.13, ww: 0.18, wd: 0.12, belly: 0.005, hw: 0.105, arm: 0.062, leg: 0.074 },
  // 7 lean and upright: the weathered sea captain (a ~1.80 m man of fifty): square shoulders, lean waist, long slim limbs
  { sh: 0.30, tw: 0.235, td: 0.142, ww: 0.185, wd: 0.128, belly: 0.006, hw: 0.108, arm: 0.064, leg: 0.077 },
].map((d) => ({ sh: d.sh * k, tw: d.tw * k, td: d.td * k, ww: d.ww * k, wd: d.wd * k, belly: d.belly * k, hw: d.hw * k, arm: d.arm * k, leg: d.leg * k }));

/** Number of builds; Appearance packs only 0..2, archetypes use the appended ones. */
export const BUILD_COUNT = 8;

/** Model-space (rest pose) joint positions for a build. */
export function restJoints(d: BuildDims): THREE.Vector3[] {
  const v = (x: number, y: number) => new THREE.Vector3(x, y, 0);
  return [
    v(0, 0), v(0, Y.hips), v(0, Y.spine), v(0, Y.chest), v(0, Y.neck),
    v(d.sh, Y.shoulder), v(d.sh, Y.shoulder - LEN.upperArm), v(d.sh, Y.shoulder - LEN.upperArm - LEN.foreArm),
    v(-d.sh, Y.shoulder), v(-d.sh, Y.shoulder - LEN.upperArm), v(-d.sh, Y.shoulder - LEN.upperArm - LEN.foreArm),
    v(d.hw, Y.hipJoint), v(d.hw, Y.knee), v(d.hw, Y.ankle),
    v(-d.hw, Y.hipJoint), v(-d.hw, Y.knee), v(-d.hw, Y.ankle),
    v(d.hw, Y.hips + 0.04), v(-d.hw, Y.hips + 0.04),
    // Secondary bones: feather root on the hat, bandana tails at the nape, necklace hang point at the throat, pouch on the left hip.
    v(0.075, 1.985), v(0.035, 1.79), v(-0.035, 1.79), v(0, 1.585), v(d.ww + 0.055, Y.hips + 0.02),
  ];
}

/** Creates the per-instance bone hierarchy (local rest offsets) for a build. Returns bones[0] as the root bone. */
export function createBones(d: BuildDims): { bones: THREE.Bone[]; rest: THREE.Vector3[] } {
  const model = restJoints(d);
  const bones: THREE.Bone[] = [];
  const rest: THREE.Vector3[] = [];
  for (let i = 0; i < BONE_COUNT; i++) {
    const b = new THREE.Bone();
    b.name = `ahoy_${Object.keys(B)[i]}`;
    const p = PARENT[i];
    const local = p < 0 ? model[i].clone() : model[i].clone().sub(model[p]);
    b.position.copy(local);
    rest.push(local);
    if (p >= 0) bones[p].add(b);
    bones.push(b);
  }
  return { bones, rest };
}

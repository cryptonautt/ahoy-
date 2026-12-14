// The Killer Croc game rig: the 51 kept bones, where each comes from in the 617-joint source skeleton, and how every dropped joint collapses
// into a kept one. Pure data and helpers (no files), shared by build-killer-croc.mjs, its clips (killer-croc-clips.mjs) and the tests.
//
// A source joint is "kept" when a bone below names it in `src`. Every other joint collapses into its nearest kept ancestor in the SOURCE tree
// (twist bones into the limb, finger joints into the finger bone, jiggle / chain / skin helper bones into what they hang from), except where
// RULES redirect it (toes, the lower lip and the tongue into the jaw). A bone's new parent is its nearest kept ancestor too, unless `parent`
// says otherwise (the neck chain hangs from the neck, not from the head).

/** side-specific source joint name prefixes (the source names end in a running number, so they are matched by prefix). */
const S = (side) => ({
  clavicle: `Bip01_${side}_Clavicle_`, upper: `Bip01_${side}_UpperArm_`, fore: `Bip01_${side}_Forearm_`, hand: `Bip01_${side}_Hand_`,
  thumb: `Bip01_${side}_Finger0_`,
  fingerBase: [1, 2, 3, 4].map(n => `Bip01_${side}_Finger${n}_`),
  fingerTip: [1, 2, 3, 4].map(n => `Bip01_${side}_Finger${n}1_`),
  thigh: `Bip01_${side}_Thigh_`, shin: `Bip01_${side}_Calf_`, foot: `Bip01_${side}_Foot_`,
  toes: ['A', 'B', 'C', 'D'].map(l => `Toe_${side}_${l}_Skin_001_`),
});

/**
 * Bone table. { name, parent (bone name | null), src: source joint prefix | prefix[] (position = the mean of these joints) | null, at: [x, y, z] when
 * there is no source joint (source metres, before the build's scale and grounding), only?: kept-source prefixes that collapse into it }.
 */
export const BONES = [];
const bone = (name, parent, src, at) => { BONES.push({ name, parent, src, at }); };

bone('root', null, null, [0, 0, -0.49]);
bone('hips', 'root', 'Bip01_Pelvis_010');
bone('spine1', 'hips', 'Bip01_Spine1_012');
bone('spine2', 'spine1', 'Bip01_Spine3_014');
bone('spine3', 'spine2', 'Bip01_Spine5_016');
bone('neck', 'spine3', 'Bip01_Neck_017');
bone('head', 'neck', 'Bip01_Head_018');
bone('jaw', 'head', 'FcFX_Jaw_036');
bone('chain_neck1', 'neck', 'Flappy_Chain_Neck_001_');
bone('chain_neck2', 'chain_neck1', 'Flappy_Chain_Neck_005_');
for (const [side, k] of [['L', 'L'], ['R', 'R']]) {
  const s = S(k);
  bone(`clavicle_${side}`, 'spine3', s.clavicle);
  bone(`upperarm_${side}`, `clavicle_${side}`, s.upper);
  bone(`forearm_${side}`, `upperarm_${side}`, s.fore);
  bone(`hand_${side}`, `forearm_${side}`, s.hand);
  bone(`thumb_${side}`, `hand_${side}`, s.thumb);
  bone(`fingers_${side}`, `hand_${side}`, s.fingerBase);
  bone(`fingertips_${side}`, `fingers_${side}`, s.fingerTip);
}
for (const side of ['L', 'R']) {
  const s = S(side);
  bone(`thigh_${side}`, 'hips', s.thigh);
  bone(`shin_${side}`, `thigh_${side}`, s.shin);
  bone(`foot_${side}`, `shin_${side}`, s.foot);
  bone(`toe_${side}`, `foot_${side}`, s.toes);
}
for (let i = 1; i <= 8; i++) bone(`tail${i}`, i === 1 ? 'hips' : `tail${i - 1}`, `Tail_Rig_Skin_00${i}_`);
bone('belt_chain1', 'hips', 'Flappy_R_Chain_Waist_000_');
bone('belt_chain2', 'belt_chain1', 'Flappy_R_Chain_Waist_007_');
// the loincloth hangs from four bones at the waist (the cloth is re-weighted to them by height and angle; see CLOTH)
export const CLOTH = { centre: [0, 0.5], pivotY: 1.34, radius: 0.46, hemY: 0.5, share: 0.7, sectors: ['F', 'L', 'B', 'R'] };
CLOTH.sectors.forEach((n, i) => {
  const a = i * Math.PI / 2;     // F = +Z, L = +X, B = -Z, R = -X
  bone(`cloth_${n}`, 'hips', null, [Math.sin(a) * CLOTH.radius, CLOTH.pivotY, -0.49 + Math.cos(a) * CLOTH.radius]);
});

export const BONE_NAMES = BONES.map(b => b.name);
export const boneIndex = (n) => BONE_NAMES.indexOf(n);
export const BONE_COUNT = BONES.length;

/** Source joints that are redirected before the plain "nearest kept ancestor" rule: [name regex, bone]. */
export const RULES = [
  [/^FcFX_(Mouth_0[678]|Mouth_Chin|Tongue)/, 'jaw'],
  [/^(Toe_L_|Bip01_L_Toe0)/, 'toe_L'], [/^(Toe_R_|Bip01_R_Toe0)/, 'toe_R'],
];

/**
 * Map every source joint to a kept bone. `names` = source joint names (index = skin joint), `parent` = parent joint index or -1.
 * Returns Int16Array (bone index per source joint, -1 when no kept ancestor).
 */
export function collapseMap(names, parent) {
  const keptOf = new Map();
  BONES.forEach((b, bi) => { if (!b.src) return; for (const p of [].concat(b.src)) { const k = names.findIndex(n => n.startsWith(p)); if (k < 0) throw new Error('source joint not found: ' + p); keptOf.set(k, bi); } });
  const out = new Int16Array(names.length).fill(-1);
  const order = names.map((_, i) => i);
  const depth = (i) => { let d = 0; for (let p = parent[i]; p >= 0; p = parent[p]) d++; return d; };
  order.sort((a, b) => depth(a) - depth(b));
  for (const i of order) {
    let v = keptOf.has(i) ? keptOf.get(i) : null;
    if (v === null) for (const [re, bn] of RULES) if (re.test(names[i])) { v = boneIndex(bn); break; }
    if (v === null) v = parent[i] >= 0 ? out[parent[i]] : -1;
    out[i] = v;
  }
  // a bone with no source joint (root, cloth) never gets weights from the map; anything that fell to the root goes to the hips
  for (let i = 0; i < out.length; i++) if (out[i] === boneIndex('root')) out[i] = boneIndex('hips');
  return out;
}

/** Skeleton of the bind pose: world position of every bone given the source joints' world positions (metres). */
export function bonePositions(names, worldPos) {
  return BONES.map(b => {
    if (!b.src) return b.at.slice();
    const ps = [].concat(b.src).map(p => worldPos[names.findIndex(n => n.startsWith(p))]);
    const m = [0, 0, 0]; for (const p of ps) for (let c = 0; c < 3; c++) m[c] += p[c] / ps.length;
    return m;
  });
}

/** The tail's resting curve: the source tail sinks 2.4 m below its root; the game bind pose bends it level, its tip just clear of the ground. Degrees below horizontal per segment. */
export const TAIL_PITCH = [44, 33, 23, 15, 8, 4, 1];

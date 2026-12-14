// The German Shepherd's sitting and scratching poses, authored as world-space bone rotations (scripts/lib/pose-bake.mjs) and tuned
// against the ground: the front paws stay where they stand (the shoulders do not move), the haunches and the hocks rest on the floor, the hind
// paws lie forward. Angles are degrees about the world axes of the shepherd's frame (+X forward, +Y up, Z across; +Z turns the front of a
// bone up, +X rolls a bone to the dog's right... see pose-bake.mjs). All numbers were tuned by solving the skeleton and by looking at renders.
import * as THREE from 'three';

const FRONT = ['shoulder', 'front_thigh', 'front_shin', 'front_foot', 'front_toe'];
const NAME = {
  shoulder: s => `shoulder.${s}_${s === 'L' ? 23 : 28}`, front_thigh: s => `front_thigh.${s}_${s === 'L' ? 22 : 27}`, front_shin: s => `front_shin.${s}_${s === 'L' ? 21 : 26}`,
  front_foot: s => `front_foot.${s}_${s === 'L' ? 20 : 25}`, front_toe: s => `front_toe.${s}_${s === 'L' ? 19 : 24}`,
  thigh: s => `thigh.${s}_${s === 'L' ? 40 : 44}`, shin: s => `shin.${s}_${s === 'L' ? 39 : 43}`, foot: s => `foot.${s}_${s === 'L' ? 38 : 42}`, toe: s => `toe.${s}_${s === 'L' ? 37 : 41}`,
};
export const SIT = { hip: 52, back: [50, 48, 44, 38], neck: [30, 22], head: 6, thigh: 78, shin: 4, foot: 78, tail: [-18, -10, -4, 0] };

/** The sitting pose for a solver; `over` replaces entries of SIT (and `extra` adds bone rotations, e.g. for the scratch). */
export function sitPose(S, over = {}, extra = {}) {
  const a = { ...SIT, ...over };
  const rot = {
    'spine.004_45': { z: a.hip },
    'spine.005_34': { z: a.back[0] }, 'spine.006_33': { z: a.back[1] }, 'spine.007_32': { z: a.back[2] }, 'spine.008_31': { z: a.back[3] },
    'spine.009_18': { z: a.neck[0] }, 'spine.010_17': { z: a.neck[1] }, 'Head_16': { z: a.head },
    'spine.003_5': { z: a.tail[0] }, 'spine.002_4': { z: a.tail[1] }, 'spine.001_3': { z: a.tail[2] }, 'spine_2': { z: a.tail[3] },
  };
  for (const s of ['L', 'R']) {
    for (const f of FRONT) rot[NAME[f](s)] = {};                     // the front legs keep their world orientation: straight down
    rot[NAME.thigh(s)] = { z: a.thigh }; rot[NAME.shin(s)] = { z: a.shin }; rot[NAME.foot(s)] = { z: a.foot }; rot[NAME.toe(s)] = {};
  }
  for (const [k, v] of Object.entries(extra)) rot[k] = { ...(rot[k] ?? {}), ...v };
  // keep the shoulders where they stand: translate the root so the left shoulder joint is back at its rest place
  const rest = S.solve({}), want = S.pos(rest, NAME.front_thigh('L'));
  const probe = S.solve({ rot, root: [0, 0, 0] }), got = S.pos(probe, NAME.front_thigh('L'));
  return { rot, root: [want.x - got.x, want.y - got.y, want.z - got.z], names: NAME };
}
export const legName = NAME;

// ───────── the scratch: the left hind paw reaches up to the neck behind the ear ─────────
const ease = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, w) => a + (b - a) * w;
const mixArr = (a, b, w) => a.map((v, i) => mix(v, b[i], w));
export { ease, mix, mixArr };

/**
 * While scratching the dog sits as before, lowers and turns its head to the left toward the paw, and the left hind paw reaches up to its
 * flank behind the left shoulder (the hind leg is about 2.6 long and the sitting head 3 high, so the ear itself is out of reach).
 */
export const SCRATCH_HEAD = { neck: [-10, -22], head: -25, back: [48, 44, 38, 30] };
export const headExtra = { 'spine.009_18': { y: 24, x: -8 }, 'spine.010_17': { y: 22, x: -8 }, 'Head_16': { y: 16, x: -12 } };

/** Search the left hind leg's angles that put the toe at the scratch spot. */
export function scratchAngles(S) {
  const over0 = { ...SCRATCH_HEAD }, base = sitPose(S, over0, headExtra), so0 = S.solve(base);
  const sh0 = S.pos(so0, legName.front_thigh('L'));
  const target = sh0.clone().add(new THREE.Vector3(-0.55, 0.45, -0.2));
  let best = null;
  for (let th = 60; th <= 170; th += 5) for (let sh = -60; sh <= 230; sh += 10) for (let ft = -40; ft <= 190; ft += 10) {
    const p = sitPose(S, { ...over0, thigh: th }, { ...headExtra, [legName.shin('L')]: { z: sh }, [legName.foot('L')]: { z: ft } });
    const so = S.solve(p), toe = S.pos(so, legName.toe('L')), knee = S.pos(so, legName.shin('L'));
    // the toe at the spot, the knee out in front of the haunch and not up past the shoulder
    const e = toe.distanceTo(target) + 0.2 * Math.max(0, knee.y - sh0.y);
    if (!best || e < best.e) best = { e, th, sh, ft };
  }
  return { ...best, target: target.toArray() };
}

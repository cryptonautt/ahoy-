// Domestic animals: rigging the rat. 'Low poly Realistic Rat 3d model free' is ONE static mesh (a rat rearing up on its hind legs,
// tail curled on the floor, whiskers as separate shells). To walk it, a small skeleton is laid inside it by hand (positions in the
// mesh's own units; the rat faces -x, up is +y, its left is +z) and every vertex is bound to the nearest bones by capsule
// distance with a smooth falloff, at most four influences, weights summing to 1. Pure and deterministic: the same vertices always
// give the same binding. The weights are computed once per page and cached (domestic-assets.ts).
export interface RatBone {
  name: string; parent: number;
  /** Joint position (the bone's head) in mesh units, and where the bone points (its tail; for chains: the next joint). */
  head: [number, number, number]; tail: [number, number, number];
  /** Capsule radius (mesh units) inside which the bone owns the vertices; weights fall off smoothly to zero at 2.2 x this. */
  r: number;
}

/** The rat's body sits at z = -0.235 in the mesh (its left is +z): the mid-line of the skeleton. */
export const RAT_ZC = -0.235;
const mirror = (n: string, p: number, h: [number, number, number], t: [number, number, number], r: number, side: 'L' | 'R'): RatBone => {
  const s = side === 'L' ? 1 : -1;
  return { name: `${n}.${side}`, parent: p, head: [h[0], h[1], RAT_ZC + h[2] * s], tail: [t[0], t[1], RAT_ZC + t[2] * s], r };
};

// Order matters: parents come before children (indices are bone indices).
const B: RatBone[] = [
  { name: 'hips', parent: -1, head: [0.37, 0.24, RAT_ZC], tail: [0.26, 0.34, RAT_ZC], r: 0.15 },
  { name: 'spine', parent: 0, head: [0.26, 0.34, RAT_ZC], tail: [0.10, 0.45, RAT_ZC], r: 0.15 },
  { name: 'chest', parent: 1, head: [0.10, 0.45, RAT_ZC], tail: [-0.03, 0.57, RAT_ZC], r: 0.12 },
  { name: 'head', parent: 2, head: [-0.03, 0.57, RAT_ZC], tail: [-0.34, 0.71, RAT_ZC], r: 0.09 },
];
// tail: a chain of six along the curl the tail lies in (it leaves the rump, goes round to the +z side and back along the floor)
const TAIL: [number, number, number][] = [[0.44, 0.17, RAT_ZC], [0.43, 0.04, -0.2], [0.40, 0.04, 0.0], [0.30, 0.05, 0.25], [0.12, 0.056, 0.44], [-0.1, 0.067, 0.39], [-0.5, 0.044, 0.25]];
for (let i = 0; i < 6; i++) B.push({ name: `tail${i}`, parent: i === 0 ? 0 : B.length - 1, head: TAIL[i]!, tail: TAIL[i + 1]!, r: 0.035 });
for (const side of ['L', 'R'] as const) {
  const fu = B.length;
  B.push(mirror('foreUpper', 2, [0.04, 0.40, 0.09], [0.0, 0.32, 0.09], 0.04, side));
  B.push(mirror('foreLower', fu, [0.0, 0.32, 0.09], [-0.05, 0.27, 0.09], 0.035, side));
  B.push(mirror('forePaw', fu + 1, [-0.05, 0.27, 0.09], [-0.08, 0.25, 0.09], 0.035, side));
  const hu = B.length;
  B.push(mirror('thigh', 0, [0.33, 0.27, 0.19], [0.18, 0.15, 0.2], 0.08, side));
  B.push(mirror('shin', hu, [0.18, 0.15, 0.2], [0.25, 0.10, 0.19], 0.045, side));
  B.push(mirror('hindFoot', hu + 1, [0.25, 0.10, 0.19], [0.01, 0.07, 0.19], 0.045, side));
}
export const RAT_BONES: readonly RatBone[] = B;

const smoothstep = (a: number, b: number, v: number): number => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Squared distance from p to the segment a-b. */
function segDist2(px: number, py: number, pz: number, a: [number, number, number], b: [number, number, number]): number {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const l2 = abx * abx + aby * aby + abz * abz || 1e-9;
  const t = Math.min(1, Math.max(0, ((px - a[0]) * abx + (py - a[1]) * aby + (pz - a[2]) * abz) / l2));
  const dx = px - (a[0] + abx * t), dy = py - (a[1] + aby * t), dz = pz - (a[2] + abz * t);
  return dx * dx + dy * dy + dz * dz;
}

export interface RatSkin { index: Uint16Array; weight: Float32Array; bones: number }

/** Bind every vertex (positions: x y z, mesh units) to at most 4 bones. */
export function skinRat(positions: ArrayLike<number>, bones: readonly RatBone[] = RAT_BONES): RatSkin {
  const n = positions.length / 3;
  const index = new Uint16Array(n * 4), weight = new Float32Array(n * 4);
  const w = new Float32Array(bones.length);
  for (let v = 0; v < n; v++) {
    const x = positions[v * 3]!, y = positions[v * 3 + 1]!, z = positions[v * 3 + 2]!;
    let nearest = 0, nd = Infinity;
    for (let b = 0; b < bones.length; b++) {
      const bo = bones[b]!, d = Math.sqrt(segDist2(x, y, z, bo.head, bo.tail));
      const f = 1 - smoothstep(bo.r, bo.r * 2.2, d);
      w[b] = f * f * f;
      if (d - bo.r < nd) { nd = d - bo.r; nearest = b; }
    }
    // the four strongest
    const top = [-1, -1, -1, -1];
    for (let k = 0; k < 4; k++) {
      let bi = -1, bw = 1e-4;
      for (let b = 0; b < bones.length; b++) if (w[b]! > bw && !top.includes(b)) { bw = w[b]!; bi = b; }
      top[k] = bi;
    }
    let sum = 0;
    for (let k = 0; k < 4; k++) { const b = top[k]!; if (b >= 0) sum += w[b]!; }
    if (sum <= 0) { index[v * 4] = nearest; weight[v * 4] = 1; continue; }
    for (let k = 0; k < 4; k++) { const b = top[k]!; if (b >= 0) { index[v * 4 + k] = b; weight[v * 4 + k] = w[b]! / sum; } }
  }
  return { index, weight, bones: bones.length };
}

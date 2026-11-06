// Joint skinning for the reference-cast bodies: post-process run on the merged geometry (see buildReferenceBody).
// Every part is sculpted rigidly weighted to one bone (sculpt.ts); this pass blends weights between a bone and its
// parent near a joint so elbows, knees, shoulders, hips, wrists, ankles and the neck bend smoothly instead of like a
// jointed puppet. Deterministic, O(vertices), keeps skinIndex/skinWeight as 4-wide attributes whose weights sum to 1,
// and leaves the coat-skirt bones (skL/skR), the root, and everything weighted to them untouched (figure.ts samples them).
//
// The weights depend only on a vertex's position, its own bone and its shading surface (never on which part it came
// from), so overlapping parts on different bones get the same blend where they meet and seams close up when bent.
// Per joint (child bone c, parent p = PARENT[c], rest joint J, unit axis a pointing into the child):
//   t      = (v - J)·a                       signed distance along the limb, + into the child
//   ramp   = smoothstep(center-band, center+band, t)   the child's share at that point (0.5 at `center`)
//   radial = distance from the limb axis, normalised by the limb's half thickness; it fades the blend out smoothly so
//            pouches, sash ends, cuff flares and toes that sit near a joint but off the limb keep their own bone.
//   child-owned vertex:  parent share = (1 - ramp) · radialFade
//   parent-owned vertex: child share  = min(ramp, cap) · radialFade · reachFade
// `reach` fades parent-owned blending back to rigid a short way past the joint and `cap` limits it, so at the shoulder
// and hip the chest flank / pelvis under the joint (which lies inside the limb's radius in rest pose) is not dragged
// along with the arm or thigh. Hair (head bone) is never blended, so braids and beards keep following the head.
import type * as T from 'three';
import { B, BONE_COUNT, PARENT, restJoints, type BuildDims } from './rig';
import { CHARACTER_SURFACES } from './materials';

interface JointSpec {
  /** Child bone of the joint; the parent is PARENT[child]. */
  child: number;
  /** Bone whose rest joint the axis points at (-1: continue the parent → child direction). */
  tip: number;
  /** Ramp centre offset along the axis (m) and half width (m). */
  center: number; band: number;
  /** Limb half thickness across the axis (m): x-ish and z-ish (perpendicular frame). */
  rx: number; rz: number;
  /** Radial fade (in units of rx/rz): full blend inside rIn, rigid beyond rOut. */
  rIn: number; rOut: number;
  /** Parent-owned vertices: max child share, and how far past the centre (m) they may blend before fading out. */
  cap: number; reach: number; soft: number;
}

function jointSpecs(d: BuildDims): JointSpec[] {
  const out: JointSpec[] = [];
  const j = (child: number, tip: number, center: number, band: number, rx: number, rz: number, rIn: number, rOut: number, cap = 1, reach = band, soft = band) =>
    out.push({ child, tip, center, band, rx, rz, rIn, rOut, cap, reach, soft });
  // Trunk (the arms/legs are other bones, so only torso parts take part).
  // Waist: ramp centred 5 cm above the spine joint so the belt, buckle and sash knot stay rigid on the hips.
  j(B.spine, B.chest, 0.05, 0.06, d.ww, d.wd + d.belly, 1.25, 1.65);
  j(B.chest, B.head, 0, 0.07, d.tw, d.td + 0.02, 1.2, 1.6);
  // Neck: the chest-owned neck tube twists with the head up to the jaw; collars and hair stay put.
  j(B.head, -1, 0.02, 0.045, 0.075, 0.075, 1.1, 1.5, 1, 0.1, 0.05);
  for (const [ua, fa, hd] of [[B.uaL, B.faL, B.hdL], [B.uaR, B.faR, B.hdR]]) {
    // Shoulder: capped and short-reach on the chest side so the flank under the armpit stays with the chest.
    j(ua, fa, 0, 0.06, d.arm * 1.25, d.arm * 1.25, 1.0, 1.5, 0.5, 0.02, 0.05);
    j(fa, hd, 0, 0.08, d.arm * 1.2, d.arm * 1.2, 1.1, 1.6);
    j(hd, -1, 0.005, 0.035, d.arm, d.arm, 1.2, 1.7);
  }
  for (const [th, sh, ft] of [[B.thL, B.shL, B.ftL], [B.thR, B.shR, B.ftR]]) {
    // Hip: capped like the shoulder so the pelvis / crotch doesn't follow the thighs wholesale.
    j(th, sh, 0.01, 0.06, d.leg * 1.3, d.leg * 1.3, 0.8, 1.3, 0.5, 0.03, 0.05);
    // Knee: the ramp sits above the joint (y ≈ knee+0.085 … knee−0.005) so boot tops, cuffs and rings just under the
    // knee stay rigid with the shin instead of shearing when the leg folds.
    j(sh, ft, -0.04, 0.045, d.leg * 1.2, d.leg * 1.2, 1.15, 1.6);
    // Ankle: tight radius so the toe and heel stay rigid foot.
    j(ft, -1, 0, 0.035, d.leg, d.leg, 1.0, 1.45);
  }
  return out;
}

/** Per-joint numeric table: J(3) a(3) u(3) w(3) center band 1/rx 1/rz rIn rOut cap reach soft = 21 floats. */
const STRIDE = 21;
const HAIR_ROUGH = CHARACTER_SURFACES.hair[0], HAIR_COAT = CHARACTER_SURFACES.hair[2];
/** Max child joints per bone (chest: head, uaL, uaR). */
const MAX_CHILD = 3;
// Bone indices as plain module constants for the hot loop.
const ROOT = B.root, HEAD = B.head, SKL = B.skL, SKR = B.skR, BONES = BONE_COUNT;

type Arr = ArrayLike<number> & { [i: number]: number };

/** In-place: blends the rigid one-bone weights of `geo` across the limb and trunk joints of build `dims`. */
export function smoothJointWeights(geo: T.BufferGeometry, dims: BuildDims): void {
  const pos = geo.getAttribute('position'), si = geo.getAttribute('skinIndex'), sw = geo.getAttribute('skinWeight');
  if (!pos || !si || !sw || si.itemSize !== 4 || sw.itemSize !== 4 || pos.itemSize !== 3) return;
  const inter = (a: object) => (a as { isInterleavedBufferAttribute?: boolean }).isInterleavedBufferAttribute === true;
  if (inter(pos) || inter(si) || inter(sw)) return;
  const surf = geo.getAttribute('characterSurface');
  const S = surf && surf.itemSize === 3 && !inter(surf) ? (surf as T.BufferAttribute).array : null;

  const specs = jointSpecs(dims), rest = restJoints(dims);
  const tab = new Float64Array(specs.length * STRIDE);
  /** Joint index whose child is bone b, or -1. */
  const ownJoint = new Int32Array(BONE_COUNT).fill(-1);
  /** Joints whose parent is bone b: count, then up to MAX_CHILD joint indices. */
  const childCount = new Int32Array(BONE_COUNT), childJoint = new Int32Array(BONE_COUNT * MAX_CHILD);
  const jointChild = new Int32Array(specs.length), parentOf = new Int32Array(PARENT);
  specs.forEach((s, k) => {
    const J = rest[s.child], p = PARENT[s.child];
    let ax: number, ay: number, az: number;
    if (s.tip >= 0) { ax = rest[s.tip].x - J.x; ay = rest[s.tip].y - J.y; az = rest[s.tip].z - J.z; }
    else { ax = J.x - rest[p].x; ay = J.y - rest[p].y; az = J.z - rest[p].z; }
    const al = Math.hypot(ax, ay, az) || 1; ax /= al; ay /= al; az /= al;
    // u: model +X made perpendicular to the axis (falls back to +Z); w = a x u.
    let ux = 1 - ax * ax, uy = -ax * ay, uz = -ax * az;
    let ul = Math.hypot(ux, uy, uz);
    if (ul < 1e-4) { ux = -az * ax; uy = -az * ay; uz = 1 - az * az; ul = Math.hypot(ux, uy, uz); }
    ux /= ul; uy /= ul; uz /= ul;
    const wx = ay * uz - az * uy, wy = az * ux - ax * uz, wz = ax * uy - ay * ux;
    tab.set([J.x, J.y, J.z, ax, ay, az, ux, uy, uz, wx, wy, wz, s.center, s.band, 1 / s.rx, 1 / s.rz, s.rIn, s.rOut, s.cap, s.reach, s.soft], k * STRIDE);
    ownJoint[s.child] = k; jointChild[k] = s.child;
    childJoint[p * MAX_CHILD + childCount[p]++] = k;
  });
  blendKernel(pos.count, (pos as T.BufferAttribute).array, (si as T.BufferAttribute).array as Arr, (sw as T.BufferAttribute).array as Arr,
    S, tab, ownJoint, childCount, childJoint, jointChild, parentOf);
  si.needsUpdate = true; sw.needsUpdate = true;
}

// Scratch for up to 1 own + 3 child joints: (bone, weight) pairs.
const fb = new Int32Array(4), fw = new Float64Array(4);

/** Hot loop, kept monomorphic over typed arrays (no property access) so it optimises once. */
function blendKernel(n: number, P: ArrayLike<number>, I: Arr, W: Arr, S: ArrayLike<number> | null, tab: Float64Array,
  ownJoint: Int32Array, childCount: Int32Array, childJoint: Int32Array, jointChild: Int32Array, parentOf: Int32Array): void {
  for (let i = 0; i < n; i++) {
    const i4 = i * 4;
    const own = I[i4];
    // Only rigid vertices are touched; skirt panels and root never.
    if (W[i4] !== 1 || own === ROOT || own === SKL || own === SKR || own >= BONES) continue;
    const oj = ownJoint[own], nc = childCount[own];
    if (oj < 0 && nc === 0) continue;
    // Hair and beards on the head bone stay rigid with the head.
    if (own === HEAD && S !== null && Math.abs(S[i * 3] - HAIR_ROUGH) < 0.005 && Math.abs(S[i * 3 + 2] - HAIR_COAT) < 0.003) continue;
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
    let nf = 0, total = 0;
    // Pulled back toward the parent across this bone's own joint.
    if (oj >= 0) {
      const o = oj * STRIDE;
      const dx = x - tab[o], dy = y - tab[o + 1], dz = z - tab[o + 2];
      const t = dx * tab[o + 3] + dy * tab[o + 4] + dz * tab[o + 5];
      const c = tab[o + 12], b = tab[o + 13];
      const keepChild = smooth(c - b, c + b, t);
      if (keepChild < 0.9999) {
        const ru = (dx * tab[o + 6] + dy * tab[o + 7] + dz * tab[o + 8]) * tab[o + 14];
        const rw = (dx * tab[o + 9] + dy * tab[o + 10] + dz * tab[o + 11]) * tab[o + 15];
        const f = (1 - keepChild) * (1 - smooth(tab[o + 16], tab[o + 17], Math.sqrt(ru * ru + rw * rw)));
        if (f > 1e-4) { fb[nf] = parentOf[own]; fw[nf++] = f; total += f; }
      }
    }
    // Pulled forward toward a child across each of this bone's child joints.
    for (let m = 0; m < nc; m++) {
      const k = childJoint[own * MAX_CHILD + m], o = k * STRIDE;
      const dx = x - tab[o], dy = y - tab[o + 1], dz = z - tab[o + 2];
      const t = dx * tab[o + 3] + dy * tab[o + 4] + dz * tab[o + 5];
      const c = tab[o + 12], b = tab[o + 13];
      const reach = tab[o + 19];
      if (t <= c - b || t - c >= reach + tab[o + 20]) continue;
      const ramp = smooth(c - b, c + b, t);
      const ru = (dx * tab[o + 6] + dy * tab[o + 7] + dz * tab[o + 8]) * tab[o + 14];
      const rw = (dx * tab[o + 9] + dy * tab[o + 10] + dz * tab[o + 11]) * tab[o + 15];
      const f = Math.min(ramp, tab[o + 18]) * (1 - smooth(tab[o + 16], tab[o + 17], Math.sqrt(ru * ru + rw * rw)))
        * (1 - smooth(reach, reach + tab[o + 20], t - c));
      if (f > 1e-4) { fb[nf] = jointChild[k]; fw[nf++] = f; total += f; }
    }
    if (nf === 0) continue;
    // Foreign shares sum to at most 1; the own bone keeps the rest. Own bone stays in slot 0, then up to 3 others by
    // weight (ties by bone index: deterministic).
    const scale = total > 1 ? 1 / total : 1;
    for (let a = 1; a < nf; a++) for (let q = a; q > 0 && (fw[q] > fw[q - 1] || (fw[q] === fw[q - 1] && fb[q] < fb[q - 1])); q--) {
      const tw = fw[q]; fw[q] = fw[q - 1]; fw[q - 1] = tw; const tb = fb[q]; fb[q] = fb[q - 1]; fb[q - 1] = tb;
    }
    const ownW = 1 - total * scale;
    if (ownW > 1e-5) {
      const keep = nf < 3 ? nf : 3;
      let kept = ownW;
      for (let m = 0; m < keep; m++) kept += fw[m] * scale;
      const norm = 1 / kept;
      let others = 0;
      for (let m = 0; m < 3; m++) {
        if (m < keep) { const v = Math.fround(fw[m] * scale * norm); I[i4 + 1 + m] = fb[m]; W[i4 + 1 + m] = v; others += v; }
        else { I[i4 + 1 + m] = 0; W[i4 + 1 + m] = 0; }
      }
      W[i4] = 1 - others;
    } else {
      // Fully handed over (deep inside the neighbour): the heaviest neighbour takes slot 0 and the remainder.
      let kept = 0;
      for (let m = 0; m < nf; m++) kept += fw[m];
      const norm = 1 / kept;
      let others = 0;
      for (let m = 1; m < 4; m++) {
        if (m < nf) { const v = Math.fround(fw[m] * norm); I[i4 + m] = fb[m]; W[i4 + m] = v; others += v; }
        else { I[i4 + m] = 0; W[i4 + m] = 0; }
      }
      I[i4] = fb[0]; W[i4] = 1 - others;
    }
  }
}

function smooth(e0: number, e1: number, x: number): number {
  if (x <= e0) return 0;
  if (x >= e1) return 1;
  const c = (x - e0) / (e1 - e0);
  return c * c * (3 - 2 * c);
}

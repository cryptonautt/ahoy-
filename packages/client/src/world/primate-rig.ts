// Procedural rig for the chimpanzee (and the gorilla made from it). Pure numbers: no WebGL, no DOM, so Node tests run it on the REAL
// model file.
//
// The source model (public/models/animals/chimpanzee.glb, from "Chimpanzee monkey 3D model free", see CREDITS.md) is ONE static
// mesh of 25,835 vertices: no skin, no skeleton, no animation. Measured: a standing T-pose, +Y up, the face looks toward +X, the
// arms run along +-Z (span 1.0, so Z is the lateral axis), feet flat at y = -0.345, height 0.69, head top y = 0.345. The right-hand
// side of the character is +Z (the game faces +Z with the left hand on +X, so mesh -Z becomes game +X, see toGame()).
// Joints were measured by slicing the vertex cloud along each limb (centroids and extents per slice, see JOINTS_MESH).
//
// The rig: 22 bones (pelvis, three spine bones, neck, head, and per side upper arm, forearm, hand, fingers (the knuckle pivot at the
// finger bases), thigh, shin, foot, toe). Smooth skin weights come from the distance of each vertex to the bones' capsules: a bone
// takes weight in proportion to 1 - smoothstep(0, blend, distance - nearest distance), at most four influences, normalised;
// hands, fingers, feet and toes use a very narrow blend so they stay rigid. Deterministic: same input, same output.
//
// The gorilla shares the mesh and skeleton: BEFORE skinning, every vertex is re-proportioned by its bone weights (each bone scales the
// offset from its own joint along its own axes: torso longer, deeper and wider, arms longer and thicker, legs shorter and thicker,
// bigger hands, smaller head), the skeleton joints are re-derived through the same bone transforms (so the joints stay inside the
// skin), then a belly, a back hump and a sagittal crest are pushed out. No gorilla model file exists in the repo: this is a
// re-proportioned chimpanzee. A gorilla.glb with the same bone names would be a drop-in replacement (see primates.ts).

export type Species = 'chimpanzee' | 'gorilla';
export type V3 = [number, number, number];

/** Bone indices. Left = +X in the game. */
export const BONE = {
  pelvis: 0, spine1: 1, spine2: 2, chest: 3, neck: 4, head: 5,
  upperarmL: 6, forearmL: 7, handL: 8, fingersL: 9, thighL: 10, shinL: 11, footL: 12, toeL: 13,
  upperarmR: 14, forearmR: 15, handR: 16, fingersR: 17, thighR: 18, shinR: 19, footR: 20, toeR: 21,
} as const;
export const BONE_COUNT = 22;
export const BONE_NAMES: readonly string[] = [
  'pelvis', 'spine1', 'spine2', 'chest', 'neck', 'head',
  'upperarm.L', 'forearm.L', 'hand.L', 'fingers.L', 'thigh.L', 'shin.L', 'foot.L', 'toe.L',
  'upperarm.R', 'forearm.R', 'hand.R', 'fingers.R', 'thigh.R', 'shin.R', 'foot.R', 'toe.R',
];
/** Per side: index offset of the limb bones (L = 0, R = 8). */
export const side = (s: 0 | 1): { upperarm: number; forearm: number; hand: number; fingers: number; thigh: number; shin: number; foot: number; toe: number } => {
  const o = s * 8;
  return { upperarm: 6 + o, forearm: 7 + o, hand: 8 + o, fingers: 9 + o, thigh: 10 + o, shin: 11 + o, foot: 12 + o, toe: 13 + o };
};
const PARENT: readonly number[] = [-1, 0, 1, 2, 3, 4, 3, 6, 7, 8, 0, 10, 11, 12, 3, 14, 15, 16, 0, 18, 19, 20];
/** Rigid bones: hands, fingers, feet, toes (a very narrow blend at their boundary). */
const RIGID = new Set<number>([8, 9, 12, 13, 16, 17, 20, 21]);

// ───────── The measured joints (mesh space, right side = +Z; the left side mirrors Z) ─────────

/** Joint positions measured on the mesh (units of the file). `tip` ends are the segment ends that are not another bone's joint. */
const J = {
  pelvis: [-0.03, 0.0, 0], spine1: [-0.03, 0.065, 0], spine2: [-0.03, 0.125, 0], chest: [-0.025, 0.19, 0], neck: [-0.02, 0.205, 0], head: [-0.005, 0.228, 0], headTip: [0.0, 0.345, 0],
  upperarm: [-0.04, 0.195, 0.115], forearm: [-0.035, 0.19, 0.245], hand: [-0.01, 0.18, 0.375], fingers: [0.01, 0.175, 0.43], fingerTip: [0.02, 0.17, 0.5],
  thigh: [-0.03, -0.01, 0.06], shin: [-0.04, -0.165, 0.06], foot: [-0.04, -0.295, 0.065], toe: [0.02, -0.33, 0.07], toeTip: [0.07, -0.34, 0.075],
} as const satisfies Record<string, V3>;
/** The mesh the joints were measured on (bbox height); other sizes scale the joints by height / MEASURED_HEIGHT. */
const MEASURED_HEIGHT = 0.6908;
/** Capsule radius per bone (mesh units) used for the skin weights. */
const RADIUS: readonly number[] = [0.085, 0.08, 0.08, 0.095, 0.06, 0.1, 0.035, 0.028, 0.03, 0.025, 0.05, 0.04, 0.035, 0.03, 0.035, 0.028, 0.03, 0.025, 0.05, 0.04, 0.035, 0.03];
/** Blend width (mesh units) of the skin weights, and the narrow one used next to rigid bones. */
const BLEND = 0.035, BLEND_RIGID = 0.012;

export interface BoneDef {
  name: string; parent: number;
  /** Rest joint position (game space, metres: +Z forward, +X left, feet on y = 0, pelvis at x = z = 0). */
  head: V3;
  /** The rest end of the bone (the child joint, or a tip). */
  tail: V3;
  /** Rest offset from the parent's joint (the bone's local rest position). */
  local: V3;
  length: number;
}
export interface SkeletonDef {
  species: Species;
  bones: BoneDef[];
  /** Bounding box of the skinned mesh (game space). */
  bounds: { min: V3; max: V3 };
  scale: number;
}
export interface PrimateMesh {
  positions: Float32Array; normals: Float32Array; uvs: Float32Array; index: Uint32Array;
  skinIndex: Uint16Array; skinWeight: Float32Array;
  skeleton: SkeletonDef;
  /** Per vertex 0..1: back saddle (silverback) and bare skin (face, hands, feet: darker on a gorilla). */
  saddle: Float32Array; skin: Float32Array;
}
export interface SourceMesh { positions: ArrayLike<number>; normals: ArrayLike<number>; uvs: ArrayLike<number>; index: ArrayLike<number> }

// ───────── Species ─────────

export interface SpeciesSpec {
  /** Metres per mesh unit. */
  scale: number;
  /** Multipliers on the mesh proportions. */
  torso: { len: number; depth: number; width: number };
  neck: { len: number; thick: number };
  arm: { len: number; thick: number };
  leg: { len: number; thick: number };
  hand: number; foot: number; head: number;
  /** Mesh units pushed out: belly (front), back hump, sagittal crest, brow. */
  belly: number; hump: number; crest: number; brow: number;
}
export const SPECIES: Record<Species, SpeciesSpec> = {
  chimpanzee: { scale: 1.8, torso: { len: 1, depth: 1, width: 1 }, neck: { len: 1, thick: 1 }, arm: { len: 1.1, thick: 1 }, leg: { len: 1, thick: 1 }, hand: 1, foot: 1, head: 1, belly: 0, hump: 0, crest: 0, brow: 0 },
  gorilla: { scale: 2.45, torso: { len: 1.3, depth: 1.3, width: 1.2 }, neck: { len: 0.7, thick: 1.35 }, arm: { len: 1.25, thick: 1.35 }, leg: { len: 0.9, thick: 1.3 }, hand: 0.85, foot: 0.9, head: 0.85, belly: 0.03, hump: 0.03, crest: 0.03, brow: 0.012 },
};

// ───────── Maths helpers ─────────

const smooth = (a: number, b: number, x: number): number => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Distance from a point to a flat-capped cylinder of radius r around the segment a-b (0 inside): hypot(radial excess, axial overshoot). */
function capsuleDist(px: number, py: number, pz: number, a: V3, b: V3, r: number): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
  const ux = dx / len, uy = dy / len, uz = dz / len;
  const rx = px - a[0], ry = py - a[1], rz = pz - a[2];
  const t = rx * ux + ry * uy + rz * uz;
  const along = t < 0 ? -t : t > len ? t - len : 0;
  const perp = Math.sqrt(Math.max(0, rx * rx + ry * ry + rz * rz - t * t));
  return Math.hypot(Math.max(0, perp - r), along);
}

/** The bone heads and tails in mesh space, scaled to the mesh actually given (bbox height). */
function meshJoints(k: number, cx: number, baseY: number): { head: V3[]; tail: V3[]; seg: [V3, V3][] } {
  const P = (v: readonly number[], sgn: 1 | -1 = 1): V3 => [cx + v[0] * k, baseY + (v[1] + 0.3454) * k, v[2] * sgn * k];
  const head: V3[] = [], tail: V3[] = [], seg: [V3, V3][] = [];
  const spine: [V3, V3][] = [
    [P(J.pelvis), P(J.spine1)], [P(J.spine1), P(J.spine2)], [P(J.spine2), P(J.chest)], [P(J.chest), P(J.neck)], [P(J.neck), P(J.head)], [P(J.head), P(J.headTip)],
  ];
  spine.forEach(([a, b], i) => { head[i] = a; tail[i] = b; seg[i] = [a, b]; });
  seg[0] = [P([J.pelvis[0], -0.06, 0]), P(J.spine1)];   // the pelvis capsule reaches down to the crotch
  for (const s of [0, 1] as const) {
    const sg = s === 0 ? -1 : 1, o = s * 8;   // left = mesh -Z
    const chain = [J.upperarm, J.forearm, J.hand, J.fingers, J.fingerTip], leg = [J.thigh, J.shin, J.foot, J.toe, J.toeTip];
    for (let i = 0; i < 4; i++) {
      head[6 + o + i] = P(chain[i]!, sg); tail[6 + o + i] = P(chain[i + 1]!, sg); seg[6 + o + i] = [head[6 + o + i]!, tail[6 + o + i]!];
      head[10 + o + i] = P(leg[i]!, sg); tail[10 + o + i] = P(leg[i + 1]!, sg); seg[10 + o + i] = [head[10 + o + i]!, tail[10 + o + i]!];
    }
  }
  return { head, tail, seg };
}

// ───────── Skin weights ─────────

/** Smooth skin weights (<= 4 per vertex, sum 1) for vertices `pos` against the capsules `seg`. */
export function skinWeights(pos: ArrayLike<number>, seg: [V3, V3][]): { index: Uint16Array; weight: Float32Array } {
  const n = pos.length / 3, nb = seg.length;
  const index = new Uint16Array(n * 4), weight = new Float32Array(n * 4);
  const d = new Float64Array(nb), w = new Float64Array(nb);
  for (let v = 0; v < n; v++) {
    const x = pos[v * 3]!, y = pos[v * 3 + 1]!, z = pos[v * 3 + 2]!;
    let best = 0, bd = Infinity;
    for (let b = 0; b < nb; b++) { d[b] = capsuleDist(x, y, z, seg[b]![0], seg[b]![1], RADIUS[b]!); if (d[b]! < bd - 1e-12) { bd = d[b]!; best = b; } }
    for (let b = 0; b < nb; b++) {
      const bw = RIGID.has(b) || RIGID.has(best) ? BLEND_RIGID : BLEND;
      w[b] = 1 - smooth(0, bw, d[b]! - bd);
    }
    w[best] = 1;
    // four largest
    let sum = 0;
    for (let k = 0; k < 4; k++) {
      let m = -1, mw = 0;
      for (let b = 0; b < nb; b++) if (w[b]! > mw) { mw = w[b]!; m = b; }
      if (m < 0) break;
      index[v * 4 + k] = m; weight[v * 4 + k] = mw; sum += mw; w[m] = 0;
    }
    for (let k = 0; k < 4; k++) weight[v * 4 + k]! /= sum;
  }
  return { index, weight };
}

// ───────── Building a species ─────────

/** Per-bone anisotropic scale in mesh axes (x forward, y up, z lateral), about the bone's own joint. */
function boneScales(sp: SpeciesSpec): V3[] {
  const t = sp.torso, out: V3[] = [];
  const torso: V3 = [t.depth, t.len, t.width];
  out[BONE.pelvis] = [t.depth, t.len * 0.9, t.width]; out[BONE.spine1] = torso; out[BONE.spine2] = torso; out[BONE.chest] = torso;
  out[BONE.neck] = [sp.neck.thick, sp.neck.len, sp.neck.thick]; out[BONE.head] = [sp.head, sp.head, sp.head];
  for (const s of [0, 1] as const) {
    const b = side(s), a = sp.arm, l = sp.leg;
    out[b.upperarm] = [a.thick, a.thick, a.len]; out[b.forearm] = [a.thick, a.thick, a.len];
    out[b.hand] = [sp.hand, sp.hand, sp.hand]; out[b.fingers] = [sp.hand, sp.hand, sp.hand];
    out[b.thigh] = [l.thick, l.len, l.thick]; out[b.shin] = [l.thick, l.len, l.thick];
    out[b.foot] = [sp.foot, sp.foot, sp.foot]; out[b.toe] = [sp.foot, sp.foot, sp.foot];
  }
  return out;
}

/**
 * Rig the chimpanzee mesh for a species: fit the skeleton to the mesh, skin it, re-proportion it (gorilla), and return game-space
 * geometry (feet on y = 0, pelvis at x = z = 0, facing +Z) with its skeleton.
 */
export function buildPrimateMesh(src: SourceMesh, species: Species): PrimateMesh {
  const sp = SPECIES[species], n = src.positions.length / 3;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = src.positions[i * 3]!, y = src.positions[i * 3 + 1]!;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  const k = (y1 - y0) / MEASURED_HEIGHT;
  const rest = meshJoints(k, (x0 + x1) / 2, y0);   // joint y is measured from the soles (-0.3454 in the file): they sit on the bbox bottom
  const { index: skinIdx, weight: skinW } = skinWeights(src.positions, rest.seg);
  const S = boneScales(sp);

  // The deformed joints: each child joint through its parent bone's transform (so a vertex on a bone stays on it).
  const nh: V3[] = [], nt: V3[] = [];
  for (let b = 0; b < BONE_COUNT; b++) {
    const p = PARENT[b]!, h = rest.head[b]!;
    if (p < 0) nh[b] = [h[0], h[1], h[2]];
    else {
      const ph = rest.head[p]!, ps = S[p]!, pn = nh[p]!;
      nh[b] = [pn[0] + ps[0] * (h[0] - ph[0]), pn[1] + ps[1] * (h[1] - ph[1]), pn[2] + ps[2] * (h[2] - ph[2])];
    }
  }
  for (let b = 0; b < BONE_COUNT; b++) {
    const h = rest.head[b]!, t = rest.tail[b]!, s = S[b]!, nb = nh[b]!;
    nt[b] = [nb[0] + s[0] * (t[0] - h[0]), nb[1] + s[1] * (t[1] - h[1]), nb[2] + s[2] * (t[2] - h[2])];
  }

  const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), saddle = new Float32Array(n), skin = new Float32Array(n);
  for (let v = 0; v < n; v++) {
    const x = src.positions[v * 3]!, y = src.positions[v * 3 + 1]!, z = src.positions[v * 3 + 2]!;
    const nx = src.normals[v * 3]!, ny = src.normals[v * 3 + 1]!, nz = src.normals[v * 3 + 2]!;
    let px = 0, py = 0, pz = 0, qx = 0, qy = 0, qz = 0, bone = 0, bw = 0, sk = 0, spineW = 0;
    for (let j = 0; j < 4; j++) {
      const b = skinIdx[v * 4 + j]!, w = skinW[v * 4 + j]!;
      if (w === 0) continue;
      const h = rest.head[b]!, s = S[b]!, g = nh[b]!;
      px += w * (g[0] + s[0] * (x - h[0])); py += w * (g[1] + s[1] * (y - h[1])); pz += w * (g[2] + s[2] * (z - h[2]));
      qx += w * nx / s[0]; qy += w * ny / s[1]; qz += w * nz / s[2];
      if (w > bw) { bw = w; bone = b; }
      if (RIGID.has(b)) sk += w;
      if (b <= BONE.chest) spineW += w;
    }
    const yy = (y - y0) / k - 0.3454;   // the y of the measured file (soles at -0.3454), whatever the file's size
    let ox = 0, oy = 0;
    if (sp.belly > 0) ox += sp.belly * Math.exp(-(((yy - 0.01) / 0.07) ** 2)) * Math.max(0, nx) * smooth(0.5, 0.2, Math.abs(z / k)) * spineW;
    if (sp.hump > 0) ox -= sp.hump * Math.exp(-(((yy - 0.17) / 0.07) ** 2)) * Math.max(0, -nx) * smooth(0.5, 0.15, Math.abs(z / k)) * spineW;
    if (bone === BONE.head) {
      if (sp.crest > 0 && yy > 0.28) oy += sp.crest * Math.exp(-((z / k / 0.03) ** 2)) * smooth(0.28, 0.33, yy) * smooth(0.1, -0.03, x / k);
      if (sp.brow > 0 && x / k > 0.05 && yy > 0.27 && yy < 0.33) ox += sp.brow * Math.max(0, nx) * smooth(0.27, 0.3, yy) * smooth(0.33, 0.31, yy);
    }
    pos[v * 3] = px + ox; pos[v * 3 + 1] = py + oy; pos[v * 3 + 2] = pz;
    const nl = Math.hypot(qx, qy, qz) || 1;
    nrm[v * 3] = qx / nl; nrm[v * 3 + 1] = qy / nl; nrm[v * 3 + 2] = qz / nl;
    skin[v] = Math.min(1, sk);
    // The silver saddle of a silverback: the back and flanks from the shoulders to the rump, fading at the sides and the edges.
    saddle[v] = smooth(0, -0.4, nx) * smooth(-0.08, 0.0, yy) * smooth(0.26, 0.2, yy) * smooth(0.22, 0.12, Math.abs(z / k)) * spineW;
  }

  // To the game frame: mesh +X (forward) -> +Z, mesh +Z (right) -> -X; feet on y = 0; pelvis at the origin; scaled to metres.
  let minY = Infinity;
  for (let i = 0; i < n; i++) if (pos[i * 3 + 1]! < minY) minY = pos[i * 3 + 1]!;
  const ox = nh[BONE.pelvis]![0], sc = sp.scale / k;
  const toGame = (v: V3): V3 => [-v[2] * sc, (v[1] - minY) * sc, (v[0] - ox) * sc];
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3]!, y = pos[i * 3 + 1]!, z = pos[i * 3 + 2]!;
    pos[i * 3] = -z * sc; pos[i * 3 + 1] = (y - minY) * sc; pos[i * 3 + 2] = (x - ox) * sc;
    const a = nrm[i * 3]!, c = nrm[i * 3 + 2]!;
    nrm[i * 3] = -c; nrm[i * 3 + 2] = a;
  }
  const bones: BoneDef[] = [];
  for (let b = 0; b < BONE_COUNT; b++) {
    const h = toGame(nh[b]!), t = toGame(nt[b]!), p = PARENT[b]!;
    const ph = p < 0 ? h : bones[p]!.head;
    bones.push({ name: BONE_NAMES[b]!, parent: p, head: h, tail: t, local: p < 0 ? h : [h[0] - ph[0], h[1] - ph[1], h[2] - ph[2]], length: Math.hypot(t[0] - h[0], t[1] - h[1], t[2] - h[2]) });
  }
  let mn: V3 = [Infinity, Infinity, Infinity], mx: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) { const v = pos[i * 3 + a]!; if (v < mn[a]!) mn[a] = v; if (v > mx[a]!) mx[a] = v; }
  return {
    positions: pos, normals: nrm, uvs: Float32Array.from(src.uvs as ArrayLike<number>), index: Uint32Array.from(src.index as ArrayLike<number>),
    skinIndex: skinIdx, skinWeight: skinW, skeleton: { species, bones, bounds: { min: mn, max: mx }, scale: sc }, saddle, skin,
  };
}

// ───────── Measurements used by the animator and the tests ─────────

export interface Proportions {
  height: number; armSpan: number;
  /** Shoulder to wrist and hip to ankle (m). */
  armLen: number; legLen: number;
  shoulderHalf: number; hipHalf: number;
  torsoLen: number;
}
const dist = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export function proportions(s: SkeletonDef): Proportions {
  const B = s.bones, L = side(0), R = side(1);
  const arm = dist(B[L.upperarm]!.head, B[L.forearm]!.head) + dist(B[L.forearm]!.head, B[L.hand]!.head);
  const leg = dist(B[L.thigh]!.head, B[L.shin]!.head) + dist(B[L.shin]!.head, B[L.foot]!.head);
  return {
    height: s.bounds.max[1] - s.bounds.min[1], armSpan: B[L.fingers]!.tail[0] - B[R.fingers]!.tail[0], armLen: arm, legLen: leg,
    shoulderHalf: B[L.upperarm]!.head[0], hipHalf: B[L.thigh]!.head[0],
    torsoLen: dist([0, (B[L.thigh]!.head[1] + B[R.thigh]!.head[1]) / 2, 0], [0, B[L.upperarm]!.head[1], 0]),
  };
}
/** Total mass proxy: the volume of the deformed mesh's bounding torso relative to the chimpanzee (width x depth x length of the chest). */
export function chestVolume(s: SkeletonDef): number { const B = s.bones; return Math.abs(B[BONE.upperarmL]!.head[0] * 2) * Math.abs(B[BONE.chest]!.head[1] - B[BONE.pelvis]!.head[1]); }

/** A copy of a skeleton uniformly scaled (animals of a different size share the mesh and scale the pelvis bone). */
export function scaleSkeleton(s: SkeletonDef, k: number): SkeletonDef {
  const sc = (v: V3): V3 => [v[0] * k, v[1] * k, v[2] * k];
  return { species: s.species, scale: s.scale * k, bounds: { min: sc(s.bounds.min), max: sc(s.bounds.max) }, bones: s.bones.map(b => ({ ...b, head: sc(b.head), tail: sc(b.tail), local: sc(b.local), length: b.length * k })) };
}

/**
 * Per-vertex colours (linear RGB, may exceed 1) for the gorilla: brownish-grey fur (lifted from the first, too dark, charcoal), a little darker bare skin (face, hands, feet)
 * and, on a silverback, the silver saddle of the back. They multiply the chimpanzee's brown base-colour texture, so the values are
 * low for the fur and above 1 for the saddle. The chimpanzee uses none.
 */
export function gorillaColors(m: Pick<PrimateMesh, 'saddle' | 'skin'>, silverback: boolean): Float32Array {
  const n = m.saddle.length, out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const sk = m.skin[i]!, sd = silverback ? m.saddle[i]! : 0;
    const fur = [0.72, 0.68, 0.66], skin = [0.5, 0.46, 0.45], silver = [3.6, 3.7, 3.85];
    for (let c = 0; c < 3; c++) out[i * 3 + c] = (fur[c]! + (skin[c]! - fur[c]!) * sk) * (1 - sd) + silver[c]! * sd;
  }
  return out;
}

/** The bone each bone points at (its tail), by index; -1 for the three tips that need extrapolating (head, fingers, toe). */
const NEXT: readonly number[] = [1, 2, 3, 4, 5, -1, 7, 8, 9, -1, 11, 12, 13, -1, 15, 16, 17, -1, 19, 20, 21, -1];
/** A skeleton from measured joint positions (a real rigged gorilla model's bones, in rest). Hands/feet tips are extrapolated. */
export function skeletonFromHeads(heads: V3[], species: Species, bounds: { min: V3; max: V3 }): SkeletonDef {
  const bones: BoneDef[] = [];
  const height = bounds.max[1] - bounds.min[1];
  for (let b = 0; b < BONE_COUNT; b++) {
    const h = heads[b]!, n = NEXT[b]!;
    let t: V3;
    if (n >= 0) t = heads[n]!;
    else if (b === BONE.head) t = [h[0], bounds.max[1], h[2]];
    else { const prev = heads[b - 1]!, k = b === BONE.fingersL || b === BONE.fingersR ? 1 : 0.7; t = [h[0] + (h[0] - prev[0]) * k, h[1] + (h[1] - prev[1]) * k, h[2] + (h[2] - prev[2]) * k]; }
    const p = PARENT[b]!, ph = p < 0 ? h : heads[p]!;
    bones.push({ name: BONE_NAMES[b]!, parent: p, head: h, tail: t, local: p < 0 ? h : [h[0] - ph[0], h[1] - ph[1], h[2] - ph[2]], length: Math.hypot(t[0] - h[0], t[1] - h[1], t[2] - h[2]) });
  }
  return { species, bones, bounds, scale: height / MEASURED_HEIGHT };
}

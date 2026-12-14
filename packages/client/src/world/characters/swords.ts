// Blade geometry for the hand-held swords (cutlass, captain's cutlass, rusty sword, dagger). A blade is a tapered, optionally
// curved lofted solid with a bevelled (flat-ground) cross-section, a fuller (blood groove) on the flats, and a vertex-colour
// gradient (darker edge bevel, darker groove, tip fades a little darker). Built as raw triangles and appended to the prop
// geometry after MeshBuilder.build, so the blade can carry its own surface response (polished steel: rough ~0.35, metal ~0.9)
// without touching the shared character materials. Local frame as the props: +Z along the blade, +Y toward the spine
// (width runs along Y), X is the thickness. No emissive anywhere.
import * as THREE from 'three';

export interface BladeSpec {
  /** Start of the visible blade (just past the guard) and its length along +Z, before the point (m). */
  z0: number; len: number;
  /** Full width at the ricasso and full thickness of the spine (m). */
  width: number; thick: number;
  /** Width fraction lost by the tip (0..1) and the extra length of the point beyond `len`. */
  taper: number; point: number;
  /** Rise of the spine line toward +Y at the tip (a curved cutlass), and how much of it the point keeps. */
  curve: number;
  /** Fuller (blood groove) on both flats; dropped at low quality. */
  fuller: boolean;
  /** Base steel colour (linear). */
  color: THREE.Color;
  /** Surface response [roughness, metalness, grain] written for the blade vertices. */
  surface: readonly [number, number, number];
  /** Optional per-station multipliers: width (nicks, erosion) and colour (pitting). */
  widthMod?: (t: number) => number;
  tint?: (t: number, ring: number) => number;
}

export interface Blade { pos: number[]; col: number[]; base: [number, number, number]; tip: [number, number, number]; width: number; surface: readonly [number, number, number] }

/** Cross-section ring (x as a fraction of half-thickness, y as a fraction of half-width, brightness). Symmetric about x = 0. */
const HALF_HI: readonly (readonly [number, number, number])[] = [[1, -0.4, 1.0], [1, -0.02, 0.96], [0.5, 0.1, 0.62], [1, 0.22, 0.96], [0.85, 1, 0.86]];
const HALF_LO: readonly (readonly [number, number, number])[] = [[1, -0.35, 1.0], [0.85, 1, 0.9]];
const EDGE_SHADE = 0.74;

function ringOf(fuller: boolean): { x: number; y: number; b: number }[] {
  const half = fuller ? HALF_HI : HALF_LO;
  const r: { x: number; y: number; b: number }[] = [{ x: 0, y: -1, b: EDGE_SHADE }];
  for (const [x, y, b] of half) r.push({ x, y, b });
  for (let i = half.length - 1; i >= 0; i--) r.push({ x: -half[i][0], y: half[i][1], b: half[i][2] });
  return r;
}

/** Number of triangles a blade adds: rings * segments * 2 plus the point fan. */
export function bladeTriangles(spec: Pick<BladeSpec, 'fuller'>, segs: number): number { const n = ringOf(spec.fuller).length; return n * segs * 2 + n; }

export function makeBlade(spec: BladeSpec, segs: number): Blade {
  const ring = ringOf(spec.fuller), n = ring.length;
  const pos: number[] = [], col: number[] = [];
  const st: { p: THREE.Vector3[]; c: THREE.Color[] }[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const w = (spec.width / 2) * (1 - spec.taper * t * t) * (spec.widthMod ? spec.widthMod(t) : 1);
    // The last station is already narrow so the point reads as a point, not a flat end.
    const h = (spec.thick / 2) * (1 - 0.5 * t) * (i === segs ? 0.7 : 1);
    const z = spec.z0 + spec.len * t, y = spec.curve * t * t;
    const fade = 1 - 0.26 * t * t;
    const p: THREE.Vector3[] = [], c: THREE.Color[] = [];
    for (let j = 0; j < n; j++) {
      p.push(new THREE.Vector3(ring[j].x * h, y + ring[j].y * w * (i === segs ? 0.8 : 1), z));
      c.push(spec.color.clone().multiplyScalar(ring[j].b * fade * (spec.tint ? spec.tint(t, j) : 1)));
    }
    st.push({ p, c });
  }
  const push = (a: THREE.Vector3, ca: THREE.Color, b: THREE.Vector3, cb: THREE.Color, c: THREE.Vector3, cc: THREE.Color) => {
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    col.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
  };
  for (let i = 0; i < segs; i++) for (let j = 0; j < n; j++) {
    const k = (j + 1) % n, a = st[i], b = st[i + 1];
    push(a.p[j], a.c[j], a.p[k], a.c[k], b.p[k], b.c[k]);
    push(a.p[j], a.c[j], b.p[k], b.c[k], b.p[j], b.c[j]);
  }
  // The point: a fan from the last ring to a single vertex a little beyond (and a little up, for a clipped cutlass point).
  const last = st[segs], tipZ = spec.z0 + spec.len + spec.point, tipY = spec.curve + spec.curve * 0.12 + 0.004;
  const tip = new THREE.Vector3(0, tipY - (spec.width / 2) * 0.32 * (1 - spec.taper), tipZ), tipC = spec.color.clone().multiplyScalar(0.6);
  for (let j = 0; j < n; j++) { const k = (j + 1) % n; push(last.p[j], last.c[j], last.p[k], last.c[k], tip, tipC); }
  return { pos, col, base: [0, 0, spec.z0 + spec.len * 0.04], tip: [0, tipY, tipZ], width: spec.width, surface: spec.surface };
}

/** Appends a blade to a built (non-indexed) prop geometry and records its anchors in `userData.blade` (read by the slash effect). */
export function appendBlade(g: THREE.BufferGeometry, b: Blade): THREE.BufferGeometry {
  const merge = (name: string, extra: ArrayLike<number>, size: number): THREE.BufferAttribute => {
    const old = g.getAttribute(name);
    const a = new Float32Array((old ? old.count * size : 0) + extra.length);
    if (old) a.set(old.array as ArrayLike<number>);
    a.set(extra, old ? old.count * size : 0);
    return new THREE.BufferAttribute(a, size);
  };
  const count = b.pos.length / 3;
  const surf = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) surf.set(b.surface, i * 3);
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', merge('position', b.pos, 3));
  out.setAttribute('color', merge('color', b.col, 3));
  out.setAttribute('characterSurface', merge('characterSurface', surf, 3));
  out.computeVertexNormals();
  out.computeBoundingSphere();
  out.userData.blade = { base: b.base, tip: b.tip, width: b.width };
  g.dispose();
  return out;
}

/** Polished steel response used by every blade: slightly rough, strongly metallic, no grain. */
export const STEEL_SURFACE: readonly [number, number, number] = [0.34, 0.9, 0.008];
/** Pitted rust: dull and only weakly metallic. */
export const RUST_SURFACE: readonly [number, number, number] = [0.74, 0.35, 0.03];

/** Blade anchors recorded on a prop geometry (prop-local metres), or null for props without a blade. */
export interface BladeAnchors { base: [number, number, number]; tip: [number, number, number]; width: number }
export const bladeAnchors = (g: THREE.BufferGeometry): BladeAnchors | null => (g.userData.blade as BladeAnchors | undefined) ?? null;

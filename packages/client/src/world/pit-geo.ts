// Geometry helpers for the Mound (saltwick-pit-view.ts): a coloured-triangle accumulator that bakes transformed primitives into ONE
// geometry (a whole ring of megaliths, or every prop, is a single draw call), and a ray cast against what was accumulated so decals,
// vines and claw marks sit exactly on the stone's surface. No Math.random anywhere: everything is seeded.
import * as THREE from 'three';

/** Deterministic 0..1 from integers (same hash family as the shared package, local so tests need no extras). */
export function h01(a: number, b = 0, c = 0): number {
  let x = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul((c | 0) + 977, 2147483647);
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

export type Tint = (p: THREE.Vector3, n: THREE.Vector3, out: THREE.Color) => void;

const M = new THREE.Matrix4(), NM = new THREE.Matrix3(), V = new THREE.Vector3(), N = new THREE.Vector3(), C = new THREE.Color();

export class Acc {
  pos: number[] = []; nor: number[] = []; col: number[] = [];
  get triangles(): number { return this.pos.length / 9; }

  /** Append `g` transformed by `m`, multiplied by `color` (and the geometry's own vertex colours), optionally tinted per vertex. Returns the first triangle index. */
  add(g: THREE.BufferGeometry, m: THREE.Matrix4, color: THREE.ColorRepresentation = '#ffffff', tint?: Tint): number {
    const first = this.triangles;
    const ng = g.index ? g.toNonIndexed() : g;
    if (!ng.getAttribute('normal')) ng.computeVertexNormals();
    const p = ng.getAttribute('position'), n = ng.getAttribute('normal'), c = ng.getAttribute('color');
    NM.getNormalMatrix(m);
    const base = new THREE.Color(color);
    for (let i = 0; i < p.count; i++) {
      V.fromBufferAttribute(p, i).applyMatrix4(m);
      N.fromBufferAttribute(n, i).applyMatrix3(NM).normalize();
      this.pos.push(V.x, V.y, V.z); this.nor.push(N.x, N.y, N.z);
      C.copy(base);
      if (c) C.multiply(new THREE.Color(c.getX(i), c.getY(i), c.getZ(i)));
      if (tint) tint(V, N, C);
      this.col.push(C.r, C.g, C.b);
    }
    if (ng !== g) ng.dispose();
    return first;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeBoundingSphere();
    return g;
  }

  /** Nearest hit of the ray against triangles [first, first + count): point and outward normal, or null. Möller–Trumbore, double-sided. */
  cast(first: number, count: number, o: THREE.Vector3, d: THREE.Vector3): { p: THREE.Vector3; n: THREE.Vector3 } | null {
    let best = Infinity, bn: THREE.Vector3 | null = null;
    const P = this.pos, e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), pv = new THREE.Vector3(), tv = new THREE.Vector3(), qv = new THREE.Vector3();
    for (let t = first; t < first + count; t++) {
      const i = t * 9;
      e1.set(P[i + 3]! - P[i]!, P[i + 4]! - P[i + 1]!, P[i + 5]! - P[i + 2]!);
      e2.set(P[i + 6]! - P[i]!, P[i + 7]! - P[i + 1]!, P[i + 8]! - P[i + 2]!);
      pv.crossVectors(d, e2);
      const det = e1.dot(pv);
      if (Math.abs(det) < 1e-9) continue;
      const inv = 1 / det;
      tv.set(o.x - P[i]!, o.y - P[i + 1]!, o.z - P[i + 2]!);
      const u = tv.dot(pv) * inv; if (u < 0 || u > 1) continue;
      qv.crossVectors(tv, e1);
      const v = d.dot(qv) * inv; if (v < 0 || u + v > 1) continue;
      const s = e2.dot(qv) * inv;
      if (s > 1e-4 && s < best) { best = s; bn = new THREE.Vector3().crossVectors(e1, e2).normalize(); }
    }
    if (!bn) return null;
    const p = o.clone().addScaledVector(d, best);
    if (bn.dot(d) > 0) bn.negate();
    return { p, n: bn };
  }
}

/** A transform: position, yaw about Y, then non-uniform scale; optional extra tilt about X / Z (applied before yaw). */
export function xf(x: number, y: number, z: number, yaw = 0, sx = 1, sy = sx, sz = sx, rx = 0, rz = 0): THREE.Matrix4 {
  return M.clone().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, yaw, rz, 'YXZ')), new THREE.Vector3(sx, sy, sz));
}

/** A matrix placing a unit +Y cylinder/cone between two points with radius scale `r` (x, z) . */
export function between(a: THREE.Vector3, b: THREE.Vector3, r: number): THREE.Matrix4 {
  const d = b.clone().sub(a), len = d.length() || 1e-6, mid = a.clone().addScaledVector(d, 0.5);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  return new THREE.Matrix4().compose(mid, q, new THREE.Vector3(r, len, r));
}

/** A quad lying on a surface: centre `p`, facing along `n`, with `up` hint, width w, height h. */
export function quadOn(p: THREE.Vector3, n: THREE.Vector3, up: THREE.Vector3, w: number, h: number): THREE.Matrix4 {
  const z = n.clone().normalize(), x = new THREE.Vector3().crossVectors(up, z);
  if (x.lengthSq() < 1e-6) x.set(1, 0, 0);
  x.normalize(); const y = new THREE.Vector3().crossVectors(z, x);
  return new THREE.Matrix4().makeBasis(x.multiplyScalar(w), y.multiplyScalar(h), z).setPosition(p);
}

/** Dispose helper for a list of owned resources. */
export interface Disposable { dispose(): void }
export function disposeAll(list: Disposable[]): void { for (const d of list) d.dispose(); list.length = 0; }

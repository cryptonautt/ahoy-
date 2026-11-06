// Loft helper for the reference-cast hands (reference-hands.ts): one indexed BufferGeometry per tube (palm, finger,
// thumb, glove stub), built from rings along a centreline. Cheaper and smoother than stacks of spheres: a finger is one
// tube with knuckle swellings instead of three ellipsoids. Deterministic (no randomness), positions + normals only, so
// the result can go straight into Sculpt.add().
import * as T from 'three';

/** One cross-section: centre, in-plane axes (u = width, v = thickness) and the offset of the point at angle a. */
export interface Ring { c: T.Vector3; u: T.Vector3; v: T.Vector3; at: (a: number) => [number, number] }

/** Ellipse cross-section (optionally squarer: e > 2 is a superellipse). */
export function ellipse(ru: number, rv: number, e = 2): (a: number) => [number, number] {
  if (e === 2) return a => [ru * Math.cos(a), rv * Math.sin(a)];
  const p = 2 / e;
  return a => { const c = Math.cos(a), s = Math.sin(a); return [ru * Math.sign(c) * Math.abs(c) ** p, rv * Math.sign(s) * Math.abs(s) ** p]; };
}

/**
 * Rings along a polyline. `side` is the width axis (it is made perpendicular to the local tangent); v = u x tangent
 * times `vSign`, so with side = +k and tangent = +l the thickness axis is +n. A mirrored build passes vSign = -1 to
 * keep v on the same anatomical side. `shape[i]` is the cross-section of ring i.
 */
export function ringsAlong(pts: T.Vector3[], side: T.Vector3, shape: ((a: number) => [number, number])[], vSign = 1): Ring[] {
  const n = pts.length, out: Ring[] = [];
  for (let i = 0; i < n; i++) {
    const t = pts[Math.min(n - 1, i + 1)].clone().sub(pts[Math.max(0, i - 1)]).normalize();
    const u = side.clone().addScaledVector(t, -side.dot(t)).normalize();
    const v = new T.Vector3().crossVectors(u, t).normalize().multiplyScalar(vSign);
    out.push({ c: pts[i], u, v, at: shape[i] });
  }
  return out;
}

/**
 * Closed tube through `rings` (`sides` points each). `capStart`/`capEnd`: fan to a pole pushed `cap` metres past the
 * end ring along the end tangent (0 = flat cap, null = open end). Winding is fixed so normals face outward.
 */
export function loft(rings: Ring[], sides: number, capStart: number | null = 0, capEnd: number | null = 0): T.BufferGeometry {
  const pos: number[] = [], idx: number[] = [];
  const p = new T.Vector3();
  for (const r of rings) for (let j = 0; j < sides; j++) {
    const [du, dv] = r.at((j / sides) * Math.PI * 2);
    p.copy(r.c).addScaledVector(r.u, du).addScaledVector(r.v, dv);
    pos.push(p.x, p.y, p.z);
  }
  for (let i = 0; i + 1 < rings.length; i++) for (let j = 0; j < sides; j++) {
    const a = i * sides + j, b = i * sides + (j + 1) % sides, c = a + sides, d = b + sides;
    idx.push(a, b, c, b, d, c);
  }
  const pole = (ri: number, dir: number, len: number) => {
    const r = rings[ri], other = rings[Math.max(0, Math.min(rings.length - 1, ri - dir))];
    const t = r.c.clone().sub(other.c).normalize();
    const q = r.c.clone().addScaledVector(t, len);
    const k = pos.length / 3;
    pos.push(q.x, q.y, q.z);
    const base = ri * sides;
    for (let j = 0; j < sides; j++) {
      const a = base + j, b = base + (j + 1) % sides;
      if (dir > 0) idx.push(a, b, k); else idx.push(a, k, b);
    }
  };
  if (capStart !== null) pole(0, -1, capStart);
  if (capEnd !== null) pole(rings.length - 1, 1, capEnd);
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  orientOutward(g, rings, sides);
  g.computeVertexNormals();
  return g;
}

/** A small curved patch (e.g. a fingernail): `rows` x `cols` grid of points from `at(s, t)`, s,t in [0,1]. */
export function patch(rows: number, cols: number, at: (s: number, t: number) => T.Vector3, outward: T.Vector3): T.BufferGeometry {
  const pos: number[] = [], idx: number[] = [];
  for (let i = 0; i <= rows; i++) for (let j = 0; j <= cols; j++) { const q = at(i / rows, j / cols); pos.push(q.x, q.y, q.z); }
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
    const a = i * (cols + 1) + j, b = a + 1, c = a + cols + 1, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  // Face the patch along `outward`.
  const P = g.getAttribute('position') as T.BufferAttribute, i0 = idx[0], i1 = idx[1], i2 = idx[2];
  const v0 = new T.Vector3().fromBufferAttribute(P, i0), e1 = new T.Vector3().fromBufferAttribute(P, i1).sub(v0), e2 = new T.Vector3().fromBufferAttribute(P, i2).sub(v0);
  if (e1.cross(e2).dot(outward) < 0) flip(g);
  g.computeVertexNormals();
  return g;
}

function flip(g: T.BufferGeometry): void {
  const ix = g.index!.array as Uint16Array | Uint32Array;
  for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
  g.index!.needsUpdate = true;
}

/** Mirroring (the left hand) flips winding; test the first side quad against its ring centre and flip if inward. */
function orientOutward(g: T.BufferGeometry, rings: Ring[], sides: number): void {
  if (rings.length < 2) return;
  const P = g.getAttribute('position') as T.BufferAttribute, ix = g.index!.array;
  let score = 0;
  for (let j = 0; j < sides; j++) {
    const a = new T.Vector3().fromBufferAttribute(P, ix[j * 6]), b = new T.Vector3().fromBufferAttribute(P, ix[j * 6 + 1]), c = new T.Vector3().fromBufferAttribute(P, ix[j * 6 + 2]);
    const nrm = b.clone().sub(a).cross(c.clone().sub(a));
    score += nrm.dot(a.sub(rings[0].c));
  }
  if (score < 0) flip(g);
}

// A tiny low-poly geometry accumulator for procedural buildings. Everything is appended as coloured, flat-shaded
// triangles in BUILDING-LOCAL coordinates (+X across the front, +Z toward the door, +Y up, origin at the floor centre);
// `base()` places the local frame in the island (rotation about Y by `yaw`, the same convention as ships and characters).
// One Mesher per island collects every building into a single geometry, so a whole village is one draw call.
import * as THREE from 'three';

type V3 = readonly [number, number, number];

export class Mesher {
  readonly pos: number[] = [];
  readonly col: number[] = [];
  /** Surface kind per vertex (0 timber, 1 plaster / stone, 2 thatch, 3 shingle / tile): picks the detail texture tile in the building shader. */
  readonly mat: number[] = [];
  private curMat = 0;
  private bx = 0; private by = 0; private bz = 0;
  private sin = 0; private cos = 1;
  private readonly c = new THREE.Color();

  get triangles(): number { return this.pos.length / 9; }

  /** Surface kind of everything appended from now on (see `mat`). */
  setMat(id: number): this { this.curMat = id; return this; }

  /** Place the local frame: origin at island-local (x, y, z), rotated by yaw. */
  base(x: number, y: number, z: number, yaw: number): this {
    this.bx = x; this.by = y; this.bz = z; this.sin = Math.sin(yaw); this.cos = Math.cos(yaw);
    return this;
  }

  /** Local → island-local (a proper rotation about Y: local +X → (cos, 0, -sin), local +Z → (sin, 0, cos)). */
  to(lx: number, ly: number, lz: number): V3 {
    return [this.bx + lx * this.cos + lz * this.sin, this.by + ly, this.bz - lx * this.sin + lz * this.cos];
  }

  tri(a: V3, b: V3, c: V3, color: string | number): this {
    this.c.set(color as THREE.ColorRepresentation);
    for (const p of [a, b, c]) { this.pos.push(p[0], p[1], p[2]); this.col.push(this.c.r, this.c.g, this.c.b); this.mat.push(this.curMat); }
    return this;
  }

  /** A quad from four LOCAL points in counter-clockwise order seen from outside. */
  quad(a: V3, b: V3, c: V3, d: V3, color: string | number): this {
    const A = this.to(...a), B = this.to(...b), C = this.to(...c), D = this.to(...d);
    return this.tri(A, B, C, color).tri(A, C, D, color);
  }

  /** A triangle from three LOCAL points (counter-clockwise from outside). */
  tri3(a: V3, b: V3, c: V3, color: string | number): this {
    return this.tri(this.to(...a), this.to(...b), this.to(...c), color);
  }

  /** Axis-aligned box in local space: centre (x, z), bottom y, sizes w (X), h (Y), d (Z). `sides` skips hidden faces. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, color: string | number, top: string | number = color): this {
    const x0 = x - w / 2, x1 = x + w / 2, y0 = y, y1 = y + h, z0 = z - d / 2, z1 = z + d / 2;
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], top);   // +Y
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], color); // -Y
    this.quad([x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [x0, y0, z1], color); // +Z
    this.quad([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0], color); // -Z
    this.quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], color); // +X
    this.quad([x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [x0, y0, z0], color); // -X
    return this;
  }

  /**
   * A gabled roof on a w × d footprint centred at (x, z) with eaves at height y and a ridge `rise` above. The ridge runs
   * along local Z (the gable faces the door) unless `ridgeX`. Includes the two gable triangles in `gable` colour.
   */
  gable(x: number, y: number, z: number, w: number, d: number, rise: number, overhang: number, color: string | number, gable: string | number = color, ridgeX = false): this {
    if (ridgeX) {
      // Ridge along X: slopes face front (+Z) and back (-Z).
      const xr = w / 2 + overhang, zr = d / 2 + overhang, yr = y + rise;
      const x0 = x - xr, x1 = x + xr;
      this.quad([x0, y, z + zr], [x1, y, z + zr], [x1, yr, z], [x0, yr, z], color);
      this.quad([x1, y, z - zr], [x0, y, z - zr], [x0, yr, z], [x1, yr, z], color);
      this.tri3([x + w / 2, y, z + d / 2], [x + w / 2, y, z - d / 2], [x + w / 2, yr, z], gable);
      this.tri3([x - w / 2, y, z - d / 2], [x - w / 2, y, z + d / 2], [x - w / 2, yr, z], gable);
      return this;
    }
    const xr = w / 2 + overhang, zr = d / 2 + overhang, yr = y + rise;
    const zf = z + zr, zb = z - zr;
    this.quad([x + xr, y, zf], [x + xr, y, zb], [x, yr, zb], [x, yr, zf], color);   // right slope
    this.quad([x - xr, y, zb], [x - xr, y, zf], [x, yr, zf], [x, yr, zb], color);   // left slope
    this.tri3([x - w / 2, y, z + d / 2], [x + w / 2, y, z + d / 2], [x, yr, z + d / 2], gable);  // front gable
    this.tri3([x + w / 2, y, z - d / 2], [x - w / 2, y, z - d / 2], [x, yr, z - d / 2], gable);  // back gable
    return this;
  }

  /** A lean-to (single slope) roof rising toward the back (-Z). */
  lean(x: number, y: number, z: number, w: number, d: number, rise: number, overhang: number, color: string | number): this {
    const xr = w / 2 + overhang, zr = d / 2 + overhang;
    this.quad([x - xr, y + rise, z - zr], [x - xr, y, z + zr], [x + xr, y, z + zr], [x + xr, y + rise, z - zr], color);
    this.tri3([x + w / 2, y, z + d / 2], [x + w / 2, y, z - d / 2], [x + w / 2, y + rise, z - d / 2], color);
    this.tri3([x - w / 2, y, z - d / 2], [x - w / 2, y, z + d / 2], [x - w / 2, y + rise, z - d / 2], color);
    return this;
  }

  /** A four-sided pyramid roof. */
  pyramid(x: number, y: number, z: number, w: number, d: number, rise: number, color: string | number): this {
    const x0 = x - w / 2, x1 = x + w / 2, z0 = z - d / 2, z1 = z + d / 2, a: V3 = [x, y + rise, z];
    this.tri3([x0, y, z1], [x1, y, z1], a, color);
    this.tri3([x1, y, z0], [x0, y, z0], a, color);
    this.tri3([x1, y, z1], [x1, y, z0], a, color);
    this.tri3([x0, y, z0], [x0, y, z1], a, color);
    return this;
  }

  /** A cylinder / frustum (r0 at the bottom, r1 at the top) with `seg` sides; `cap` adds a top disc. */
  cyl(x: number, y: number, z: number, r0: number, r1: number, h: number, seg: number, color: string | number, cap = false): this {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const p0: V3 = [x + Math.cos(a0) * r0, y, z + Math.sin(a0) * r0], p1: V3 = [x + Math.cos(a1) * r0, y, z + Math.sin(a1) * r0];
      const q0: V3 = [x + Math.cos(a0) * r1, y + h, z + Math.sin(a0) * r1], q1: V3 = [x + Math.cos(a1) * r1, y + h, z + Math.sin(a1) * r1];
      this.quad(p1, p0, q0, q1, color);
      if (cap) this.tri3([x, y + h, z], q1, q0, color);
    }
    return this;
  }

  /** A cone. */
  cone(x: number, y: number, z: number, r: number, h: number, seg: number, color: string | number): this {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      this.tri3([x + Math.cos(a1) * r, y, z + Math.sin(a1) * r], [x + Math.cos(a0) * r, y, z + Math.sin(a0) * r], [x, y + h, z], color);
    }
    return this;
  }

  /** Append a flat ground ribbon / free triangle directly in ISLAND-LOCAL coordinates (no local frame). */
  rawTri(a: V3, b: V3, c: V3, color: string | number): this { return this.tri(a, b, c, color); }

  /**
   * Append ready-made triangles (a Blender model part): `pos` is 9 numbers per triangle in LOCAL coordinates, `col` one
   * linear RGB per vertex. Each point is scaled by (sx, sy, sz) before the local frame is applied; `tint` multiplies
   * the colours (parts authored near-white, coloured per building).
   */
  addTriangles(pos: ArrayLike<number>, col: ArrayLike<number>, sx = 1, sy = 1, sz = 1, tint?: { r: number; g: number; b: number }): this {
    const tr = tint ? tint.r : 1, tg = tint ? tint.g : 1, tb = tint ? tint.b : 1;
    for (let i = 0; i + 2 < pos.length; i += 3) {
      const lx = pos[i] * sx, ly = pos[i + 1] * sy, lz = pos[i + 2] * sz;
      this.pos.push(this.bx + lx * this.cos + lz * this.sin, this.by + ly, this.bz - lx * this.sin + lz * this.cos);
      this.col.push(col[i] * tr, col[i + 1] * tg, col[i + 2] * tb);
      this.mat.push(this.curMat);
    }
    return this;
  }

  toGeometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aMat', new THREE.Float32BufferAttribute(this.mat, 1));
    g.computeVertexNormals(); // non-indexed: flat shading
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

/** Deterministic [0, 1) from a string (building ids). */
export function hashStr(s: string, salt = 0): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 15; h = Math.imul(h, 2246822519); h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

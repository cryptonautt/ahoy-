// Low-level mesh assembly for the character kit: faceted primitives are transformed into model space, painted with a
// flat vertex color and tagged with a single bone, then merged into one non-indexed BufferGeometry
// (position / normal / color / skinIndex / skinWeight). Flat face normals give the faceted low-poly look.
import * as THREE from 'three';
import { CHARACTER_SURFACES, surfaceOf, type CharacterSurface } from './materials';

const primCache = new Map<string, Float32Array>();

function positionsOf(g: THREE.BufferGeometry): Float32Array {
  const ni = g.index ? g.toNonIndexed() : g;
  const arr = new Float32Array(ni.getAttribute('position').array as ArrayLike<number>);
  if (ni !== g) ni.dispose();
  g.dispose();
  return arr;
}

function prim(key: string, make: () => THREE.BufferGeometry): Float32Array {
  let p = primCache.get(key);
  if (!p) { p = positionsOf(make()); primCache.set(key, p); }
  return p;
}

const unitBox = () => prim('box', () => new THREE.BoxGeometry(1, 1, 1));

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _v = new THREE.Vector3();

export class MeshBuilder {
  private pos: number[] = [];
  private col: number[] = [];
  private bone: number[] = [];
  private surfaces: number[] = [];
  private surface: CharacterSurface = 'cloth';
  /** Current paint & bone (set before adding pieces). */
  color = new THREE.Color(1, 1, 1);
  boneIndex = 0;

  paint(c: THREE.Color, bone = this.boneIndex): this { this.color.copy(c); this.surface = surfaceOf(c); this.boneIndex = bone; return this; }
  onBone(bone: number): this { this.boneIndex = bone; return this; }

  /** Append raw non-indexed positions transformed by `m`. */
  addRaw(src: Float32Array, m: THREE.Matrix4): void {
    const { r, g, b } = this.color;
    for (let i = 0; i < src.length; i += 3) {
      _v.set(src[i], src[i + 1], src[i + 2]).applyMatrix4(m);
      this.pos.push(_v.x, _v.y, _v.z);
      this.col.push(r, g, b);
      this.surfaces.push(...CHARACTER_SURFACES[this.surface]);
      this.bone.push(this.boneIndex);
    }
  }

  private xf(x: number, y: number, z: number, rx: number, ry: number, rz: number, sx: number, sy: number, sz: number): THREE.Matrix4 {
    _e.set(rx, ry, rz);
    _q.setFromEuler(_e);
    return _m.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz));
  }

  /** Axis-aligned (then rotated) box of size w×h×d centred at (x,y,z). */
  box(w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): this {
    this.addRaw(unitBox(), this.xf(x, y, z, rx, ry, rz, w, h, d));
    return this;
  }

  /**
   * Tapered block from y0 (bottom: w0 × d0, centred at x0,z0) to y1 (top: w1 × d1, centred at x1,z1).
   * Optional rotation about the block's own centre is not supported (blocks are authored upright).
   */
  taper(y0: number, y1: number, w0: number, d0: number, w1: number, d1: number, x0 = 0, z0 = 0, x1 = x0, z1 = z0): this {
    const src = unitBox();
    const { r, g, b } = this.color;
    for (let i = 0; i < src.length; i += 3) {
      const top = src[i + 1] > 0;
      const x = src[i] * (top ? w1 : w0) + (top ? x1 : x0);
      const z = src[i + 2] * (top ? d1 : d0) + (top ? z1 : z0);
      this.pos.push(x, top ? y1 : y0, z);
      this.col.push(r, g, b);
      this.surfaces.push(...CHARACTER_SURFACES[this.surface]);
      this.bone.push(this.boneIndex);
    }
    return this;
  }

  /** Cylinder / prism (radialSegments = seg). A flat face points to +Z when `flatFront`. */
  cyl(rTop: number, rBot: number, h: number, seg: number, x: number, y: number, z: number,
    o: { rx?: number; ry?: number; rz?: number; sx?: number; sz?: number; open?: boolean; start?: number; len?: number; flatFront?: boolean } = {}): this {
    const start = o.start ?? (o.flatFront === false ? 0 : Math.PI / seg);
    const len = o.len ?? Math.PI * 2;
    const key = `c:${rTop.toFixed(4)}:${rBot.toFixed(4)}:${h.toFixed(4)}:${seg}:${o.open ? 1 : 0}:${start.toFixed(4)}:${len.toFixed(4)}`;
    const src = prim(key, () => new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, !!o.open, start, len));
    this.addRaw(src, this.xf(x, y, z, o.rx ?? 0, o.ry ?? 0, o.rz ?? 0, o.sx ?? 1, 1, o.sz ?? 1));
    return this;
  }

  /** Low-poly sphere (icosahedron, detail 0/1). */
  ball(r: number, detail: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1): this {
    const src = prim(`i:${detail}`, () => new THREE.IcosahedronGeometry(1, detail));
    this.addRaw(src, this.xf(x, y, z, 0, 0, 0, r * sx, r * sy, r * sz));
    return this;
  }

  /** Box spanning segment a→b (thickness w × d), for straps, rods and braids. */
  between(ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, d: number): this {
    const a = new THREE.Vector3(ax, ay, az), b = new THREE.Vector3(bx, by, bz);
    const len = a.distanceTo(b);
    const dir = b.clone().sub(a).normalize();
    _q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    a.add(b).multiplyScalar(0.5);
    this.addRaw(unitBox(), _m.compose(a, _q, _s.set(w, len, d)));
    return this;
  }

  get triangles(): number { return this.pos.length / 9; }

  build(skinned: boolean): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('characterSurface', new THREE.Float32BufferAttribute(this.surfaces, 3));
    if (skinned) {
      const n = this.bone.length;
      const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) { si[i * 4] = this.bone[i]; sw[i * 4] = 1; }
      g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
      g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    }
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

/** sRGB hex → linear THREE.Color (vertex colors are linear). */
export const col = (hex: THREE.ColorRepresentation) => new THREE.Color(hex);
export const mix = (a: THREE.Color, b: THREE.ColorRepresentation, t: number) => a.clone().lerp(new THREE.Color(b), t);
export const shade = (a: THREE.Color, f: number) => a.clone().multiplyScalar(f);

// Shared helpers of the cave dressing (torches, exit opening, detail): the sky read, a Node-safe soft glow texture, wall probes
// that find where a torch / crystal / web can sit on the rock, and a few GLSL snippets. Pure and deterministic, no DOM needed.
import * as THREE from 'three';
import { caveDepth, caveElev, caveFloorY, caveRoofY, type CaveDef } from '@ahoy/shared';

export const sm = (a: number, b: number, v: number): number => THREE.MathUtils.smoothstep(v, a, b);
export const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
export const TAU = Math.PI * 2;

/** What the caves need from the world's sky. */
export interface SkyInfo { daylight: number; sunY: number; cloud: number }
const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
/** The live shared sky (window.__ahoyAtmo.state, the same one the islands read), or a clear noon where there is none (tests, Node). */
export function readSky(): SkyInfo {
  const w = typeof window !== 'undefined' ? (window as unknown as { __ahoyAtmo?: { state?: { daylight?: number; cloudCover?: number; sunDirection?: { y?: number } } | null } }).__ahoyAtmo : undefined;
  const s = w?.state;
  return { daylight: clamp01(num(s?.daylight, 1)), sunY: THREE.MathUtils.clamp(num(s?.sunDirection?.y, 0.8), -1, 1), cloud: clamp01(num(s?.cloudCover, 0)) };
}

/** Pixels per world metre at distance 1 (for gl_PointSize). */
export function pointScale(camera?: THREE.PerspectiveCamera): number {
  return camera && typeof window !== 'undefined' ? window.innerHeight * 0.5 / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) : 900;
}

let radial: THREE.DataTexture | null = null;
/** A soft white radial glow (alpha falls off smoothly). A DataTexture, so it needs no canvas and works in Node. Shared: do not dispose per owner. */
export function radialTexture(): THREE.DataTexture {
  if (radial) return radial;
  const S = 64, data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const r = Math.hypot(x - 31.5, y - 31.5) / 32, a = r >= 1 ? 0 : Math.pow(1 - r, 2.2), i = (y * S + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = 255; data[i + 3] = Math.round(a * 255);
  }
  radial = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  radial.magFilter = radial.minFilter = THREE.LinearFilter; radial.needsUpdate = true;
  return radial;
}
export function disposeFxTextures(): void { radial?.dispose(); radial = null; }

/** Free every geometry and material under `o` (shared textures are left alone). */
export function disposeTree(o: THREE.Object3D): void {
  o.traverse(n => {
    const m = n as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach(x => x.dispose()); else mat?.dispose();
    if ((n as THREE.InstancedMesh).isInstancedMesh) (n as THREE.InstancedMesh).dispose();
  });
  o.removeFromParent();
}

// ───────── Probes on the interior ─────────

/** Unit gradient of the depth field at (x, z): points into the open space. Zero where flat. */
export function depthGrad(c: CaveDef, x: number, z: number): { x: number; z: number } {
  const e = 0.25, gx = caveDepth(c, x + e, z).d - caveDepth(c, x - e, z).d, gz = caveDepth(c, x, z + e).d - caveDepth(c, x, z - e).d, l = Math.hypot(gx, gz);
  return l < 1e-6 ? { x: 0, z: 0 } : { x: gx / l, z: gz / l };
}

export interface Mount { x: number; y: number; z: number; nx: number; nz: number; d: number; roof: number }
/**
 * Walk from an open spot (sx, sz) along (dx, dz) until the rock's floor-slope has climbed `rise` m above the cave's base level:
 * that is a spot on the wall where a torch or crystal can be planted. Null if the wall is not found within `maxLen`, if it is
 * too steep to stand a torch (the roof is closer than `minGap` above it) or if the walk runs deep into the rock first.
 */
export function wallMount(c: CaveDef, sx: number, sz: number, dx: number, dz: number, rise: number, maxLen = 14, minGap = 1.7): Mount | null {
  const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
  for (let s = 0; s <= maxLen; s += 0.2) {
    const x = sx + dx * s, z = sz + dz * s, d = caveDepth(c, x, z).d;
    if (d < -1.15) return null;
    const fy = caveFloorY(c, x, z);
    if (fy - c.baseY - caveElev(c, x, z) >= rise) {
      const ry = caveRoofY(c, x, z);
      if (ry - fy < minGap) return null;
      const g = depthGrad(c, x, z);
      if (!g.x && !g.z) return null;
      return { x, y: fy, z, nx: g.x, nz: g.z, d, roof: ry };
    }
  }
  return null;
}

/** Basis matrix of a flat plane at `pos` whose normal is N and whose local +Y points toward `up` (projected): used for decals. */
export function planeMatrix(pos: THREE.Vector3, N: THREE.Vector3, up: THREE.Vector3, sx: number, sy: number, out = new THREE.Matrix4()): THREE.Matrix4 {
  const Z = N.clone().normalize(), Y = up.clone().sub(Z.clone().multiplyScalar(up.dot(Z)));
  if (Y.lengthSq() < 1e-6) Y.set(0, 0, 1).sub(Z.clone().multiplyScalar(Z.z));
  Y.normalize();
  const X = new THREE.Vector3().crossVectors(Y, Z).normalize();
  return out.makeBasis(X.multiplyScalar(sx), Y.multiplyScalar(sy), Z).setPosition(pos);
}

export const GLSL_NOISE = /* glsl */ `
float hash21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y); }
`;

/** Instanced billboard-quad geometry: unit plane plus per-instance attributes (name -> [itemSize, values]). */
export function instancedQuad(count: number, attrs: Record<string, [number, number[]]>): THREE.InstancedBufferGeometry {
  const base = new THREE.PlaneGeometry(1, 1), g = new THREE.InstancedBufferGeometry();
  g.index = base.index; g.setAttribute('position', base.getAttribute('position')); g.setAttribute('uv', base.getAttribute('uv'));
  for (const [k, [size, vals]] of Object.entries(attrs)) g.setAttribute(k, new THREE.InstancedBufferAttribute(new Float32Array(vals), size));
  g.instanceCount = count;
  return g;
}

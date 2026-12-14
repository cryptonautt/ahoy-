// Procedural textures and small shaders for the Mound: ape / serpent / scorpion glyph atlases (white-on-clear, tinted by the
// material), claw gouges, the scorched-earth floor, the slither trail, the radial cracks and a soft-point shader for dust, embers
// and smoke. Everything is generated from signed-distance primitives into DataTextures (no canvas, no assets, no document), so it
// also runs in Node tests and the CPU renders.
import * as THREE from 'three';
import { h01 } from './pit-geo';

type Prim = (x: number, y: number) => number;   // signed distance in the cell's 0..1 square (negative = inside)
const seg = (ax: number, ay: number, bx: number, by: number, w: number): Prim => (x, y) => {
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - dx * t, y - ay - dy * t) - w / 2;
};
const arc = (cx: number, cy: number, r: number, a0: number, a1: number, w: number): Prim => (x, y) => {
  let a = Math.atan2(y - cy, x - cx);
  const mid = (a0 + a1) / 2, half = Math.abs(a1 - a0) / 2;
  let da = Math.atan2(Math.sin(a - mid), Math.cos(a - mid));
  if (Math.abs(da) <= half) return Math.abs(Math.hypot(x - cx, y - cy) - r) - w / 2;
  a = da > 0 ? mid + half : mid - half;
  return Math.hypot(x - (cx + Math.cos(a) * r), y - (cy + Math.sin(a) * r)) - w / 2;
};
const disc = (cx: number, cy: number, r: number): Prim => (x, y) => Math.hypot(x - cx, y - cy) - r;
const ring = (cx: number, cy: number, r: number, w: number): Prim => (x, y) => Math.abs(Math.hypot(x - cx, y - cy) - r) - w / 2;
const spiral = (cx: number, cy: number, r0: number, r1: number, turns: number, w: number): Prim => (x, y) => {
  // Distance to an Archimedean spiral, by sampling it.
  let best = 9; const n = 90;
  for (let i = 0; i <= n; i++) { const t = i / n, a = t * turns * Math.PI * 2, r = r0 + (r1 - r0) * t; best = Math.min(best, Math.hypot(x - cx - Math.cos(a) * r, y - cy - Math.sin(a) * r)); }
  return best - w / 2;
};

function raster(size: number, prims: Prim[], soft = 0.012): Uint8Array {
  const d = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const x = (i + 0.5) / size, y = 1 - (j + 0.5) / size;
    let m = 9; for (const p of prims) m = Math.min(m, p(x, y));
    const a = Math.max(0, Math.min(1, 0.5 - m / soft)), o = (j * size + i) * 4;
    d[o] = d[o + 1] = d[o + 2] = 255; d[o + 3] = Math.round(a * 255);
  }
  return d;
}

const tex = (data: Uint8Array, w: number, h = w, repeat = false): THREE.DataTexture => {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.needsUpdate = true; return t;
};

/** 0 coiled serpent, 1 scorpion pincers, 2 horned ape-face, 3 six-armed sigil, 4 claw gouges. */
export const GLYPH_KINDS = 5;
export function glyphTexture(kind: number, size = 128): THREE.DataTexture {
  const P: Prim[] = [];
  const w = 0.045;
  switch (kind) {
    case 0: {   // serpent coiled in a spiral, head raised at the outer end with a forked tongue
      P.push(spiral(0.5, 0.46, 0.04, 0.34, 2.4, w));
      P.push(disc(0.5 + Math.cos(2.4 * Math.PI * 2) * 0.34, 0.46 + Math.sin(2.4 * Math.PI * 2) * 0.34, 0.06));
      P.push(seg(0.78, 0.84, 0.9, 0.93, 0.02), seg(0.78, 0.84, 0.92, 0.82, 0.02));
      break;
    }
    case 1: {   // two great pincers, a curled tail between them
      P.push(arc(0.2, 0.5, 0.34, -1.15, 1.15, w * 1.3), arc(0.8, 0.5, 0.34, Math.PI - 1.15, Math.PI + 1.15, w * 1.3));
      P.push(seg(0.5, 0.14, 0.5, 0.52, w * 0.8), arc(0.5, 0.7, 0.18, -0.4, 3.6, w * 0.9), seg(0.58, 0.86, 0.62, 0.95, w * 0.7));
      P.push(seg(0.52, 0.9, 0.45, 0.97, w * 0.5));
      break;
    }
    case 2: {   // a horned, ape-browed face
      P.push(ring(0.5, 0.46, 0.27, w), arc(0.28, 0.66, 0.26, 0.3, 2.0, w), arc(0.72, 0.66, 0.26, Math.PI - 2.0, Math.PI - 0.3, w));
      P.push(seg(0.34, 0.5, 0.46, 0.45, w * 1.3), seg(0.66, 0.5, 0.54, 0.45, w * 1.3), seg(0.5, 0.45, 0.5, 0.28, w * 0.6));
      P.push(seg(0.36, 0.3, 0.42, 0.34, w * 0.6), seg(0.42, 0.34, 0.5, 0.3, w * 0.6), seg(0.5, 0.3, 0.58, 0.34, w * 0.6), seg(0.58, 0.34, 0.64, 0.3, w * 0.6));
      break;
    }
    case 3: {   // six arms from a heart: two straight, four hooked
      P.push(ring(0.5, 0.5, 0.08, w), disc(0.5, 0.5, 0.03));
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.3, ex = 0.5 + Math.cos(a) * 0.3, ey = 0.5 + Math.sin(a) * 0.3, hk = i % 3 === 0 ? 0 : 1;
        P.push(seg(0.5 + Math.cos(a) * 0.08, 0.5 + Math.sin(a) * 0.08, ex, ey, w * 0.9));
        if (hk) P.push(seg(ex, ey, ex + Math.cos(a + 1.1) * 0.12, ey + Math.sin(a + 1.1) * 0.12, w * 0.9));
        else P.push(disc(ex, ey, 0.04));
      }
      P.push(ring(0.5, 0.5, 0.46, w * 0.6));
      break;
    }
    default: {  // four claw gouges (drawn dark, not glowing)
      for (let i = 0; i < 4; i++) { const o = 0.18 + i * 0.2; P.push(seg(o - 0.05, 0.9, o + 0.09, 0.12 + (i % 2) * 0.05, 0.05 - i * 0.003)); }
    }
  }
  return tex(raster(size, P), size);
}

/** Value noise helper for the floor textures. */
const vn = (x: number, y: number, s: number): number => {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = h01(ix, iy, s), b = h01(ix + 1, iy, s), c = h01(ix, iy + 1, s), d = h01(ix + 1, iy + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
};

/** The scorched, trampled floor of the pit: dark earth, ash and scuffs, fading to nothing at the rim (a disc decal). */
export function scorchTexture(size = 256): THREE.DataTexture {
  const d = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const x = (i + 0.5) / size * 2 - 1, y = (j + 0.5) / size * 2 - 1, r = Math.hypot(x, y);
    const n = 0.55 * vn(x * 6, y * 6, 3) + 0.3 * vn(x * 14, y * 14, 5) + 0.15 * vn(x * 34, y * 34, 7);
    const edge = 1 - Math.max(0, Math.min(1, (r - 0.62 - (n - 0.5) * 0.35) / 0.34));
    const core = Math.max(0, 1 - r / 0.4);
    const ash = Math.max(0, vn(x * 9 + 4, y * 9, 11) - 0.58) * 2.2;
    const o = (j * size + i) * 4;
    const k = 0.55 + 0.45 * n;
    d[o] = Math.min(255, (52 + 22 * ash + 26 * core) * k); d[o + 1] = Math.min(255, (40 + 20 * ash + 8 * core) * k); d[o + 2] = Math.min(255, (33 + 18 * ash) * k);
    d[o + 3] = Math.round(255 * Math.min(1, edge * (0.82 + 0.18 * n)));
  }
  return tex(d, size);
}

/** The slither trail across the earth: a band of fish-scale chevrons, darkest in the middle, soft at the sides (u across, v along). */
export function trailTexture(): THREE.DataTexture {
  const W = 64, H = 128, d = new Uint8Array(W * H * 4);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const u = (i + 0.5) / W * 2 - 1, v = j / H, o = (j * W + i) * 4;
    const chevron = Math.abs(((v * 8 + Math.abs(u) * 1.3) % 1) - 0.5) * 2;
    const side = Math.max(0, 1 - Math.abs(u) * Math.abs(u) * 1.15);
    const n = vn(i * 0.25, j * 0.25, 9);
    const dark = 0.5 + 0.5 * chevron;
    d[o] = 38 * dark + 20; d[o + 1] = 30 * dark + 18; d[o + 2] = 24 * dark + 14;
    d[o + 3] = Math.round(255 * Math.min(1, side * (0.55 + 0.3 * n) * (0.7 + 0.3 * (1 - chevron))));
  }
  return tex(d, W, H, true);
}

/** Soft round point sprites with per-point size, alpha and colour; `additive` for embers and glow. */
export function pointsMaterial(additive: boolean, scale = 1): THREE.ShaderMaterial {
  const px = typeof window !== 'undefined' ? Math.max(480, (window.innerHeight || 720) * Math.min(2, window.devicePixelRatio || 1)) : 720;
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: { uScale: { value: px * 1.1 * scale } },
    vertexShader: 'attribute float aSize; attribute float aAlpha; attribute vec3 aColor; varying float vA; varying vec3 vC; uniform float uScale;\n' +
      'void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * mv; gl_PointSize = clamp(aSize * uScale / max(0.5, -mv.z), 0.0, 220.0); vA = aAlpha; vC = aColor; }',
    fragmentShader: 'varying float vA; varying vec3 vC;\n' +
      'void main(){ vec2 p = gl_PointCoord * 2.0 - 1.0; float r = dot(p,p); if (r > 1.0) discard; float a = (1.0 - r); a *= a; gl_FragColor = vec4(vC, a * vA); }',
  });
}

/** The ribbons of the radial cracks: dark rim, glowing core, revealed from the mound outward by `uSpread`. attributes: aU (0 mound .. 1 tip), aSide (-1..1). */
export function crackMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    uniforms: { uSpread: { value: 0 }, uGlow: { value: 0.4 }, uTime: { value: 0 } },
    vertexShader: 'attribute float aU; attribute float aSide; varying float vU; varying float vS; void main(){ vU = aU; vS = aSide; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'varying float vU; varying float vS; uniform float uSpread; uniform float uGlow; uniform float uTime;\n' +
      'void main(){ float reveal = smoothstep(vU - 0.02, vU - 0.1, uSpread); if (reveal <= 0.0) discard; float s = abs(vS);\n' +
      ' float core = pow(1.0 - s, 3.0); float rim = smoothstep(1.0, 0.55, s);\n' +
      ' float pulse = 0.8 + 0.2 * sin(uTime * 2.3 + vU * 9.0);\n' +
      ' vec3 dark = vec3(0.05, 0.035, 0.03); vec3 hot = vec3(1.0, 0.42, 0.08);\n' +
      ' vec3 c = mix(dark, hot * (1.0 + 0.6 * core), core * uGlow * pulse * (1.0 - vU * 0.55));\n' +
      ' gl_FragColor = vec4(c, rim * reveal); }',
  });
}

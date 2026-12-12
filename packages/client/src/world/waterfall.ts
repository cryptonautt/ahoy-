// Hushfall, the big waterfall of Hushwater (Sleeper's Isle). Built from shared/hushwater.ts `waterfallOf`:
//   stream (above the lip) -> upper fall down the cliff face -> over a rock shelf (the porch roof of the cave) -> a free-falling
//   curtain that hangs in front of the cave mouth -> a pool with foam and ripples; spray, a faint rainbow and rock dressing.
// Everything is in island-local coordinates (world - def.x/z), is deterministic (hash, never Math.random) and is driven by the
// time/daylight given to update(). The water is ONE shader (streaks scrolling down the sheet, edge foam, fresnel, night dimming)
// on two meshes (the cascade and the curtain); the pool and the spray have their own small shaders.
import * as THREE from 'three';
import { FALLS_MOUTH, FALLS_POOL, groundY, hash, waterfallOf, type Falls, type IslandDef } from '@ahoy/shared';
const FALLS_POOL_W = FALLS_POOL.w;
import type { Quality } from '../state/store';
import { ROCK_STYLES, fbm3, realisticRock } from './rock-geometry';
import { makeFlowTexture } from './waterfall-textures';
import { outflowPath } from './waterfall-stream';
import { RING_COUNT, RING_PERIOD, SEC_MAX, curtainLayerOffsets, dropletCap, makeDroplets, mistCap, secondaryRings, sprayDensity, type Droplet } from './waterfall-spray';

/** Distance (m) in front of the mouth plane at which the curtain hangs. */
export const CURTAIN_W = 1.9;
/** The sheet rides this far above the rock it flows over (m). */
const FACE_OFF = 0.8;

const sm = (a: number, b: number, v: number): number => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Frame of the falls: u across the mouth, w out of the cave; island-local (x, z). */
export function fallsFrameLocal(def: IslandDef, f: Falls) {
  const s = Math.sin(f.yaw), c = Math.cos(f.yaw);
  return {
    local: (u: number, w: number): { x: number; z: number } => ({ x: f.x - def.x + u * c + w * s, z: f.z - def.z - u * s + w * c }),
    world: (u: number, w: number): { x: number; z: number } => ({ x: f.x + u * c + w * s, z: f.z - u * s + w * c }),
    side: { x: c, z: -s },
    out: { x: s, z: c },
  };
}

// ───────── The rock shelf (the cave's porch roof, the water's landing) ─────────

/** Top of the shelf (m above the falls' shelfY). */
const SHELF_TOP = 1.0;

/** A lofted lumpy slab: profile in (w, y) swept across u. Gives the water a ledge from the cliff to the brow over the mouth. */
export function buildShelf(f: Falls): THREE.BufferGeometry {
  const T = f.shelfY + SHELF_TOP, plate = f.shelfY - 1.4, floorY = f.padY - 1;
  const W = 9.4, NU = 30;
  // Corner points (w, y) of the profile; the 'plate' ones drop to the floor at the sides (so nothing hovers).
  type P = { w: number; y: number; k: 'back' | 'top' | 'front' | 'under' | 'low' };
  const prof = (u: number): P[] => {
    const bot = lerp(plate, floorY, sm(7.2, 8.6, Math.abs(u)));
    const edges: [number, number, number, number, number, P['k']][] = [
      [-19, floorY, -19, T, 2, 'back'], [-19, T, 0.5, T, 16, 'top'], [0.5, T, 0.9, T - 0.7, 2, 'front'],
      [0.9, T - 0.7, 0.75, bot, 3, 'front'], [0.75, bot, -14, bot, 10, 'under'], [-14, bot, -14, floorY, 2, 'low'], [-14, floorY, -19, floorY, 4, 'low'],
    ];
    const out: P[] = [];
    for (const [w0, y0, w1, y1, n, k] of edges) for (let i = 0; i < n; i++) out.push({ w: lerp(w0, w1, i / n), y: lerp(y0, y1, i / n), k });
    return out;
  };
  const count = prof(0).length;
  const pos = new Float32Array((NU + 1) * count * 3), kinds: string[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= NU; i++) {
    const u = -W + (2 * W * i) / NU, p = prof(u);
    for (let j = 0; j < count; j++) {
      let { w, y } = p[j]!;
      const n = fbm3(u * 0.45 + 3, y * 0.45, w * 0.45, f.lipV + 11, 3) - 0.5, n2 = fbm3(u * 1.6, y * 1.6 + 4, w * 1.6, f.lipV + 17, 2) - 0.5;
      const droop = sm(7.5, 9.4, Math.abs(u));
      if (p[j]!.k === 'top') { y += n * 0.55 + n2 * 0.25; if (w > -18) y -= droop * 1.4; }
      else if (p[j]!.k === 'front') { w += n * 0.5 + n2 * 0.2; y += n2 * 0.2; w -= droop * 0.8; }
      else if (p[j]!.k === 'under') y += n * 0.4;
      // the sides round off
      if (Math.abs(u) > 8.6 && p[j]!.k !== 'back') w -= sm(8.6, 9.4, Math.abs(u)) * 1.2;
      const o = (i * count + j) * 3;
      const q = fallsToLocalPlaceholder(u, w);
      pos[o] = q.x; pos[o + 1] = y; pos[o + 2] = q.z;
      kinds.push(p[j]!.k);
    }
  }
  for (let i = 0; i < NU; i++) {
    for (let j = 0; j < count; j++) {
      const a = i * count + j, b = i * count + ((j + 1) % count), c = (i + 1) * count + j, d = (i + 1) * count + ((j + 1) % count);
      idx.push(a, b, c, c, b, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  (g.userData as { kinds: string[]; count: number }).kinds = kinds;
  (g.userData as { count: number }).count = count;
  return g;
}
// (the shelf is built in the falls frame first, then moved into place by placeShelf)
function fallsToLocalPlaceholder(u: number, w: number): { x: number; z: number } { return { x: u, z: w }; }

function placeShelf(geo: THREE.BufferGeometry, def: IslandDef, f: Falls): void {
  const fr = fallsFrameLocal(def, f), p = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) { const q = fr.local(p.getX(i), p.getZ(i)); p.setXYZ(i, q.x, p.getY(i), q.z); }
  geo.computeVertexNormals();
  const nor = geo.getAttribute('normal') as THREE.BufferAttribute, col = new Float32Array(p.count * 3), c = new THREE.Color();
  const BASE = new THREE.Color('#7c746a'), DARK = new THREE.Color('#3f3a35'), MOSS = new THREE.Color('#566c39'), WET = new THREE.Color('#4a4a47');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), up = nor.getY(i);
    c.copy(BASE).multiplyScalar(0.78 + fbm3(x * 0.7, y * 1.4, z * 0.7, 91, 3) * 0.42);
    const band = Math.sin(y * 2.6 + fbm3(x * 0.3, y * 0.3, z * 0.3, 93, 2) * 5) * 0.5 + 0.5;
    c.multiplyScalar(0.94 + band * 0.1);
    c.lerp(DARK, (1 - sm(0, 0.5, up)) * 0.25 + (1 - sm(f.padY, f.padY + 4, y)) * 0.3);
    c.lerp(WET, sm(0.4, 1, up) * 0.35);
    c.lerp(MOSS, sm(0.45, 0.9, up) * sm(0.45, 0.7, fbm3(x * 0.5 + 5, y * 0.5, z * 0.5, 95, 2)) * 0.7);
    // wetness gradient: dark and glossy near the water (across the mouth) and in the spray zone low down
    const q = fr.local(0, 0), du = Math.abs((x - q.x) * fr.side.x + (z - q.z) * fr.side.z), dw = (x - q.x) * fr.out.x + (z - q.z) * fr.out.z;
    const wetK = (1 - sm(f.curtainHalfW * 0.8, f.curtainHalfW + 4, du)) * (1 - sm(-1, 8, Math.abs(dw - 1))) * 0.55 + (1 - sm(f.padY + 1, f.padY + 6, y)) * 0.25;
    c.multiplyScalar(1 - wetK * 0.5);
    c.lerp(MOSS, sm(0.3, 0.6, wetK) * sm(0.3, 0.8, fbm3(x * 0.8 + 9, y * 0.8, z * 0.8, 97, 2)) * 0.35);   // moss at the spray line
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeBoundingSphere();
}

// ───────── The water sheets ─────────

interface Row { x: number; z: number; y: number; hw: number; sx: number; sz: number; k: number; /** raise edge vertices to stay above ground */ ground: boolean }

/** A ribbon of rows (each row spans across its width); returns merged attribute arrays. */
class RibbonBuilder {
  pos: number[] = []; info: number[] = []; idx: number[] = [];
  private flow = 0;
  private prev: { x: number; y: number; z: number } | null = null;
  constructor(private readonly origin: { x: number; z: number }, private readonly cols: number) {}
  begin(): void { this.flow = 0; this.prev = null; this.lastRow = -1; }
  private lastRow = -1;
  row(r: Row): void {
    if (this.prev) this.flow += Math.hypot(r.x - this.prev.x, r.y - this.prev.y, r.z - this.prev.z);
    this.prev = { x: r.x, y: r.y, z: r.z };
    const base = this.pos.length / 3;
    for (let j = 0; j <= this.cols; j++) {
      const t = (j / this.cols) * 2 - 1;
      const x = r.x + r.sx * r.hw * t, z = r.z + r.sz * r.hw * t;
      let y = r.y;
      if (r.ground) y = Math.max(y, groundY(x + this.origin.x, z + this.origin.z) + 0.1);
      this.pos.push(x, y, z);
      this.info.push(this.flow, t, r.k, r.hw);
    }
    if (this.lastRow >= 0) {
      const pb = this.lastRow;
      for (let j = 0; j < this.cols; j++) { const a = pb + j, b = pb + j + 1, c = base + j, d = base + j + 1; this.idx.push(a, c, b, b, c, d); }
    }
    this.lastRow = base;
  }
  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aInfo', new THREE.Float32BufferAttribute(this.info, 4));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

/** Rows of the cascade: the stream, the upper fall and the run over the shelf, ending at the start of the curtain's brow. */
export function cascadeRows(def: IslandDef, f: Falls, quality: Quality): Row[] {
  const fr = fallsFrameLocal(def, f), rows: Row[] = [];
  const sub = quality === 'low' ? 1 : 3;
  // 1. The stream above the lip.
  const st = f.stream;
  for (let i = 0; i < st.length; i++) {
    for (let s = 0; s < (i === st.length - 1 ? 1 : sub); s++) {
      const a = st[i]!, b = st[Math.min(st.length - 1, i + 1)]!, t = s / sub;
      const x = lerp(a.x, b.x, t), z = lerp(a.z, b.z, t);
      const pv = st[Math.max(0, i - 1)]!, nx = st[Math.min(st.length - 1, i + 1)]!;
      let tx = nx.x - pv.x, tz = nx.z - pv.z; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
      const k = (i + t) / (st.length - 1);
      rows.push({ x: x - def.x, z: z - def.z, y: groundY(x, z) + 0.15, hw: lerp(1.7, f.lipHalfW * 0.85, k * k), sx: -tz, sz: tx, k: 0, ground: true });
    }
  }
  // 2. The upper fall: down the cliff face along u = 0, 0.9 m out from the rock, until it is level with the shelf.
  const N = quality === 'low' ? 22 : 44, stopY = f.shelfY + SHELF_TOP + 0.7;
  let wEnd = -f.lipV;
  for (let k = 1; k <= N; k++) {
    const w = -f.lipV + ((f.lipV - 3) * k) / N, ramp = sm(0, 3, k * (f.lipV - 3) / N);
    const wp = fr.world(0, w), q = fr.local(0, w + 0.9 * ramp);
    const y = groundY(wp.x, wp.z) + lerp(0.2, FACE_OFF, ramp);
    if (y <= stopY) { wEnd = w; break; }
    rows.push({ x: q.x, z: q.z, y, hw: lerp(f.lipHalfW * 0.85, f.lipHalfW * 1.25, sm(0, 1, k / N)), sx: fr.side.x, sz: fr.side.z, k: 1, ground: true });
    wEnd = w;
  }
  // 3. The run over the shelf, widening to the curtain's width, then the roll over the brow (ends where the curtain begins).
  const runY = stopY, steps = 8;
  for (let i = 0; i <= steps; i++) {
    const w = lerp(wEnd, -0.2, i / steps), q = fr.local(0, w);
    rows.push({ x: q.x, z: q.z, y: runY, hw: lerp(f.lipHalfW * 1.25, f.curtainHalfW - 0.4, i / steps), sx: fr.side.x, sz: fr.side.z, k: 1, ground: true });
  }
  const brow = 7;
  for (let i = 1; i <= brow; i++) {
    const s = i / brow, w = lerp(-0.2, CURTAIN_W, s), y = f.shelfY + (runY - f.shelfY) * (1 - Math.pow(s, 2.2)), q = fr.local(0, w);
    rows.push({ x: q.x, z: q.z, y, hw: lerp(f.curtainHalfW - 0.4, f.curtainHalfW, s), sx: fr.side.x, sz: fr.side.z, k: 1, ground: true });
  }
  return rows;
}

/** The free-falling curtain: a vertical sheet CURTAIN_W in front of the mouth plane, from shelfY down to the pool level. */
export function curtainRows(def: IslandDef, f: Falls, quality: Quality, layer = 0, wOff = 0): Row[] {
  const fr = fallsFrameLocal(def, f), rows: Row[] = [], N = quality === 'low' ? 8 : 20, top = f.shelfY - layer * 0.35, H = top - f.pool.y;
  for (let i = 0; i <= N; i++) {
    // the sheet thickens and fans outwards as it falls (outer layers bulge further)
    const s = i / N, y = i === N ? f.pool.y : top - H * s;
    const q = fr.local(0, CURTAIN_W + wOff + (0.5 + layer * 0.35) * s * s);
    rows.push({ x: q.x, z: q.z, y, hw: f.curtainHalfW * (1 + (0.04 + layer * 0.03) * s), sx: fr.side.x, sz: fr.side.z, k: 2, ground: false });
  }
  return rows;
}

const SHEET_VS = /* glsl */ `
attribute vec4 aInfo;
uniform float uTime; uniform float uWind; uniform float uShelfY; uniform float uPoolY;
varying vec4 vInfo; varying vec3 vN; varying vec3 vV; varying float vY;
#include <fog_pars_vertex>
void main() {
  vInfo = aInfo;
  vec3 p = position;
  // the free-falling curtain sways gently with the wind and ripples as it falls
  if (aInfo.z > 1.5) {
    float s = clamp((uShelfY - p.y) / max(uShelfY - uPoolY, 1.0), 0.0, 1.0);
    float sw = sin(p.y * 0.35 + uTime * 1.1 + aInfo.y * 1.5) * 0.12 + sin(p.y * 0.9 - uTime * 1.9 + aInfo.y * 3.0) * 0.05;
    p += normal * sw * (0.3 + uWind * 0.7) * smoothstep(0.0, 0.2, s);
  }
  vY = p.y;
  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  vN = normalize(normalMatrix * normal); vV = -mvPosition.xyz;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const NOISE_GLSL = /* glsl */ `
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }`;

const SHEET_FS = /* glsl */ `
uniform float uTime; uniform float uDay; uniform float uSimple; uniform float uHasTex; uniform float uLayer;
uniform float uShelfY; uniform float uPoolY; uniform float uPadY; uniform float uMouthHW; uniform sampler2D uFlow;
varying vec4 vInfo; varying vec3 vN; varying vec3 vV; varying float vY;
#include <fog_pars_fragment>
${NOISE_GLSL}
// flow noise: the generated tileable texture, or the procedural fallback (same look, no canvas needed)
vec3 FT(vec2 p) { return uHasTex > 0.5 ? texture2D(uFlow, p / 16.0).rgb : vec3(vn(p), vn(p * vec2(3.0, 0.4) + 7.0), vn(p * 2.1 + 3.0)); }
void main() {
  float kind = vInfo.z, across = vInfo.y, hw = vInfo.w;
  bool curt = kind > 1.5, casc = kind > 0.5 && !curt;
  float speed = kind < 0.5 ? 1.6 : (casc ? 5.5 : 9.0);
  float ax = across * hw, aa = abs(across);
  float s = curt ? clamp((uShelfY - vY) / max(uShelfY - uPoolY, 1.0), 0.0, 1.0) : 0.0;
  vec2 so = vec2(uLayer * 5.3, uLayer * 11.7);
  // several speeds layered: slow broad bands, medium ribbons, fast thin streaks, fine grain
  vec3 a = FT(vec2(ax * 0.55 + so.x, (vInfo.x - uTime * speed * 0.55) * 0.05));
  vec3 b = FT(vec2(ax * 1.3 + so.y, (vInfo.x - uTime * speed * 0.85) * 0.09));
  vec3 c = FT(vec2(ax * 4.2 + so.x, (vInfo.x - uTime * speed * 1.45) * 0.14));
  float grain = uSimple > 0.5 ? 0.5 : FT(vec2(ax * 9.5 + so.y, (vInfo.x - uTime * speed * 1.8) * 0.5)).b;
  float streak = a.r * 0.28 + b.r * 0.3 + c.g * 0.27 + grain * 0.15;
  // bulging and thinning ribbons give the sheet thickness; thinner toward the edges
  float ribbon = sin(ax * 0.9 + a.r * 6.0 + (vInfo.x - uTime * speed * 0.3) * 0.05) * 0.5 + 0.5;
  float thick = mix(0.3, 1.0, a.r * 0.55 + ribbon * 0.45) * (1.0 - 0.5 * pow(aa, 3.0));
  thick *= mix(1.0, 0.82, s);
  float edge = smoothstep(0.7, 1.0, aa);
  float aer = clamp(thick * 0.75 + (streak - 0.4) * 0.9 + s * 0.2 + edge * 0.35 * (0.5 + b.r), 0.0, 1.0);
  if (kind < 0.5) aer = clamp(aer + smoothstep(0.55, 0.78, c.g * b.r * 1.6) * 0.6, 0.0, 1.0);   // white-water riffles
  vec3 N = normalize(vN); vec3 V = normalize(vV);
  float fres = pow(1.0 - abs(dot(N, V)), 2.2);
  vec3 thin = curt ? vec3(0.20, 0.44, 0.50) : vec3(0.13, 0.33, 0.39);   // translucent blue-green where thin
  vec3 col = mix(thin, vec3(0.92, 0.97, 1.0), smoothstep(0.3, 0.8, aer));
  float a0 = mix(0.2, 0.95, smoothstep(0.15, 0.9, thick * 0.6 + aer * 0.5));
  if (casc) a0 = clamp(0.55 + aer * 0.4, 0.0, 0.95);
  if (kind < 0.5) a0 = clamp(0.62 + aer * 0.3, 0.0, 0.92);
  if (curt) {
    // lumpy rolling brow at the top; ropes and droplets break away toward the bottom
    float rope = smoothstep(0.28, 0.55, c.g * 0.55 + b.r * 0.45 + (1.0 - s) * 0.5);
    a0 *= mix(1.0, rope, smoothstep(0.55, 1.0, s));
    a0 *= mix(0.75 + 0.5 * a.r, 1.0, smoothstep(0.0, 0.1, s));
    if (uLayer > 0.5) a0 *= smoothstep(0.0, 0.07, s) * (0.72 - uLayer * 0.08);
    aer = max(aer, s * 0.6 * smoothstep(0.55, 0.8, grain));
    // over the cave mouth the water darkens and refracts: the opening shows through as a blurred shape
    float mouth = (1.0 - smoothstep(uMouthHW - 2.2, uMouthHW, abs(ax + (a.r - 0.5) * 1.2))) * (1.0 - smoothstep(9.0, 14.0, vY - uPadY));
    col = mix(col, vec3(0.03, 0.08, 0.09), mouth * 0.5 * (1.0 - aer) * (uLayer < 0.5 ? 1.0 : 0.5));
    a0 *= 1.0 - mouth * 0.22 * (1.0 - aer);
  }
  float day = mix(0.16, 1.0, uDay);
  col *= day;
  col += vec3(0.05, 0.075, 0.12) * (1.0 - uDay) * aer;                    // moon sheen on the white water
  col += vec3(0.55, 0.7, 0.72) * (fres * 0.22 + edge * 0.1) * day;       // rim of light at the edges
  float a1 = clamp(a0 + fres * 0.16, 0.0, 0.95);
  a1 *= 1.0 - smoothstep(0.86, 1.0, aa) * (curt ? 0.85 : 0.5);
  gl_FragColor = vec4(col, a1);
  #include <fog_fragment>
}`;

const POOL_VS = /* glsl */ `
attribute vec2 aL; varying vec2 vL; varying vec3 vN; varying vec3 vV; varying float vR;
attribute float aR;
#include <fog_pars_vertex>
void main() {
  vL = aL; vR = aR;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * vec3(0.0, 1.0, 0.0)); vV = -mvPosition.xyz;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const POOL_FS = /* glsl */ `
uniform float uTime; uniform float uDay; uniform float uHalfW; uniform float uCW; uniform float uSimple; uniform float uRain;
uniform vec3 uSec[${SEC_MAX}]; uniform float uSecN;
varying vec2 vL; varying vec3 vN; varying vec3 vV; varying float vR;
#include <fog_pars_fragment>
${NOISE_GLSL}
void main() {
  // distance from the line where the curtain lands (a segment across the mouth at w = uCW)
  vec2 d = vec2(max(abs(vL.x) - uHalfW * 0.92, 0.0), vL.y - uCW - 0.5);
  float dd = length(d);
  float ripple = vn(vL * 1.3 + vec2(uTime * 0.35, -uTime * 0.2)) * 0.6 + vn(vL * 3.1 - vec2(uTime * 0.5, uTime * 0.3)) * 0.4;
  float fall = 1.0 - smoothstep(0.0, 14.0, dd);
  // flow lines: streaks stretched along the way out from the impact, sliding away
  float flow = vn(vec2(vL.x * 1.7, dd * 0.55 - uTime * 1.25)) * vn(vec2(vL.x * 3.9 + 5.0, dd * 0.9 - uTime * 1.9));
  // expanding concentric rings from the landing line, one every few tenths of a second, fading as they spread
  float rings = 0.0;
  for (int i = 0; i < ${RING_COUNT}; i++) {
    float age = mod(uTime - float(i) * ${RING_PERIOD.toFixed(3)}, ${(RING_PERIOD * RING_COUNT).toFixed(3)});
    float rr = dd - 1.4 - age * 3.4;
    rings += exp(-rr * rr * 2.6) * (1.0 - age / ${(RING_PERIOD * RING_COUNT).toFixed(3)});
  }
  // tiny secondary rings where big drops fall back
  float sec = 0.0;
  for (int j = 0; j < ${SEC_MAX}; j++) {
    if (float(j) < uSecN) { float rr = length(vL - uSec[j].xy) - uSec[j].z * 1.8; sec += exp(-rr * rr * 16.0) * (1.0 - uSec[j].z / 1.2); }
  }
  // the standing foam boil: churning turbulence that rises and falls
  float zone = 1.0 - smoothstep(0.0, 3.4 + 1.2 * vn(vL * 0.7 + uTime * 0.3), dd);
  vec2 wp = vec2(vn(vL * 1.7 + vec2(uTime * 0.8, -uTime * 0.6)), vn(vL * 1.7 + 7.0 - vec2(uTime * 0.5, uTime * 0.7))) - 0.5;
  float churn = 0.65 + 0.35 * sin(uTime * 2.1 + vn(vL * 0.9) * 6.28);
  float t1 = vn(vL * 2.3 + wp * 2.6 + vec2(0.0, -uTime * 1.1));
  float boil = zone * smoothstep(0.28, 0.68, t1 * churn + zone * 0.38);
  float lace = (1.0 - smoothstep(3.0, 6.5 + 2.0 * vn(vL * 0.8 + uTime * 0.2), dd)) * smoothstep(0.55, 0.8, vn(vL * 3.4 + vec2(uTime * 0.6, uTime * 0.3))) * 0.5;
  // bubbles and foam streaks spiralling slowly and fading
  float sa = dd * 0.5 - uTime * 0.35, cs = cos(sa), sn = sin(sa);
  vec2 sw = mat2(cs, -sn, sn, cs) * vL;
  float bub = uSimple > 0.5 ? 0.0 : smoothstep(0.8, 0.9, vn(sw * 3.3 + 2.0)) * (1.0 - smoothstep(2.0, 9.0, dd)) * 0.6;
  float foam = max(max(boil, lace), bub);
  // shore foam lacing along the rim
  float rimN = vn(vec2(atan(vL.y - ${FALLS_POOL_W.toFixed(1)}, vL.x) * 5.0, uTime * 0.15) + vR * 4.0);
  float shore = smoothstep(0.86, 0.97, vR) * smoothstep(0.35, 0.75, rimN + 0.25 * sin(vR * 70.0 - uTime * 2.2 + rimN * 5.0));
  foam = max(foam, shore * 0.8);
  vec3 V = normalize(vV);
  float fres = pow(1.0 - clamp(V.y, 0.0, 1.0), 3.0);
  vec3 deep = vec3(0.045, 0.14, 0.18), shallow = vec3(0.22, 0.46, 0.50), sky = vec3(0.62, 0.78, 0.86);
  float centre = 1.0 - smoothstep(0.0, 0.62, vR);                         // the pool is deepest in the middle
  vec3 col = mix(deep, shallow, smoothstep(0.35, 1.0, vR) * 0.85 + ripple * 0.22 + flow * 0.18 * fall);
  col = mix(col, sky, fres * 0.55);
  col = mix(col, vec3(0.92, 0.97, 1.0), clamp(foam + flow * zone * 0.25 + (rings * 0.28 + sec * 0.4) * (0.3 + fall), 0.0, 1.0));
  col *= 1.0 - centre * 0.18 * (1.0 - foam);
  col *= mix(0.16, 1.0, uDay);
  float a = 0.9 * (1.0 - smoothstep(0.82, 1.0, vR));
  gl_FragColor = vec4(col, a);
  #include <fog_fragment>
}`;

// Mist: big soft puffs that rise, billow and drift downwind (alpha-blended).
const SPRAY_VS = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime; uniform vec3 uOrg; uniform vec2 uCS; uniform vec2 uWind; uniform float uSpan; uniform float uSize; uniform vec3 uCam; uniform float uCW; uniform float uDensity;
varying float vA; varying float vS;
void main() {
  float life = 2.8 + aSeed.y * 2.6;
  float ph = fract(uTime / life + aSeed.x);
  float u = (aSeed.z * 2.0 - 1.0) * uSpan;
  float rise = (1.0 - (1.0 - ph) * (1.0 - ph)) * (3.0 + aSeed.w * 8.0);
  float out_ = uCW + 0.3 + ph * (1.0 + aSeed.y * 3.5) + sin(uTime * 0.7 + aSeed.x * 20.0) * 0.4 * ph;
  float drift = ph * ph * 6.0;
  float bill = sin(uTime * 0.5 + aSeed.w * 30.0 + ph * 4.0) * ph * 1.2;     // billowing
  vec3 p;
  p.x = uOrg.x + (u + bill) * uCS.x + out_ * uCS.y + uWind.x * drift;
  p.z = uOrg.z - (u + bill) * uCS.y + out_ * uCS.x + uWind.y * drift;
  p.y = uOrg.y + 0.3 + rise;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = -mv.z;
  float near = smoothstep(1.5, 7.0, dist);          // never a white-out when the camera is in the mist
  float keep = step(aSeed.x, uDensity);              // fewer puffs in calm weather, all of them in a storm
  vA = sin(ph * 3.14159) * (0.4 + 0.35 * aSeed.w) * near * keep;
  vS = aSeed.z * 17.0 + aSeed.y * 5.0;
  gl_PointSize = clamp(uSize * (0.6 + ph * 2.2) * (14.0 + aSeed.y * 18.0) / max(dist, 1.0), 1.0, 170.0);
}`;
const SPRAY_FS = /* glsl */ `
uniform float uDay; uniform float uDensity; varying float vA; varying float vS;
void main() {
  vec2 c = gl_PointCoord - 0.5; float r = length(c) * 2.0;
  float ang = atan(c.y, c.x);
  float lump = 0.82 + 0.18 * sin(ang * 3.0 + vS) * sin(ang * 5.0 - vS * 1.7);   // uneven puff outline
  float a = (1.0 - smoothstep(0.15, lump, r)) * vA * 0.5 * (0.85 + 0.5 * uDensity);
  if (a < 0.004) discard;
  gl_FragColor = vec4(vec3(0.9, 0.95, 1.0) * mix(0.25, 1.0, uDay), a);
}`;

// Droplets: instanced points on ballistic arcs (gravity), mirrored by waterfall-spray.dropletAt.
const DROP_VS = /* glsl */ `
attribute vec4 aA; attribute vec4 aB; attribute vec4 aC;
uniform float uTime; uniform vec3 uOrg; uniform vec2 uCS; uniform vec2 uWind; uniform float uDensity; uniform float uBaseY;
varying float vA;
void main() {
  float ph = fract(uTime / aB.w + aA.w);
  float tau = ph * aB.w;
  float u = aA.x + aB.x * tau, w = aA.y + aB.y * tau;
  float y = aA.z + aB.z * tau - 4.9 * tau * tau;
  vec3 p;
  p.x = uOrg.x + u * uCS.x + w * uCS.y + uWind.x * tau * tau * 0.45;
  p.z = uOrg.z - u * uCS.y + w * uCS.x + uWind.y * tau * tau * 0.45;
  p.y = uBaseY + y;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = -mv.z;
  float near = smoothstep(1.0, 4.0, dist);          // fades close to the lens; never blocks the view into the cave
  float keep = step(aC.z, uDensity);
  vA = smoothstep(0.0, 0.04, ph) * (1.0 - smoothstep(0.82, 1.0, ph)) * near * keep;
  gl_PointSize = clamp(aC.x * 46.0 / max(dist, 1.0), 1.5, 26.0);
}`;
const DROP_FS = /* glsl */ `
uniform float uDay; varying float vA;
void main() {
  vec2 c = gl_PointCoord - 0.5; float r = length(c) * 2.0;
  float a = (1.0 - smoothstep(0.25, 1.0, r)) * vA * 0.75;
  if (a < 0.01) discard;
  gl_FragColor = vec4(vec3(0.88, 0.95, 1.0) * mix(0.22, 1.0, uDay), a);
}`;

const RAINBOW_VS = /* glsl */ `varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const RAINBOW_FS = /* glsl */ `
uniform float uAmt; uniform float uIn; uniform float uOut; varying vec2 vP;
vec3 hue(float h) { return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0); }
void main() {
  float r = length(vP), t = (r - uIn) / (uOut - uIn);
  if (t < 0.0 || t > 1.0) discard;
  vec3 c = hue(0.0 + (1.0 - t) * 0.72);
  float a = sin(t * 3.14159) * uAmt;
  gl_FragColor = vec4(c * a, a);
}`;

export interface WaterfallView {
  group: THREE.Group;
  meshes: { cascade: THREE.Mesh; curtain: THREE.Mesh; pool: THREE.Mesh; shelf: THREE.Mesh };
  /** `close` false (camera far from the island) culls the whole fall. */
  update(t: number, daylight: number, wind: number, rain: number, cam: THREE.Vector3, close?: boolean): void;
  wetMaterials: THREE.MeshStandardMaterial[];
  dispose(): void;
}

export function buildWaterfall(def: IslandDef, quality: Quality): WaterfallView {
  const f = waterfallOf(def), fr = fallsFrameLocal(def, f);
  const group = new THREE.Group();
  group.name = 'hushfall';
  const owned: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(o: T): T => { owned.push(o); return o; };
  const low = quality === 'low', high = quality === 'high';
  const origin = { x: def.x, z: def.z };

  // Water shader: one material per sheet layer (same program, different noise offsets), sharing the generated flow texture.
  const flowTex = makeFlowTexture();
  if (flowTex) own(flowTex);
  const sheetMats: THREE.ShaderMaterial[] = [];
  const mkMat = (layer: number): THREE.ShaderMaterial => {
    const m = own(new THREE.ShaderMaterial({
      vertexShader: SHEET_VS, fragmentShader: SHEET_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
        uTime: { value: 0 }, uDay: { value: 1 }, uSimple: { value: low ? 1 : 0 }, uWind: { value: 0 }, uLayer: { value: layer },
        uHasTex: { value: flowTex ? 1 : 0 }, uFlow: { value: null }, uShelfY: { value: f.shelfY }, uPoolY: { value: f.pool.y },
        uPadY: { value: f.padY }, uMouthHW: { value: FALLS_MOUTH.halfW },
      }]),
    }));
    m.uniforms.uFlow!.value = flowTex;
    sheetMats.push(m);
    return m;
  };
  const sheetMat = mkMat(0);
  const mkSheet = (rows: Row[], name: string, order: number, mat: THREE.Material = sheetMat, cols = low ? 6 : 12): THREE.Mesh => {
    const b = new RibbonBuilder(origin, cols);
    b.begin();
    for (const r of rows) b.row(r);
    const m = new THREE.Mesh(own(b.geometry()), mat);
    m.name = name; m.renderOrder = order; m.frustumCulled = false; m.userData.skipAutoShadow = true;
    group.add(m);
    return m;
  };
  const cascade = mkSheet(cascadeRows(def, f, quality), 'falls-cascade', 3);
  const curtain = mkSheet(curtainRows(def, f, quality), 'falls-curtain', 4);
  // stacked, offset curtain layers (parallax, body): medium 2, high 3 sheets in total
  curtainLayerOffsets(quality).forEach((off, layer) => {
    if (layer === 0) return;
    mkSheet(curtainRows(def, f, quality, layer, off), `falls-curtain-${layer}`, 4 + layer * 0.1, mkMat(layer), 16);
  });
  // the outflow: a short stream from the pool downhill across the plain (only over dry, falling ground)
  const out = outflowPath(f);
  if (out.length >= 3) {
    const rows: Row[] = out.map((p, i) => {
      const a = out[Math.max(0, i - 1)]!, b = out[Math.min(out.length - 1, i + 1)]!;
      let tx = b.x - a.x, tz = b.z - a.z; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
      return { x: p.x - def.x, z: p.z - def.z, y: p.y + 0.12, hw: lerp(3.4, 2.0, i / (out.length - 1)), sx: -tz, sz: tx, k: 0, ground: true };
    });
    mkSheet(rows, 'falls-outflow', 3, mkMat(0), 10);
  }
  // wet decal on the cliff face beside and below the cascade: a dark, glossy strip hugging the rock
  {
    const fr2 = fr, rows: Row[] = [], N = 16;
    for (let k = 0; k <= N; k++) {
      const w = -f.lipV + ((f.lipV - 3) * k) / N, q = fr2.local(0, w), wp = fr2.world(0, w);
      rows.push({ x: q.x, z: q.z, y: groundY(wp.x, wp.z) + 0.05, hw: f.lipHalfW * (1.35 + 0.5 * k / N), sx: fr2.side.x, sz: fr2.side.z, k: 1, ground: true });
    }
    const wm = own(new THREE.MeshStandardMaterial({ color: '#0b120f', roughness: 0.18, metalness: 0.1, transparent: true, opacity: 0.38, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide }));
    const m = mkSheet(rows, 'falls-wet-decal', 1, wm, 8);
    m.receiveShadow = true;
  }

  // The shelf (rock the water lands on and runs over).
  const shelfGeo = own(buildShelf(f));
  placeShelf(shelfGeo, def, f);
  const rockMat = own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.02, side: THREE.DoubleSide }));   // damp: a little sheen
  const shelf = new THREE.Mesh(shelfGeo, rockMat);
  shelf.name = 'falls-shelf'; shelf.castShadow = high; shelf.receiveShadow = true;
  group.add(shelf);

  // Boulders: brow of the shelf, the sides of the cliff and the rim of the pool (one instanced mesh per size class).
  const boulderGeo = [own(realisticRock(f.lipV + 3, ROCK_STYLES.boulder)), own(realisticRock(f.lipV + 8, ROCK_STYLES.boulder))];
  const mats: THREE.Matrix4[][] = [[], []];
  const cols: THREE.Color[][] = [[], []];
  const q = new THREE.Quaternion(), e = new THREE.Euler(), P = new THREE.Vector3(), S = new THREE.Vector3(), c = new THREE.Color();
  const add = (u: number, w: number, y: number, r: number, sy: number, seed: number, tone: number): void => {
    const p = fr.local(u, w), v = seed % 2;
    e.set((hash(seed, 1, 5) - 0.5) * 0.3, hash(seed, 2, 5) * 6.28, (hash(seed, 3, 5) - 0.5) * 0.3);
    q.setFromEuler(e); P.set(p.x, y, p.z); S.set(r * (0.9 + hash(seed, 4, 5) * 0.3), r * sy, r * (0.9 + hash(seed, 5, 5) * 0.3));
    mats[v]!.push(new THREE.Matrix4().compose(P, q, S));
    cols[v]!.push(c.clone().setRGB(tone * 0.95, tone, tone * 0.9).lerp(new THREE.Color('#6f8a4a'), hash(seed, 6, 5) * 0.25));
  };
  // brow: big mossy boulders sitting on the slab, the flow runs round and over them
  const nBrow = low ? 6 : 11;
  for (let i = 0; i < nBrow; i++) {
    const u = lerp(-f.curtainHalfW + 0.8, f.curtainHalfW - 0.8, (i + 0.5 + (hash(i, 7, 9) - 0.5) * 0.6) / nBrow);
    const w = -3.4 + hash(i, 8, 9) * 3.0;
    add(u, w, f.shelfY + SHELF_TOP - 0.55, 1.1 + hash(i, 9, 9) * 0.9, 0.8, 100 + i, 0.8);
  }
  // flanks of the cascade and of the porch
  for (let i = 0; i < (low ? 8 : 18); i++) {
    const side = i % 2 ? 1 : -1, w = -f.lipV + 3 + hash(i, 10, 9) * (f.lipV - 9), u = side * (f.lipHalfW + 1.2 + hash(i, 11, 9) * 3.5);
    const wp = fr.world(u, w);
    add(u, w, groundY(wp.x, wp.z) - 0.4, 1.4 + hash(i, 12, 9) * 1.6, 0.9, 200 + i, 0.72);
  }
  // pool rim: a ring of rocks and moss stones, none in front of the mouth's porch path (the player walks out toward -u..+u freely)
  const rim = low ? 12 : 26;
  for (let i = 0; i < rim; i++) {
    const a = (i / rim) * Math.PI * 2 + hash(i, 13, 9) * 0.2, rr = f.pool.r * (0.98 + hash(i, 14, 9) * 0.22);
    const u = Math.cos(a) * rr, w = FALLS_POOL_W + Math.sin(a) * rr;
    if (w < 3.2 && Math.abs(u) < f.curtainHalfW + 1) continue;       // keep the landing line clear
    if (hash(i, 15, 9) < 0.28) continue;                            // gaps where the shore is open
    const wp = fr.world(u, w);
    add(u, w, groundY(wp.x, wp.z) - 0.25, 0.55 + hash(i, 16, 9) * 0.9, 0.7, 300 + i, 0.66);
  }
  const rockMats: THREE.MeshStandardMaterial[] = [rockMat];
  boulderGeo.forEach((g, v) => {
    const n = mats[v]!.length; if (!n) return;
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0 });
    own(m); rockMats.push(m);
    const im = new THREE.InstancedMesh(g, m, n);
    for (let i = 0; i < n; i++) { im.setMatrixAt(i, mats[v]![i]!); im.setColorAt(i, cols[v]![i]!); }
    im.instanceMatrix.needsUpdate = true; im.name = `falls-boulders-${v}`; im.castShadow = high; im.receiveShadow = true; im.frustumCulled = false;
    group.add(im);
    owned.push({ dispose: () => im.dispose() });
  });

  // Ferns and reeds round the pool (crossed bent blades, one instanced mesh).
  {
    const blade = new THREE.BufferGeometry();
    const bp: number[] = [], bc: number[] = [], bi: number[] = [];
    const B = 7;
    for (let k = 0; k < B; k++) {
      const a = (k / B) * Math.PI * 2, dx = Math.cos(a), dz = Math.sin(a), n = bp.length / 3;
      const px = -dz * 0.07, pz = dx * 0.07;
      bp.push(0 - px, 0, 0 - pz, 0 + px, 0, 0 + pz, dx * 0.55 - px * 0.6, 0.55, dz * 0.55 - pz * 0.6, dx * 0.55 + px * 0.6, 0.55, dz * 0.55 + pz * 0.6, dx * 1.0, 0.5, dz * 1.0);
      bc.push(0.16, 0.30, 0.10, 0.16, 0.30, 0.10, 0.28, 0.5, 0.16, 0.28, 0.5, 0.16, 0.36, 0.6, 0.2);
      bi.push(n, n + 1, n + 2, n + 1, n + 3, n + 2, n + 2, n + 3, n + 4);
    }
    blade.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3));
    blade.setAttribute('color', new THREE.Float32BufferAttribute(bc, 3));
    blade.setIndex(bi); blade.computeVertexNormals();
    own(blade);
    const fm = own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }));
    rockMats.push(fm);
    const nPool = low ? 18 : 46, nF = nPool + (low ? 6 : 22), im = new THREE.InstancedMesh(blade, fm, nF), m4 = new THREE.Matrix4();
    let cnt = 0;
    for (let i = 0; i < nF; i++) {
      const a = hash(i, 20, 9) * Math.PI * 2, rr = f.pool.r * (0.86 + hash(i, 21, 9) * 0.3);
      let u = Math.cos(a) * rr, w = FALLS_POOL_W + Math.sin(a) * rr;
      // the last ones dress the spray line: either side of the fall at the foot of the cliff, where the mist keeps everything wet
      if (i >= nPool) { u = (i % 2 ? 1 : -1) * (f.curtainHalfW + 0.5 + hash(i, 24, 9) * 5); w = 0.5 + hash(i, 25, 9) * 4; }
      else if (w < 3.4 && Math.abs(u) < f.curtainHalfW + 1.5) continue;
      const wp = fr.world(u, w), l = fr.local(u, w), g = groundY(wp.x, wp.z);
      if (g < f.pool.y - 0.05) continue;
      const s = 0.8 + hash(i, 22, 9) * 1.1;
      q.setFromEuler(e.set(0, hash(i, 23, 9) * 6.28, 0));
      im.setMatrixAt(cnt++, m4.compose(P.set(l.x, g - 0.05, l.z), q, S.set(s, s, s)));
    }
    im.count = cnt; im.instanceMatrix.needsUpdate = true; im.name = 'falls-ferns'; im.frustumCulled = false;
    group.add(im);
    owned.push({ dispose: () => im.dispose() });
  }

  // The pool: a disc in the falls frame at pool level, edge fading out where the shore takes over (the ground hides the rest).
  const poolMat = own(new THREE.ShaderMaterial({
    vertexShader: POOL_VS, fragmentShader: POOL_FS, transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uDay: { value: 1 }, uHalfW: { value: f.curtainHalfW }, uCW: { value: CURTAIN_W }, uSimple: { value: low ? 1 : 0 }, uRain: { value: 0 }, uSec: { value: Array.from({ length: SEC_MAX }, () => new THREE.Vector3()) }, uSecN: { value: 0 } }]),
  }));
  const poolGeo = own(new THREE.BufferGeometry());
  {
    const R = low ? 3 : 6, A = low ? 20 : 40, pp: number[] = [], pl: number[] = [], pr: number[] = [], pi: number[] = [];
    const cw = FALLS_POOL_W;
    pp.push(...(() => { const l = fr.local(0, cw); return [l.x, f.pool.y, l.z]; })()); pl.push(0, cw); pr.push(0);
    for (let r = 1; r <= R; r++) for (let a = 0; a < A; a++) {
      const rr = (r / R) * f.pool.r * 1.04, th = (a / A) * Math.PI * 2, u = Math.cos(th) * rr, w = cw + Math.sin(th) * rr, l = fr.local(u, w);
      pp.push(l.x, f.pool.y, l.z); pl.push(u, w); pr.push(r / R / 1.0 * 1.04 / 1.04);
    }
    for (let a = 0; a < A; a++) { const b = (a + 1) % A; pi.push(0, 1 + b, 1 + a); }
    for (let r = 1; r < R; r++) for (let a = 0; a < A; a++) {
      const b = (a + 1) % A, i0 = 1 + (r - 1) * A, i1 = 1 + r * A;
      pi.push(i0 + a, i0 + b, i1 + a, i0 + b, i1 + b, i1 + a);
    }
    poolGeo.setAttribute('position', new THREE.Float32BufferAttribute(pp, 3));
    poolGeo.setAttribute('aL', new THREE.Float32BufferAttribute(pl, 2));
    poolGeo.setAttribute('aR', new THREE.Float32BufferAttribute(pr, 1));
    poolGeo.setIndex(pi);
    poolGeo.computeBoundingSphere();
  }
  const pool = new THREE.Mesh(poolGeo, poolMat);
  pool.name = 'falls-pool'; pool.renderOrder = 2; pool.frustumCulled = false; pool.userData.skipAutoShadow = true;
  group.add(pool);

  // Mist: soft puffs rising where the curtain lands, billowing and drifting downwind.
  let sprayMat: THREE.ShaderMaterial | null = null;
  const baseV = new THREE.Vector3(f.x - def.x, f.pool.y, f.z - def.z), csV = new THREE.Vector2(Math.cos(f.yaw), Math.sin(f.yaw));
  if (!low) {
    const n = mistCap(quality), seed = new Float32Array(n * 4), pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) seed[i * 4 + k] = hash(i, 30 + k, 17);
    const g = own(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    sprayMat = own(new THREE.ShaderMaterial({
      vertexShader: SPRAY_VS, fragmentShader: SPRAY_FS, transparent: true, depthWrite: false,
      uniforms: {
        uTime: { value: 0 }, uDay: { value: 1 }, uSize: { value: high ? 1 : 1.25 }, uDensity: { value: 0.6 },
        uOrg: { value: baseV.clone() }, uCS: { value: csV.clone() },
        uWind: { value: new THREE.Vector2() }, uSpan: { value: f.curtainHalfW * 0.95 }, uCam: { value: new THREE.Vector3() }, uCW: { value: CURTAIN_W },
      },
    }));
    const pts = new THREE.Points(g, sprayMat);
    pts.name = 'falls-spray'; pts.frustumCulled = false; pts.renderOrder = 5; pts.userData.skipAutoShadow = true;
    group.add(pts);
  }

  // Droplets: instanced points on ballistic arcs. Impact drops spring from where the curtain lands; brow drops from the boulders
  // on the shelf where the water breaks over them. Big impact drops also make tiny rings on the pool when they land.
  const dropMats: THREE.ShaderMaterial[] = [];
  let impactDrops: Droplet[] = [];
  const mkDrops = (kind: 'impact' | 'brow', name: string, baseY: number, span: number, w0: number): Droplet[] => {
    const n = dropletCap(quality, kind);
    if (!n) return [];
    const ds = makeDroplets(kind, n, span, w0);
    const A = new Float32Array(n * 4), B = new Float32Array(n * 4), C = new Float32Array(n * 4);
    ds.forEach((d, i) => {
      A.set([d.u, d.w, d.y, d.off], i * 4); B.set([d.vu, d.vw, d.vy, d.life], i * 4); C.set([d.size, d.big ? 1 : 0, d.rand, 0], i * 4);
    });
    const g = own(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('aA', new THREE.BufferAttribute(A, 4)); g.setAttribute('aB', new THREE.BufferAttribute(B, 4)); g.setAttribute('aC', new THREE.BufferAttribute(C, 4));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    const m = own(new THREE.ShaderMaterial({
      vertexShader: DROP_VS, fragmentShader: DROP_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 }, uDay: { value: 1 }, uDensity: { value: 0.6 }, uBaseY: { value: baseY },
        uOrg: { value: baseV.clone() }, uCS: { value: csV.clone() }, uWind: { value: new THREE.Vector2() },
      },
    }));
    dropMats.push(m);
    const pts = new THREE.Points(g, m);
    pts.name = name; pts.frustumCulled = false; pts.renderOrder = 5.5; pts.userData.skipAutoShadow = true;
    group.add(pts);
    return ds;
  };
  impactDrops = mkDrops('impact', 'falls-droplets', f.pool.y, f.curtainHalfW * 0.9, CURTAIN_W + 0.6);
  mkDrops('brow', 'falls-brow-splash', f.shelfY + SHELF_TOP - 0.1, f.curtainHalfW - 1.2, -1.2);

  // A faint rainbow in the mist (daylight, no rain): an arc facing out of the cave, behind the pool.
  let rbMat: THREE.ShaderMaterial | null = null;
  if (!low) {
    rbMat = own(new THREE.ShaderMaterial({
      vertexShader: RAINBOW_VS, fragmentShader: RAINBOW_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      uniforms: { uAmt: { value: 0 }, uIn: { value: 17 }, uOut: { value: 20 } },
    }));
    const g = own(new THREE.RingGeometry(16.5, 20.5, 48, 1, 0.12, Math.PI - 0.24));
    const arc = new THREE.Mesh(g, rbMat);
    const l = fr.local(0, 9);
    arc.position.set(l.x, f.pool.y + 0.5, l.z); arc.rotation.y = f.yaw; arc.renderOrder = 6; arc.name = 'falls-rainbow'; arc.frustumCulled = false;
    group.add(arc);
  }

  const wet = rockMats;
  return {
    group,
    meshes: { cascade, curtain, pool, shelf },
    wetMaterials: wet,
    update(t, daylight, wind, rain, cam, close = true) {
      group.visible = close;                                   // culled when the camera is far from the island
      if (!close) return;
      const day = THREE.MathUtils.clamp(daylight, 0, 1), wv = THREE.MathUtils.clamp(wind, 0, 3), dens = sprayDensity(rain, wv);
      for (const m of sheetMats) { m.uniforms.uTime!.value = t; m.uniforms.uDay!.value = day; m.uniforms.uWind!.value = wv; }
      poolMat.uniforms.uTime!.value = t; poolMat.uniforms.uDay!.value = day; poolMat.uniforms.uRain!.value = rain;
      if (impactDrops.length) {
        const rings = secondaryRings(impactDrops, t), arr = poolMat.uniforms.uSec!.value as THREE.Vector3[];
        rings.forEach((r, i) => arr[i]!.set(r.u, r.w, r.age));
        poolMat.uniforms.uSecN!.value = rings.length;
      }
      const wx = (0.6 * wv + 0.3) * (1 + 0.5 * rain), wz = 0.2 * wv * (1 + 0.5 * rain);
      if (sprayMat) {
        sprayMat.uniforms.uTime!.value = t; sprayMat.uniforms.uDay!.value = day; sprayMat.uniforms.uDensity!.value = dens;
        (sprayMat.uniforms.uWind!.value as THREE.Vector2).set(wx, wz);
        (sprayMat.uniforms.uCam!.value as THREE.Vector3).copy(cam);
      }
      for (const m of dropMats) {
        m.uniforms.uTime!.value = t; m.uniforms.uDay!.value = day; m.uniforms.uDensity!.value = dens;
        (m.uniforms.uWind!.value as THREE.Vector2).set(wx, wz);
      }
      if (rbMat) rbMat.uniforms.uAmt!.value = 0.2 * sm(0.6, 0.9, day) * (1 - sm(0.1, 0.4, rain)) * (0.7 + 0.3 * dens);
    },
    dispose() { for (const o of owned) o.dispose(); group.removeFromParent(); },
  };
}

void FALLS_MOUTH;

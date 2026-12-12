// Surface pictures for the village buildings. The whole island of buildings is ONE vertex-coloured mesh, so there are no UVs:
// instead the standard material is patched (onBeforeCompile) to project one shared 2x2 atlas triplanar from the model-space
// position, choosing the tile by the per-vertex surface kind (Mesher.setMat): 0 weathered timber, 1 plaster / stone,
// 2 thatch, 3 shingle / clay tile. The picture only carries mid-grey detail (grain, knots, cracks, blotches, straw strands,
// shingle outlines) that MODULATES the vertex colour, and its brightness also nudges the roughness (dark = damp / rough).
//
// Painted at run time on a canvas; in Node (tests) there is no `document`, so every function returns null / does nothing and
// the buildings keep their plain vertex colours. The atlas is generated once per size and shared by every island; it lives for
// the page (disposeBuildingAtlas() frees it for tests and hot reloads).
import * as THREE from 'three';
import type { Quality } from '../state/store';

/** Tile edge (px) of the 2x2 atlas per graphics quality (the atlas is 2x that). */
export const ATLAS_TILE: Record<Quality, number> = { low: 128, medium: 256, high: 384 };
/** Surface kinds (Mesher.setMat) and how many metres one picture repeat covers for each. */
export const SURFACE = { timber: 0, plaster: 1, thatch: 2, shingle: 3 } as const;
export const SURFACE_METRES: readonly number[] = [1.6, 1.1, 1.2, 1.0];

function rnd(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

type Ctx = CanvasRenderingContext2D;
const g = (v: number) => `rgb(${v | 0},${v | 0},${v | 0})`;
const ga = (v: number, a: number) => `rgba(${v | 0},${v | 0},${v | 0},${a})`;

/** Run `draw` at the 3x3 tiled offsets of a tile so features that cross an edge wrap around (seamless repeat). */
function wrapped(T: number, x: number, y: number, r: number, draw: (dx: number, dy: number) => void): void {
  for (const ox of [-T, 0, T]) for (const oy of [-T, 0, T]) {
    if (x + ox < -r || x + ox > T + r || y + oy < -r || y + oy > T + r) continue;
    draw(ox, oy);
  }
}

function paintTimber(c: Ctx, T: number, R: () => number): void {
  c.fillStyle = g(128); c.fillRect(0, 0, T, T);
  // Long vertical grain fibres.
  for (let i = 0; i < T * 0.7; i++) {
    const x = R() * T, w = 0.5 + R() * 1.8, y0 = R() * T, len = T * (0.15 + R() * 0.6), dark = R() < 0.62, a = 0.05 + R() * 0.16;
    c.fillStyle = dark ? ga(40, a) : ga(215, a * 0.8);
    for (const ox of [-T, 0, T]) for (const oy of [-T, 0, T]) c.fillRect(x + ox, y0 + oy, w, len);
  }
  // Wavy darker growth rings.
  for (let i = 0; i < 6; i++) {
    const x = R() * T; c.strokeStyle = ga(50, 0.2); c.lineWidth = 1 + R() * 1.5;
    for (const ox of [-T, 0, T]) { c.beginPath(); for (let y = 0; y <= T; y += 8) c.lineTo(x + ox + Math.sin(y * 0.05 + i) * 3, y); c.stroke(); }
  }
  // Knots (a dark core and two rings).
  for (let k = 0; k < Math.max(2, T / 90); k++) {
    const x = R() * T, y = R() * T, r = T * (0.012 + R() * 0.018);
    wrapped(T, x, y, r * 3, (dx, dy) => {
      for (let ring = 3; ring >= 1; ring--) { c.fillStyle = ring === 1 ? g(40) : ring === 2 ? g(80) : g(105); c.beginPath(); c.ellipse(x + dx, y + dy, r * ring * 0.55, r * ring * 1.1, 0, 0, Math.PI * 2); c.fill(); }
    });
  }
  // Cracks / checks along the grain and a few plank-end seams.
  for (let i = 0; i < 7; i++) {
    const x = R() * T; let y = R() * T; c.strokeStyle = ga(15, 0.6); c.lineWidth = 0.7 + R() * 1.1;
    c.beginPath(); c.moveTo(x, y);
    for (let s = 0; s < 4; s++) { y += T * (0.03 + R() * 0.08); c.lineTo(x + (R() - 0.5) * 3, y); }
    c.stroke();
  }
  // Pale salt bloom.
  for (let i = 0; i < 40; i++) { const x = R() * T, y = R() * T; c.fillStyle = ga(230, 0.05 + R() * 0.05); c.fillRect(x, y, 1 + R() * 2, 4 + R() * 12); }
}

function paintPlaster(c: Ctx, T: number, R: () => number): void {
  c.fillStyle = g(132); c.fillRect(0, 0, T, T);
  // Soft mottling (limewash applied in patches), then fine grain.
  for (let i = 0; i < 70; i++) {
    const x = R() * T, y = R() * T, r = T * (0.04 + R() * 0.12), v = R() < 0.5 ? 85 + R() * 30 : 150 + R() * 60;
    wrapped(T, x, y, r, (dx, dy) => {
      const gr = c.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r); gr.addColorStop(0, ga(v, 0.22)); gr.addColorStop(1, ga(v, 0));
      c.fillStyle = gr; c.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
    });
  }
  for (let i = 0; i < T * 6; i++) { const v = R() < 0.5 ? 60 : 210; c.fillStyle = ga(v, 0.06 + R() * 0.08); c.fillRect(R() * T, R() * T, 1 + R(), 1 + R()); }
  // Hairline cracks and a few chipped patches that show the darker layer beneath.
  for (let i = 0; i < 6; i++) {
    let x = R() * T, y = R() * T; c.strokeStyle = ga(40, 0.5); c.lineWidth = 0.7; c.beginPath(); c.moveTo(x, y);
    for (let s = 0; s < 6; s++) { x += (R() - 0.3) * T * 0.07; y += (R() - 0.3) * T * 0.07; c.lineTo(x, y); }
    c.stroke();
  }
  for (let i = 0; i < 4; i++) {
    const x = R() * T, y = R() * T, r = T * (0.02 + R() * 0.04);
    wrapped(T, x, y, r * 2, (dx, dy) => { c.fillStyle = ga(70, 0.35); c.beginPath(); c.moveTo(x + dx, y + dy - r); c.lineTo(x + dx + r, y + dy + r * 0.3); c.lineTo(x + dx - r * 0.2, y + dy + r); c.lineTo(x + dx - r, y + dy - r * 0.2); c.fill(); });
  }
  // Rough ashlar courses faintly pencilled in (read as stone where the geometry is stone).
  const rows = 4, rh = T / rows;
  c.strokeStyle = ga(30, 0.28); c.lineWidth = 1.2;
  for (let r = 0; r < rows; r++) {
    c.beginPath(); c.moveTo(0, r * rh); c.lineTo(T, r * rh); c.stroke();
    const n = 3; for (let k = 0; k < n; k++) { const x = ((k + (r % 2) * 0.5 + (R() - 0.5) * 0.2) / n) * T; c.beginPath(); c.moveTo(x, r * rh); c.lineTo(x, (r + 1) * rh); c.stroke(); }
  }
}

function paintThatch(c: Ctx, T: number, R: () => number): void {
  c.fillStyle = g(125); c.fillRect(0, 0, T, T);
  // Dense straw strands running down the slope (vertical, slightly crooked), light and dark.
  for (let i = 0; i < T * 3.2; i++) {
    const x = R() * T, y = R() * T, len = T * (0.08 + R() * 0.3), v = R() < 0.5 ? 40 + R() * 50 : 170 + R() * 70, a = 0.12 + R() * 0.3, lean = (R() - 0.5) * 0.18;
    c.strokeStyle = ga(v, a); c.lineWidth = 0.6 + R() * 1.0;
    for (const ox of [-T, 0, T]) for (const oy of [-T, 0, T]) { c.beginPath(); c.moveTo(x + ox, y + oy); c.lineTo(x + ox + len * lean, y + oy + len); c.stroke(); }
  }
  // Horizontal binding bands where one bundle overlaps the next.
  const bands = 4;
  for (let b = 0; b < bands; b++) {
    const y = ((b + 0.9) / bands) * T;
    const gr = c.createLinearGradient(0, y - T * 0.05, 0, y + 2); gr.addColorStop(0, ga(30, 0)); gr.addColorStop(1, ga(30, 0.5));
    c.fillStyle = gr; c.fillRect(0, y - T * 0.05, T, T * 0.05 + 2);
    c.fillStyle = ga(220, 0.1); c.fillRect(0, y + 2, T, 2);
  }
}

function paintShingle(c: Ctx, T: number, R: () => number): void {
  c.fillStyle = g(40); c.fillRect(0, 0, T, T);
  // Staggered rows of rounded-bottom shingles / tiles with dark gaps, per-piece brightness and wood grain.
  const rows = 6, cols = 4, rh = T / rows, cw = T / cols;
  for (let r = 0; r < rows; r++) {
    for (let k = -1; k <= cols; k++) {
      const x = (k + (r % 2) * 0.5) * cw + (R() - 0.5) * 2, y = r * rh, v = 118 + (R() - 0.5) * 60;
      c.fillStyle = g(v);
      c.beginPath(); c.moveTo(x + 1.5, y - rh * 0.3); c.lineTo(x + cw - 1.5, y - rh * 0.3); c.lineTo(x + cw - 1.5, y + rh * 0.78);
      c.quadraticCurveTo(x + cw / 2, y + rh * 1.08, x + 1.5, y + rh * 0.78); c.closePath();
      c.fill();
      // Grain lines inside the piece, and a dark shadow line under its lower edge.
      for (let s = 0; s < 3; s++) { c.strokeStyle = ga(30, 0.2); c.lineWidth = 0.7; const gx = x + cw * (0.2 + 0.3 * s + R() * 0.1); c.beginPath(); c.moveTo(gx, y); c.lineTo(gx + (R() - 0.5) * 2, y + rh * 0.75); c.stroke(); }
      c.strokeStyle = ga(10, 0.55); c.lineWidth = 1.6; c.beginPath(); c.moveTo(x + 1.5, y + rh * 0.78); c.quadraticCurveTo(x + cw / 2, y + rh * 1.08, x + cw - 1.5, y + rh * 0.78); c.stroke();
    }
  }
}

let atlas: { tile: number; tex: THREE.CanvasTexture } | null = null;

/** The shared detail atlas for a tile size (canvas; null in Node). Generated once and reused by every island. */
export function buildingAtlas(tile: number): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  if (atlas && atlas.tile === tile) return atlas.tex;
  const cv = document.createElement('canvas'); cv.width = cv.height = tile * 2;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;
  const paints = [paintTimber, paintPlaster, paintThatch, paintShingle];
  paints.forEach((paint, i) => {
    const t = document.createElement('canvas'); t.width = t.height = tile;
    const tc = t.getContext('2d');
    if (!tc) return;
    paint(tc, tile, rnd(9001 + i * 131));
    ctx.drawImage(t, (i % 2) * tile, Math.floor(i / 2) * tile);
  });
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.anisotropy = 4; tex.colorSpace = THREE.NoColorSpace; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter;
  if (atlas) atlas.tex.dispose();
  atlas = { tile, tex };
  return tex;
}

/** Free the shared atlas (tests, hot reload). The next material to ask paints a fresh one. */
export function disposeBuildingAtlas(): void { atlas?.tex.dispose(); atlas = null; }

/** Whether the shared atlas currently exists. */
export const hasBuildingAtlas = (): boolean => atlas !== null;

const VERT_DECL = 'attribute float aMat;\nvarying float vBdMat;\nvarying vec3 vBdPos;\nvarying vec3 vBdNrm;\n';
const FRAG_DECL = `uniform sampler2D uBdTex;
uniform vec4 uBdScale;
varying float vBdMat;
varying vec3 vBdPos;
varying vec3 vBdNrm;
vec3 bdTile(vec2 uv, vec2 o) {
  vec2 f = fract(uv) * 0.47 + 0.015 + o;
  return textureGrad(uBdTex, f, dFdx(uv) * 0.47, dFdy(uv) * 0.47).rgb;
}
vec3 bdSample(vec3 p, vec3 n, float m) {
  float k = floor(m + 0.5);
  vec2 o = vec2(mod(k, 2.0), floor(k / 2.0)) * 0.5;
  float s = k < 0.5 ? uBdScale.x : (k < 1.5 ? uBdScale.y : (k < 2.5 ? uBdScale.z : uBdScale.w));
  vec3 w = pow(abs(n), vec3(4.0)); w /= (w.x + w.y + w.z + 1e-4);
  vec3 q = p * s;
  return bdTile(q.zy, o) * w.x + bdTile(q.xz, o) * w.y + bdTile(q.xy, o) * w.z;
}
`;

/**
 * Patch a vertex-coloured MeshStandardMaterial so the shared atlas modulates its colour and roughness. Does nothing in Node (no
 * canvas). `uniforms` of the patched program are shared with the material so the texture can be swapped on a quality change.
 */
export function applyBuildingDetail(mat: THREE.MeshStandardMaterial, quality: Quality): boolean {
  const tex = buildingAtlas(ATLAS_TILE[quality]);
  if (!tex) return false;
  const scale = new THREE.Vector4(...SURFACE_METRES.map(m => 1 / m) as [number, number, number, number]);
  mat.customProgramCacheKey = () => 'ahoy-building-detail-1';
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uBdTex = { value: tex };
    sh.uniforms.uBdScale = { value: scale };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_DECL}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vBdMat = aMat; vBdPos = position; vBdNrm = normal;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_DECL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
  vec3 bdT = bdSample(vBdPos, normalize(vBdNrm), vBdMat);
  diffuseColor.rgb *= mix(vec3(1.0), bdT * 2.0, 0.9);
  float bdLum = dot(bdT, vec3(0.333));`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = clamp(roughnessFactor * (1.12 - 0.5 * bdLum), 0.35, 1.0);');
  };
  mat.needsUpdate = true;
  return true;
}

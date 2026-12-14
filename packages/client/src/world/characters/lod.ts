// Distance LOD for reference-cast figures. Beyond ~40 m a figure swaps its full body for a cheap far body
// (300–700 triangles): a coherent silhouette in the sheet's colour blocks (skin, hair, coat, accent, pants, headwear,
// coat skirts on B.skL/B.skR), built with the same Sculpt kit and the same 19-bone rigid weights, so every pose and
// clip keeps working. Independent of the region modules (reference-body/-head/-hands/-hair).
//
// Far bodies are cached per reference id, built lazily and never disposed (11 ids × ~0.1 MB). The near body stays
// acquired from body.ts for the whole life of the figure, so a swap is a plain `mesh.geometry` assignment and the
// body cache's ref-counting is untouched.
//
// DEBUG ONLY: `ahoy-debug-characters` = on | near | far | off (URL query parameter or localStorage, read once at the
// first figure). near = LOD disabled, far = far body forced everywhere, off = figures hidden and not animated. Any
// explicit value also exposes the renderer as `window.__ahoyRenderer` (draw calls / triangles for scripts/gfx-bench.ts).
import * as T from 'three';
import { B, Y, LEN } from './rig';
import { makeRefCtx, gold, leather, boot, linen } from './sculpt';
import { REFERENCE_IDS, type ReferenceId } from './reference-cast';

/** Swap to the far body beyond this camera distance (m)… */
export const LOD_FAR_OUT = 44;
/** …and back to the full body inside this one (hysteresis). */
export const LOD_NEAR_IN = 36;
/** Animation re-solve interval for far figures (s). */
export const FAR_TICK = 1 / 10;

export type DebugCharacters = 'on' | 'near' | 'far' | 'off';
const DEBUG_KEY = 'ahoy-debug-characters';
let debugMode: DebugCharacters | undefined;
let debugExplicit = false;

/** Debug toggle (read once, then cached). Safe in node (no location / localStorage). */
export function debugCharacters(): DebugCharacters {
  if (debugMode) return debugMode;
  let v: string | null = null;
  try { if (typeof location !== 'undefined') v = new URLSearchParams(location.search).get(DEBUG_KEY); } catch { /* no URL */ }
  try { if (!v && typeof localStorage !== 'undefined') v = localStorage.getItem(DEBUG_KEY); } catch { /* storage blocked */ }
  debugExplicit = !!v;
  debugMode = v === 'near' || v === 'far' || v === 'off' ? v : 'on';
  return debugMode;
}

// ───────── Far bodies ─────────

/** Open/closed n-gon prism (CylinderGeometry): 2n triangles open, 4n closed. */
const prism = (rTop: number, rBot: number, h: number, n: number, open = true) => new T.CylinderGeometry(rTop, rBot, h, n, 1, open);
/** Low sphere: w*(2h-2) triangles. */
const blob = (w = 6, h = 4) => new T.SphereGeometry(1, w, h);

/** Cheap far body for one reference id (deterministic; rigid 19-bone weights via Sculpt.paint). */
export function buildFarBody(id: ReferenceId): T.BufferGeometry {
  const r = makeRefCtx(id, 'low');
  const { s, c, d, is, long, ragged, sleeveless, rolled, F } = r;
  const o = c.outfit;
  /** Main garment colour: the outfit's coat layer or top (wardrobe NPCs), else the model's coat colour. */
  const top = o ? (o.coat !== 'none' ? o.coatColour : o.topColour) : c.coat;
  const pants0 = is('survivor') ? '#48463d' : is('merchant') ? '#4c3627' : is('saboteur') ? '#2c2b2e' : is('guide') ? '#30323d' : is('fisher') ? '#5a4636' : is('raider') ? '#4a4847' : '#393536';
  const pants = o ? (o.legs === 'skirt' || o.legs === 'robe' ? o.topColour : o.legColour) : pants0;
  const shoe = o ? (o.feet === 'bare' || o.feet === 'sandals' ? c.skin : o.footColour) : is('survivor') ? c.skin : is('fisher') ? '#5b3d2a' : boot;
  const dark = (hex: string, k: number) => new T.Color(hex).multiplyScalar(k).getStyle();
  const elbow = Y.shoulder - LEN.upperArm, wrist = elbow - LEN.foreArm;

  // Legs: thigh and shin prisms, shoe block.
  for (const side of [-1, 1]) {
    const x = side * d.hw, th = side > 0 ? B.thL : B.thR, sh = side > 0 ? B.shL : B.shR, ft = side > 0 ? B.ftL : B.ftR;
    s.paint(pants, th).add(prism(d.leg * 1.3, d.leg * 1.1, Y.hipJoint + 0.06 - (Y.knee - 0.04), 6), x, (Y.hipJoint + 0.06 + Y.knee - 0.04) / 2, 0);
    const bare = is('survivor') || (!!o && (o.feet === 'bare' || o.feet === 'sandals' || o.legs === 'shorts' || o.legs === 'rolled'));
    s.paint(bare ? c.skin : is('fisher') ? '#5b3d2a' : boot, sh, bare ? 'skin' : 'leather').add(prism(d.leg * (bare ? 0.75 : 1.12), d.leg * (bare ? 0.6 : 0.9), Y.knee - Y.ankle + 0.03, 6), x, (Y.knee + Y.ankle) / 2, 0);
    s.paint(shoe, ft, bare ? 'skin' : 'leather').add(new T.BoxGeometry(d.leg * 2.1, 0.11, 0.3), x, 0.055, 0.055);
  }
  // Pelvis, belt/sash.
  s.paint(pants, B.hips).add(prism(d.ww * 1.02, d.ww * 1.05, 0.2, 6, false), 0, 0.92, 0, 1, 1, d.wd / d.ww);
  s.paint(c.accent, B.hips).add(prism(d.ww + 0.03, d.ww + 0.035, 0.12, 6), 0, 1.0, 0, 1, 1, (d.wd + 0.03) / (d.ww + 0.03));
  // Torso: waist → chest (coat colour), shirt front.
  s.paint(top, B.spine).add(prism(d.tw * 0.95, d.ww, 0.3, 6), 0, 1.16, 0, 1, 1, d.td / d.tw);
  s.paint(top, B.chest).add(prism(d.tw * 0.7, d.tw, 0.3, 6, false), 0, 1.45, 0, 1, 1, d.td / d.tw);
  if (is('raider')) s.paint(c.skin, B.chest, 'skin').add(new T.PlaneGeometry(d.tw * 0.8, 0.3), 0, 1.42, d.td * 0.88 + 0.012, 1, 1, 1, -0.13);
  else if (is('merchant')) s.paint('#c69a3e', B.chest).add(new T.PlaneGeometry(0.22, 0.5), 0, 1.3, d.td + 0.015);
  else s.paint(is('saboteur') ? '#2c2b2e' : linen, B.chest).add(new T.PlaneGeometry(0.13, 0.28), 0, 1.45, d.td * 0.85 + 0.01, 1, 1, 1, -0.13);
  if (is('shipwright')) s.paint('#69492f', B.hips).add(new T.PlaneGeometry(d.ww * 1.9, 0.52), 0, 0.78, d.wd + 0.08);
  if (is('gunner', 'merchant')) for (const side of [-1, 1]) s.paint(is('gunner') ? '#9b7638' : gold, B.chest, 'metal').add(blob(5, 3), side * d.sh, 1.54, 0, 0.14, 0.07, 0.14);
  if (is('gunner', 'shipwright', 'guide')) s.paint(is('guide') ? '#d6a83c' : '#a3302c', B.chest).add(prism(0.095, 0.1, 0.06, 6), 0, 1.585, 0);
  // Arms: sleeve/skin prisms, cuffs, hands.
  for (const side of [-1, 1]) {
    const x = side * d.sh, ua = side > 0 ? B.uaL : B.uaR, fa = side > 0 ? B.faL : B.faR, hd = side > 0 ? B.hdL : B.hdR;
    const bareArm = !!o && o.sleeves === 'none', upper = bareArm || sleeveless ? c.skin : o ? o.topColour : rolled ? linen : top, fore = bareArm || (o ? o.sleeves === 'rolled' : rolled) || sleeveless ? c.skin : o ? (o.coat === 'jacket' || o.coat === 'justaucorps' ? o.coatColour : o.topColour) : top;
    s.paint(upper, ua, upper === c.skin ? 'skin' : undefined).add(prism(d.arm * 1.3, d.arm * 1.15, Y.shoulder + 0.05 - elbow, 5, false), x, (Y.shoulder + 0.05 + elbow) / 2, 0);
    s.paint(fore, fa, fore === c.skin ? 'skin' : undefined).add(prism(d.arm * 1.08, d.arm * 0.92, elbow - wrist + 0.02, 5), x, (elbow + wrist) / 2, 0);
    const cuff = is('captain') ? linen : is('merchant') ? gold : is('gunner') ? '#a37c3c' : is('quartermaster') ? c.coat : is('saboteur') ? '#8b8574' : leather;
    s.paint(cuff, fa, cuff === gold || cuff === '#a37c3c' ? 'metal' : undefined).add(prism(d.arm * 1.35, d.arm * 1.2, 0.1, 5), x, wrist + 0.07, 0);
    s.paint(c.skin, hd, 'skin').add(new T.BoxGeometry(0.075, 0.15, 0.1), x, wrist - 0.07, 0.005);
  }
  // Neck and head (kept bold: the head is what reads at distance).
  s.paint(c.skin, B.chest, 'skin').add(prism(0.07, 0.08, 0.14, 5), 0, 1.63, 0);
  const hx = F ? 0.135 : 0.145, hy = 0.205, hz = F ? 0.125 : 0.13;
  s.paint(c.skin, B.head, 'skin').add(blob(7, 5), 0, 1.83, 0.005, hx, hy, hz);
  // Hair: scalp cap for everyone but the bald gunner, plus per-sheet masses.
  const hair = (geo: T.BufferGeometry, x: number, y: number, z: number, sx: number, sy: number, sz: number, rx = 0) => s.paint(c.hair, B.head, 'hair').add(geo, x, y, z, sx, sy, sz, rx);
  if (!is('gunner') && !(o && (o.hair === 'bald' || o.hair === 'shaved'))) {
    // Scalp cap down to the brow line all round, plus a back mass so the nape reads as hair from behind.
    hair(new T.SphereGeometry(1, 7, 3, 0, Math.PI * 2, 0, Math.PI * 0.42), 0, 1.83, -0.006, hx + 0.014, hy + 0.014, hz + 0.016);
    hair(blob(5, 3), 0, 1.83, -0.055, hx + 0.008, 0.16, hz * 0.85);
  }
  if (is('captain')) hair(blob(6, 3), 0, 1.68, -0.11, 0.17, 0.25, 0.09);
  else if (is('fisher')) hair(blob(4, 3), 0, 1.68, -0.17, 0.05, 0.17, 0.05, 0.25);
  else if (is('quartermaster')) hair(blob(5, 3), 0, 1.99, -0.09, 0.16, 0.09, 0.12);
  else if (is('survivor', 'raider', 'saboteur')) hair(blob(5, 3), 0, 1.72, -0.09, 0.15, 0.17, 0.07);
  if (is('gunner', 'survivor', 'merchant', 'shipwright')) hair(blob(5, 3), 0, is('gunner') ? 1.7 : 1.69, 0.075, 0.11, 0.12, 0.075);
  // Headwear silhouettes.
  if (is('raider')) {
    s.paint(c.accent, B.head).add(prism(0.152, 0.152, 0.06, 7), 0, 1.953, 0, 1, 1, 0.9);
    s.paint(c.accent, B.head).add(new T.PlaneGeometry(0.06, 0.26), 0.2, 1.86, -0.2, 1, 1, 1, 0, -0.9, -0.6);
  }
  if (is('fisher', 'survivor')) {
    const straw = is('fisher') ? '#b49456' : '#5a5040';
    s.paint(straw, B.head).add(new T.CircleGeometry(0.31, 8), 0, 2.012, -0.01, 1, 0.87, 1, -Math.PI / 2);
    s.paint(straw, B.head).add(prism(0.125, 0.17, 0.13, 6, false), 0, 2.07, -0.01, 1, 1, 0.9);
    s.paint(c.accent, B.head).add(prism(0.172, 0.172, 0.035, 6), 0, 2.035, -0.01, 1, 1, 0.9);
  }
  if (is('saboteur')) {
    s.paint(top, B.head).add(new T.SphereGeometry(1, 7, 4, Math.PI / 2 + 0.78, Math.PI * 2 - 1.56, 0, Math.PI * 0.72), 0, 1.875, -0.02, 0.185, 0.24, 0.175);
    s.paint(top, B.head).add(new T.PlaneGeometry(0.12, 0.12), 0, 2.03, -0.19, 1, 1, 1, -0.7);
  }
  if (is('quartermaster')) s.paint(gold, B.head, 'metal').add(prism(0.15, 0.15, 0.03, 7), 0, 1.97, 0.0, 1, 1, 0.9, -0.3);
  if (is('shipwright')) s.paint(leather, B.head, 'leather').add(new T.BoxGeometry(0.22, 0.06, 0.05), 0, 1.98, 0.11);
  // Coat skirts / ragged tunics on the skirt bones (hem and flare as reference-body.ts, coarsened to 3 panels a side).
  const skirts = (bottom: number, top: number, flare: number, open: number, n: number, col: string, tatter = 0) => {
    for (const side of [-1, 1]) {
      s.bone = side > 0 ? B.skL : B.skR;
      for (let j = 0; j < n; j++) {
        const a0 = side * (open + j * (Math.PI - open) / n), a1 = side * (open + (j + 1) * (Math.PI - open) / n);
        const rt = d.ww + 0.03, rb = d.ww + flare, y0 = bottom + (j % 2) * tatter, y1 = bottom + ((j + 1) % 2) * tatter;
        const pts = [
          [Math.sin(a0) * rt, top, Math.cos(a0) * (d.wd + 0.03)], [Math.sin(a1) * rt, top, Math.cos(a1) * (d.wd + 0.03)],
          [Math.sin(a1) * rb, y1, Math.cos(a1) * (d.wd + flare * 0.8)], [Math.sin(a0) * rb, y0, Math.cos(a0) * (d.wd + flare * 0.8)],
        ];
        const g = new T.BufferGeometry();
        g.setAttribute('position', new T.Float32BufferAttribute(pts.flat(), 3));
        g.setIndex([0, 1, 2, 0, 2, 3]);
        g.computeVertexNormals();
        s.paint(j % 2 ? dark(col, 0.88) : col).add(g, 0, 0, 0);
      }
    }
  };
  if (long || ragged) {
    const bottom = is('quartermaster') ? 0.33 : is('survivor') ? 0.4 : is('raider') ? 0.65 : 0.3;
    const flare = is('captain') ? 0.21 : is('gunner') ? 0.17 : long ? 0.15 : is('saboteur') ? 0.14 : 0.13;
    const open = is('captain', 'merchant') ? 0.36 : is('saboteur') ? 0.5 : 0.26;
    skirts(bottom, 1.02, flare, open, 3, top, ragged ? 0.1 : 0);
  }
  if (is('survivor')) {
    skirts(0.64, 1.06, 0.12, 0.1, 3, '#5a5a41', 0.07);
    s.paint('#6b5a40', B.chest).add(prism(0.1, d.sh + 0.07, 0.42, 7), 0, 1.45, 0, 1, 1, (d.td + 0.1) / (d.sh + 0.07));
  }
  if (is('saboteur')) {
    s.paint(top, B.chest).add(prism(0.1, d.sh + 0.035, 0.2, 7), 0, 1.56, 0, 1, 1, (d.td + 0.07) / (d.sh + 0.035));
    s.paint(top, B.chest).add(new T.PlaneGeometry(d.sh * 2, 0.5), 0, 1.27, -d.td - 0.05, 1, 1, 1, 0.08);
  }
  // Hanging sash end (accent) on the right skirt bone, and the raider's rag strips.
  if (!is('merchant', 'quartermaster', 'saboteur')) s.paint(c.accent, B.skR).add(new T.PlaneGeometry(0.11, 0.5), -0.16, 0.76, d.wd + 0.1, 1, 1, 1, -0.12, 0, -0.2);
  if (is('raider')) s.paint(dark(c.accent, 0.8), B.skL).add(new T.PlaneGeometry(0.07, 0.3), 0.14, 0.85, d.wd + 0.06, 1, 1, 1, -0.1, 0, 0.15);
  if (id === 'player-captain') {
    // The video captain at distance: three-cornered black hat (triangular brim + crown), grey goatee, baldric across the chest.
    s.paint('#2a2523', B.head).add(prism(0.25, 0.25, 0.014, 3, false), 0, 1.965, 0.0, 1, 1, 1, 0, Math.PI);
    s.paint('#2a2523', B.head).add(prism(0.112, 0.12, 0.11, 6, false), 0, 2.02, 0, 1, 1, 0.92);
    s.paint('#6a655f', B.head, 'hair').add(blob(5, 3), 0, 1.69, 0.095, 0.045, 0.07, 0.04);
    s.paint('#2d231f', B.chest, 'leather').add(new T.PlaneGeometry(0.06, 0.78), 0.02, 1.27, d.td + 0.045, 1, 1, 1, -0.02, 0, 0.5);
  }
  // Fisher's net bag at the hip.
  if (is('fisher')) s.paint('#aa8654', B.hips).add(blob(5, 3), -d.ww - 0.09, 0.8, 0.1, 0.11, 0.13, 0.07);
  if (o) {
    // Wardrobe NPC: skirt / robe, apron and headwear silhouettes from the outfit.
    if (o.top === 'smock' || o.top === 'tunic' || o.top === 'dress' || o.top === 'robe') skirts(Math.max(.15, o.hem), 1.02, o.flare + .05, .12, 3, o.topColour, o.ragged ? .08 : 0);
    else if (o.cloak !== 'none') skirts(o.cloak === 'shawl' ? 0.85 : 0.6, 1.1, .12, .5, 3, o.cloakColour, o.ragged ? .07 : 0);
    if (o.apron === 'cook' || o.apron === 'leather' || o.apron === 'work') s.paint(o.apronColour, B.hips).add(new T.PlaneGeometry(d.ww * 1.9, o.apron === 'work' ? .45 : .8), 0, o.apron === 'work' ? .78 : .7, d.wd + .06);
    const hc = o.hatColour;
    if (o.hat === 'straw' || o.hat === 'sou-wester' || o.hat === 'felt' || o.hat === 'flat-hat' || o.hat === 'kettle') {
      s.paint(hc, B.head).add(new T.CircleGeometry(o.hat === 'kettle' ? .26 : .3, 8), 0, 2.0, -0.01, 1, 0.87, 1, -Math.PI / 2);
      s.paint(hc, B.head).add(prism(0.125, 0.17, 0.12, 6, false), 0, 2.06, -0.01, 1, 1, 0.9);
    } else if (o.hat === 'tall-hat') s.paint(hc, B.head).add(prism(0.15, 0.17, 0.2, 6, false), 0, 2.07, 0, 1, 1, 0.9);
    else if (o.hat === 'hood') s.paint(hc, B.head).add(new T.SphereGeometry(1, 7, 4, Math.PI / 2 + 0.78, Math.PI * 2 - 1.56, 0, Math.PI * 0.72), 0, 1.875, -0.02, 0.185, 0.24, 0.175);
    else if (o.hat !== 'none') s.paint(hc, B.head).add(new T.SphereGeometry(1, 7, 3, 0, Math.PI * 2, 0, Math.PI * 0.42), 0, 1.84, -0.006, hx + 0.024, hy + 0.024, hz + 0.026);
  }
  const geo = s.finish();
  geo.name = `${id}:far`;
  return geo;
}

interface FarEntry { geo: T.BufferGeometry; refs: number }
const farCache = new Map<ReferenceId, FarEntry>();

/** Shared far body for `id` (built on first use, ref-counted, never disposed: it is tiny and rebuilt figures reuse it). */
export function acquireFarBody(id: ReferenceId): T.BufferGeometry {
  let e = farCache.get(id);
  if (!e) { e = { geo: buildFarBody(id), refs: 0 }; farCache.set(id, e); }
  e.refs++;
  return e.geo;
}
export function releaseFarBody(id: ReferenceId): void {
  const e = farCache.get(id);
  if (e) e.refs = Math.max(0, e.refs - 1);
}
let warmStarted = false;
/** Build every far body in idle time (one per idle callback), so the first swap of each model doesn't hitch. */
function warmFarBodies(): void {
  const ric = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  if (warmStarted || typeof ric !== 'function') return;
  warmStarted = true;
  const queue = [...REFERENCE_IDS];
  const next = () => {
    const id = queue.shift();
    if (!id) return;
    if (!farCache.has(id)) farCache.set(id, { geo: buildFarBody(id), refs: 0 });
    ric(next, { timeout: 3000 });
  };
  ric(next, { timeout: 3000 });
}

/** Debug/tests: live references to each far body. */
export function farBodyRefs(id: ReferenceId): number { return farCache.get(id)?.refs ?? 0; }

// ───────── Per-figure switch ─────────

const _cam = new T.Vector3();
const _obj = new T.Vector3();
const FAR2 = LOD_FAR_OUT * LOD_FAR_OUT, NEAR2 = LOD_NEAR_IN * LOD_NEAR_IN;

/**
 * Distance LOD state of one figure. The camera distance is sampled in the mesh's onBeforeRender (main pass only;
 * shadows use onBeforeShadow), and the swap happens on the figure's next update(). No per-frame allocation.
 */
export class FigureLod {
  /** Debug 'off': hide the figure and skip its animation. */
  readonly hidden: boolean;
  far = false;
  private readonly mode: DebugCharacters;
  private dist2 = 0;
  /** Created as an own/showcase figure (CharacterOptions.own): full body for life. */
  private readonly pinned: boolean;
  private own: boolean;
  private farGeo: T.BufferGeometry | null = null;
  /** The mesh cast shadows before it went far (restored when it comes back near). */
  private shadow = false;

  constructor(private readonly mesh: T.SkinnedMesh, private readonly near: T.BufferGeometry, private readonly id: ReferenceId | undefined, own: boolean) {
    this.mode = debugCharacters();
    this.own = this.pinned = own;
    this.hidden = this.mode === 'off';
    if (this.hidden) mesh.visible = false;
    if (this.id && !this.hidden) { mesh.onBeforeRender = this.onRender; warmFarBodies(); }
  }

  private readonly onRender = (renderer: T.WebGLRenderer, _scene: T.Scene, camera: T.Camera): void => {
    if (debugExplicit) (globalThis as { __ahoyRenderer?: T.WebGLRenderer }).__ahoyRenderer ??= renderer;
    _cam.setFromMatrixPosition(camera.matrixWorld);
    _obj.setFromMatrixPosition(this.mesh.matrixWorld);
    this.dist2 = _cam.distanceToSquared(_obj);
  };

  /** The local player's own figure always keeps its full body. */
  setOwn(own: boolean): void { this.own = own || this.pinned; }

  /** Apply a pending swap (call once per figure update). Returns true while the far body is shown. */
  step(): boolean {
    if (!this.id) return false;
    const want = this.mode === 'far' ? true : this.mode === 'near' || this.own ? false : this.dist2 > (this.far ? NEAR2 : FAR2);
    if (want !== this.far) {
      this.far = want;
      if (want) this.mesh.geometry = this.farGeo ??= acquireFarBody(this.id);
      else {
        this.mesh.geometry = this.near;
        if (this.shadow) { this.mesh.castShadow = true; this.shadow = false; }
      }
    }
    // The world's shadow scan may flag the mesh after it went far: keep far figures out of the shadow pass.
    if (this.far && this.mesh.castShadow) { this.mesh.castShadow = false; this.shadow = true; }
    return this.far;
  }

  dispose(): void {
    if (this.farGeo && this.id) releaseFarBody(this.id);
    this.farGeo = null;
  }
}

// Reusable, parametrised garment builders for the reference-cast bodies (used by captain-body.ts; written so other NPC
// outfits can be dressed by calling the same functions with other parameters).
//
// ── API (everything works on a `Sculpt` from sculpt.ts: parts are painted with a colour, bone and surface class) ──
//   Pure helpers (no three.js state, deterministic, unit-tested in garments.test.ts):
//     torsoProfile(d, y)                   half widths {rx, rz} of the body trunk at height y (shirt / coat / necklaces hang on it)
//     coatShape(d, st, y)                  {rx, rz, open} of the coat at y: open = half angle of the front opening (rad)
//     coatFold(st, a, y)                   radial fold displacement (m) of the coat at azimuth a (0 = front) and height y
//     coatButtonSpots(d, st, side, n?)     n round-button centres + outward normals on a front edge (side +1 = wearer's left)
//     tricornBrim(az, o)                   {radius, lift} of a three-cornered brim at azimuth az (corners at 0 and ±120 deg)
//     necklaceCurve(d, spec, n)            n points of a drooping necklace in front of the chest (spec: length, width, offset)
//   Builders (each takes the Sculpt, the build dims and a style object; bones are the rig's B.* indices):
//     coat(s, d, st)        long wool coat: open-front shell with thickness, stand/turned collar, lapels, stitched edges, button
//                           columns, pocket flaps, separate left/right skirt flaps on B.skL / B.skR with a back vent.
//                           CoatStyle: { colour, light, dark, length (hem y), flare, buttons, collar: 'stand'|'turned'|'none',
//                           lapel, vent, pockets, button colour }.  length ~ .5 knee coat, .75 jacket; buttons 0 = none.
//     sleeves(s, d, st)     coat sleeves down to the cuff. st.cuff: 'turned' (wide turned-back, buttoned) | 'plain' | 'none';
//                           st.rolled pushes the sleeve up the forearm (forearms bare), otherwise the sleeve runs to the wrist.
//     shirt(s, d, o)        open-collar linen shirt (V neck, shows through the coat opening): {colour, skin, open}.
//     breeches(s, d, o)     baggy breeches gathered by a knee band: {colour, band, baggy}.
//     boots(s, d, o)        knee boots with a turned cuff, straps + buckles and a heeled sole: {leather, cuff, strap, buckle, tall}.
//     belt(s, d, o)         waist belt with buckle and left / right frogs for a sword and pistol.
//     baldric(s, d, o)      diagonal shoulder strap (front and back runs) with a square iron buckle and a pouch on B.pouch.
//     necklaces(s, d, list) layered bead necklaces / pendants on B.beads: [{kind:'beads'|'cross'|'charm', ...}]
//     bracers(s, d, o)      leather wrist bracers with lacing and bracelets.
//     hat(s, e, o)          headwear: o.style 'tricorn' | 'bicorne' | 'flat-cap' | 'wide-straw' | 'kerchief' | 'none'.
//   Colours are vertex colours; the surface class decides the shader detail: wool / linen -> 'cloth', straps / boots -> 'leather',
//   buckles / buttons / pins -> 'metal', skin -> 'skin', hair -> 'hair'.
import * as T from 'three';
import { B, LEN, Y, type BuildDims } from './rig';
import type { Sculpt } from './sculpt';
import { clothSheet, ellRings, foldLathe, hash, smooth, zoneYs, type Fold, type V3 } from './cloth-geo';
import { add3, bandGeo, faceR, gridGeo, latheGeo, lockGeo, lerp, norm3, ss, skullAtY, skullN, type Env } from './hair-geo';

const TAU = Math.PI * 2, PI = Math.PI;

/** Palette sampled from the captain video (sRGB). */
export const PAL = {
  coat: '#454240', coatLight: '#524f4b', coatDark: '#383634', lining: '#252322',
  shirt: '#8b8a8a', breeches: '#1d1f1b', leather: '#2a2220', leatherWorn: '#3d322b', leatherLight: '#52423a', hat: '#2a2523',
  brass: '#a9863c', iron: '#4a4b4d', turquoise: '#2f8f86', coral: '#c4523a', bone: '#d9d0b9', skin: '#b58a68', stitch: '#6a655e',
} as const;

/** n samples t = 0..1 mapped through f. */
export const span = <X>(n: number, f: (t: number) => X): X[] => Array.from({ length: n }, (_, i) => f(n === 1 ? 0 : i / (n - 1)));
/** Cheaper ellipsoid than Sculpt.ell (which spends 256 triangles at high). */
export const blob = (s: Sculpt, x: number, y: number, z: number, rx: number, ry: number, rz: number) =>
  s.add(new T.SphereGeometry(1, pick(s, 6, 8, 12), pick(s, 4, 5, 7)), x, y, z, rx, ry, rz);
export const lod = (s: Sculpt) => ({ hi: s.seg >= 16, med: s.seg > 8 && s.seg < 16, low: s.seg <= 8, detail: s.seg > 8 });
export const pick = <X>(s: Sculpt, lo: X, me: X, hi: X): X => (s.seg <= 8 ? lo : s.seg < 16 ? me : hi);
export const shade = (c: string, k: number) => new T.Color(c).multiplyScalar(k).getStyle();
export const ELBOW = Y.shoulder - LEN.upperArm, WRIST = ELBOW - LEN.foreArm;

// ───────── pure helpers ─────────

/** Piecewise-smooth lookup over (y, value) rows sorted by descending y. */
function table(y: number, rows: readonly (readonly [number, number])[]): number {
  if (y >= rows[0][0]) return rows[0][1];
  for (let i = 1; i < rows.length; i++) if (y >= rows[i][0]) { const t = (y - rows[i][0]) / (rows[i - 1][0] - rows[i][0]); const k = t * t * (3 - 2 * t); return rows[i][1] + (rows[i - 1][1] - rows[i][1]) * k; }
  return rows[rows.length - 1][1];
}
const RX: readonly (readonly [number, number])[] = [[1.62, .36], [1.57, .6], [1.52, .86], [1.46, 1], [1.36, 1], [1.25, .93], [1.12, .84], [1.0, 0]];
const RZ: readonly (readonly [number, number])[] = [[1.62, .55], [1.57, .7], [1.52, .9], [1.46, 1], [1.36, 1], [1.25, .95], [1.12, .9], [1.0, 0]];

/** Half widths (x, z) of the trunk at height y: chest at tw / td, tapering to the waist (ww / wd) and to the neck base. */
export function torsoProfile(d: BuildDims, y: number): { rx: number; rz: number } {
  const w = ss(1.14, 0.98, y);                              // below the waist the pelvis takes over
  const fx = table(y, RX.slice(0, 7)), fz = table(y, RZ.slice(0, 7));
  const wx = d.ww / d.tw, wz = d.wd / d.td;
  const kx = y >= 1.12 ? fx : lerp(fx, wx, ss(1.12, 1.0, y)), kz = y >= 1.12 ? fz : lerp(fz, wz, ss(1.12, 1.0, y));
  void w;
  return { rx: d.tw * kx, rz: d.td * kz };
}

export interface CoatStyle {
  colour: string; light: string; dark: string;
  /** Hem height (m above the floor). */
  length: number;
  /** Extra skirt radius at the hem (m). */
  flare: number;
  /** Buttons per front edge (0 = none). */
  buttons: number;
  collar: 'stand' | 'turned' | 'none';
  lapel: boolean; vent: boolean; pockets: boolean;
  /** Button colour / surface. */
  button: string;
  /** Sleeve cuff and rolled-up sleeve. */
  cuff: 'turned' | 'plain' | 'none'; rolled: boolean;
  /** How the coat's own cloth shades: wool by default, 'leather' for a leather coat. */
  surface?: 'cloth' | 'leather';
}
export const COAT_FROCK: CoatStyle = {
  colour: PAL.coat, light: PAL.coatLight, dark: PAL.coatDark, length: .52, flare: .15, buttons: 9, collar: 'turned', lapel: true, vent: true, pockets: true,
  button: '#3a3836', cuff: 'turned', rolled: true,
};

const WAIST = 1.0, COAT_TOP = 1.575;
/** Coat surface radii (m) and front-opening half angle (rad) at height y. */
export function coatShape(d: BuildDims, st: Pick<CoatStyle, 'length' | 'flare'>, y: number): { rx: number; rz: number; open: number } {
  if (y >= WAIST) {
    const t = torsoProfile(d, Math.max(y, WAIST + 1e-4));
    const wst = torsoProfile(d, WAIST + .02);
    void wst;
    const rx = Math.max(t.rx, d.ww) * 1.07 + .012, rz = Math.max(t.rz, d.wd) * 1.1 + .012;
    return { rx, rz, open: .30 + .30 * smooth(WAIST, 1.5, y) };
  }
  const base = coatShape(d, st, WAIST), t = Math.min(1, (WAIST - y) / (WAIST - st.length));
  const e = Math.pow(t, 1.1);
  return { rx: base.rx + st.flare * e, rz: base.rz + st.flare * .8 * e, open: base.open + .2 * Math.pow(t, 1.2) };
}

/** Radial fold displacement of the coat at azimuth a (rad, 0 = front, + = wearer's left) and height y. Deterministic. */
export function coatFold(st: Pick<CoatStyle, 'length'>, a: number, y: number, amp = 1): number {
  const aa = Math.abs(((a + PI) % TAU + TAU) % TAU - PI);          // 0 front .. PI back
  if (y >= WAIST) {
    // Wool drape on the trunk: soft creases pulled up from the belt line, strongest at the sides and back.
    const w = smooth(1.12, WAIST, y) * (1 - smooth(1.2, 1.3, y)) + .25 * smooth(1.45, 1.3, y) * smooth(1.2, 1.3, y);
    return amp * w * .006 * Math.sin(5 * aa + 9 * (y - 1.0)) * smooth(.4, 1.2, aa);
  }
  const t = Math.min(1, (WAIST - y) / (WAIST - st.length));
  const P = 4, k = Math.min(P - 1, Math.floor(aa / (PI / P))), env = Math.sin(aa) ** 0.5 * smooth(.2, .7, aa) * (1 - smooth(PI - .16, PI - .02, aa));
  const pleat = (0.1 - .5 * Math.cos(TAU * P * aa / PI * .5 * 2)) * (.7 + .6 * hash(k, 5));
  return amp * .034 * Math.pow(t, 1.5) * pleat * env + amp * .004 * Math.sin(11 * aa + y * 30) * t;
}

/** Button centres and outward normals (xz) along a coat front edge, from just under the collar to the hem. */
export function coatButtonSpots(d: BuildDims, st: Pick<CoatStyle, 'length' | 'flare'>, side: 1 | -1, n = 9, yTop = 1.5): { x: number; y: number; z: number; nx: number; nz: number }[] {
  const out: { x: number; y: number; z: number; nx: number; nz: number }[] = [];
  const yBot = st.length + .07;
  for (let i = 0; i < n; i++) {
    const y = n === 1 ? yTop : yTop - (yTop - yBot) * i / (n - 1);
    const c = coatShape(d, st, y), a = c.open * side;
    // Buttons sit a little inside the edge on the coat's front surface.
    const ai = a * .9;
    const x = Math.sin(ai) * c.rx, z = Math.cos(ai) * c.rz;
    const nx = Math.sin(ai) / c.rx, nz = Math.cos(ai) / c.rz, l = Math.hypot(nx, nz);
    out.push({ x, y, z, nx: nx / l, nz: nz / l });
  }
  return out;
}

export interface BrimOpts { crown: number; reach: number; fold: number; lift: number; droop: number; corners?: number; phase?: number;
  /** Corner sharpness (exponent on the corner weight; 1.6 = broad lobes, 3+ = distinct points with straight turned-up sides). */ sharp?: number }
/**
 * Brim of a cocked hat at azimuth az (0 = front, + = wearer's left): `radius` from the head axis to the brim edge and
 * `lift` (m above the seat). The brim is folded up and back on each side between the corners, so the edge is far out and
 * a little drooped at the `corners` (3 = tricorn, 2 = bicorne) and tucked in against the crown, high, between them.
 */
export function tricornBrim(az: number, o: BrimOpts): { radius: number; lift: number; corner: number } {
  const n = o.corners ?? 3, c = (Math.cos(n * (az - (o.phase ?? 0))) + 1) / 2;
  const w = Math.pow(c, o.sharp ?? 1.6);                          // 1 at a corner, ~0 mid-side
  const radius = o.fold + (o.reach - o.fold) * w;
  const lift = o.lift * Math.pow(1 - w, 1.3) - o.droop * w;
  return { radius: Math.max(o.crown, radius), lift, corner: w };
}

export interface NecklaceSpec { /** Height of the lowest point of the curve above the floor. */ low: number; /** Half width at the neck (m). */ neck: number; /** Offset out from the chest surface (m). */ off: number; /** Curve sag exponent (smaller = V, larger = U). */ sag?: number }
/** n points of a necklace hanging in front of the chest from both sides of the neck down to `spec.low`. */
export function necklaceCurve(d: BuildDims, spec: NecklaceSpec, n: number): V3[] {
  const pts: V3[] = [], top = 1.60, sag = spec.sag ?? 1.6;
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0 : (i / (n - 1)) * 2 - 1;                   // -1 .. 1 across the front
    const k = Math.pow(Math.abs(t), sag);
    const y = spec.low + (top - spec.low) * k;
    const x = t * (spec.neck + .03 * (1 - k));
    const p = torsoProfile(d, y), q = Math.max(0, 1 - (x / (p.rx + 1e-6)) ** 2);
    const neckZ = Math.sqrt(Math.max(0, .075 * .075 - x * x * .4));
    const z = Math.max(neckZ, p.rz * Math.sqrt(q)) + spec.off;
    pts.push([x, y, z]);
  }
  return pts;
}

// ───────── shared small parts ─────────

/** Domed round button facing `n` (xz), `r` radius, painted metal or cloth. */
export function button(s: Sculpt, bone: number, x: number, y: number, z: number, nx: number, nz: number, r: number, colour: string, rim?: string, surface: 'metal' | 'cloth' | 'leather' = 'cloth'): void {
  const L = lod(s), yaw = Math.atan2(nx, nz);
  const dome = (L.low ? new T.SphereGeometry(1, 4, 2, 0, TAU, 0, PI / 2) : new T.SphereGeometry(1, 6, 3, 0, TAU, 0, PI / 2)).rotateX(PI / 2);   // dome points +Z
  s.paint(colour, bone, surface).add(dome, x, y, z, r, r, r * .5, 0, yaw, 0);
  if (L.detail && rim) s.paint(rim, bone, surface).add(new T.TorusGeometry(r * .92, r * .13, 3, 8), x + nx * r * .1, y, z + nz * r * .1, 1, 1, 1, 0, yaw, 0);
}

/** Thin ridge (welt / stitched seam) along points. */
export function ridge(s: Sculpt, pts: V3[], r: number, colour: string, bone: number, surface: 'cloth' | 'leather' = 'cloth'): void {
  if (!lod(s).detail) return;
  s.paint(colour, bone, surface).add(new T.TubeGeometry(new T.CatmullRomCurve3(pts.map(p => new T.Vector3(...p))), Math.max(2, (pts.length - 1) * pick(s, 1, 2, 3)), r, 3, false), 0, 0, 0);
}

// ───────── coat ─────────

/**
 * Long wool coat: trunk shell (open front, thick, folds), collar, lapels, button columns, pocket flaps and the two skirt
 * flaps (B.skL / B.skR) with the back vent. The sleeves are `sleeves()`.
 */
export function coat(s: Sculpt, d: BuildDims, st: CoatStyle): void {
  const L = lod(s), thick = pick(s, 0, 0, .008);
  const nu = pick(s, 8, 16, 24), top = COAT_TOP;
  const surf = (y: number, a: number, lift = 0, amp = 1): V3 => {
    const c = coatShape(d, st, y), f = coatFold(st, a, y, amp) + lift;
    return [Math.sin(a) * (c.rx + f), y, Math.cos(a) * (c.rz + f)];
  };
  // Yoke across the shoulders so the wool reads continuous from neck to sleeve heads.
  blob(s.paint(st.colour, B.chest, st.surface ?? 'cloth'), 0, 1.515, -.004, d.tw * 1.06, .062, d.td * 1.02);
  // Trunk shell, open at the front. u runs round the back from the left front edge to the right one.
  const bandsT: [number, number, string][] = L.low ? [[0, 1, st.colour]] : [[0, .5, shade(st.colour, 1.015)], [.5, 1, st.colour]];
  for (const [v0, v1, col] of bandsT) {
    const nv = pick(s, 2, 3, 5);
    s.paint(col, v0 < .5 ? B.chest : B.spine, st.surface ?? 'cloth').add(clothSheet((u, v) => {
      const y = top - (top - (WAIST - .01)) * (v0 + (v1 - v0) * v), c = coatShape(d, st, y), a = c.open + u * (TAU - 2 * c.open);
      return surf(y, a);
    }, nu, nv, { thick, rims: { u0: true, u1: true, hem: false } }), 0, 0, 0);
  }
  // Stitched welt along the trunk's front edges (collar to waist).
  for (const side of [-1, 1] as const) {
    const ys = span(pick(s, 4, 7, 10), t => top - .02 - (top - WAIST) * t);
    const pts = ys.map(y => surf(y, side * (coatShape(d, st, y).open + .012), .003));
    ridge(s, pts.filter((_, i) => ys[i] > 1.27), .0024, PAL.stitch, B.chest);
    ridge(s, pts.filter((_, i) => ys[i] <= 1.27), .0024, PAL.stitch, B.spine);
  }
  // Collar.
  if (st.collar !== 'none') {
    const a0 = .55, rx0 = .106, rz0 = .092, H = st.collar === 'turned' ? .075 : .06, Ro = st.collar === 'turned' ? .05 : .014;
    s.paint(st.light, B.chest, st.surface ?? 'cloth').add(clothSheet((u, v) => {
      const a = a0 + u * (TAU - 2 * a0), psi = PI * v * (st.collar === 'turned' ? 1 : .55), back = ss(.5, PI, Math.min(a, TAU - a));
      const h = H * (.35 + .65 * back), y = 1.588 + h * Math.sin(psi) * 1 - (st.collar === 'turned' ? 0 : 0);
      const r = 1 + (Ro / .1) * (1 - Math.cos(psi)) / 2 * 1.0;
      return [Math.sin(a) * rx0 * r, y, Math.cos(a) * rz0 * r - .004 * back];
    }, pick(s, 10, 20, 28), pick(s, 3, 5, 7), { thick: thick ? thick + .002 : 0, rims: { u0: true, u1: true, hem: true } }), 0, 0, 0);
  }
  // Lapels: the front edges folded back over the chest, wide at the collar and dying out at the chest.
  if (st.lapel) for (const side of [-1, 1] as const) {
    s.paint(st.light, B.chest, st.surface ?? 'cloth').add(clothSheet((u, v) => {
      const y = 1.568 - .30 * v, c = coatShape(d, st, y), w = .30 * Math.pow(1 - v * v, .7) + .02, a = side * (c.open - .02 + u * w);
      const lift = .01 + .016 * u * (1 - v * .6);
      return surf(y, a, lift, .5);
    }, pick(s, 2, 3, 3), pick(s, 3, 5, 7), { thick: thick ? .005 : 0, rims: { hem: true, u0: true, u1: true } }), 0, 0, 0);
    const edge: V3[] = span(pick(s, 4, 6, 8), v => { const y = 1.568 - .30 * v, c = coatShape(d, st, y); return surf(y, side * (c.open - .02 + (.30 * Math.pow(1 - v * v, .7) + .02) * .93), .028 - .02 * v, .5); });
    ridge(s, edge, .0022, PAL.stitch, B.chest);
  }
  // Skirt flaps.
  const hemY = (a: number) => st.length + .02 * Math.sin(a * 3);
  const vent = st.vent ? .07 : 0;
  for (const side of [-1, 1] as const) {
    const bone = side > 0 ? B.skL : B.skR;
    const sheetS = (v0: number, v1: number, lift = 0, amp = 1, u0 = 0, u1 = 1) => (u: number, v: number): V3 => {
      const vv = v0 + (v1 - v0) * v, y0 = WAIST + .03, c0 = coatShape(d, st, WAIST), uu = u0 + (u1 - u0) * u;
      const aOpen = coatShape(d, st, y0 + (hemY(PI / 2) - y0) * vv).open;
      const a = side * (aOpen + uu * (PI - vent - aOpen));
      const y = y0 + (hemY(Math.abs(a)) - y0) * vv;
      void c0;
      return surf(y, a, lift, amp);
    };
    const bands: [number, number, string][] = pick(s, [[0, 1, st.colour]], [[0, .6, st.colour], [.6, 1, shade(st.colour, .975)]], [[0, .45, shade(st.colour, 1.015)], [.45, .8, st.colour], [.8, 1, shade(st.colour, .965)]]) as [number, number, string][];
    for (const [v0, v1, col] of bands)
      s.paint(col, bone, st.surface ?? 'cloth').add(clothSheet(sheetS(v0, v1 === 1 ? .965 : v1), nu, pick(s, 2, 2, 3), { thick, rims: { u0: true, u1: true, hem: false, top: false } }), 0, 0, 0);
    // Worn, lighter hem binding and a stitched ridge above it; back-vent facing.
    s.paint(st.light, bone, st.surface ?? 'cloth').add(clothSheet(sheetS(.965, 1, .002), nu, 1, { thick: thick ? thick + .002 : 0, rims: { hem: true, u0: true, u1: true } }), 0, 0, 0);
    ridge(s, span(pick(s, 6, 12, 18), u => sheetS(.9, .9, .006)(u, 0)), .0022, PAL.stitch, bone);
    // Front-edge stitching and binding.
    ridge(s, span(pick(s, 5, 8, 12), t => sheetS(0, 1, .004)(.012, t * .96)), .0024, PAL.stitch, bone);
    if (st.vent) s.paint(PAL.lining, bone, 'cloth').add(clothSheet((u, v) => { const y = WAIST + .03 + (st.length + .03 - WAIST - .03) * v, c = coatShape(d, st, y), a = side * (PI - vent - .01 + u * .02); return surf(y, a, -.012, 0).map((q, i) => (i === 0 ? q * 0.98 : q)) as V3; }, 1, pick(s, 2, 3, 4), { thick: 0 }), 0, 0, 0);
    // Pocket flap on the hip.
    if (st.pockets) {
      const a0 = side * 1.05, y0 = .84;
      s.paint(st.colour, bone, st.surface ?? 'cloth').add(clothSheet((u, v) => surf(y0 - (.06 + .018 * u * side * .5) * v, a0 + side * (u - .5) * .2, .011 + .004 * v, 1), pick(s, 2, 4, 5), 2, { thick: thick ? .005 : 0, out: (p) => [p[0], 0, p[2]], rims: { hem: true, u0: true, u1: true } }), 0, 0, 0);
      ridge(s, Array.from({ length: 6 }, (_, i) => { const u = i / 5; return surf(y0 - .052 + .002 * u, a0 + side * (u - .5) * .18, .02, 1); }), .002, PAL.stitch, bone);
      for (const u of [.25, .75]) { const p = surf(y0 - .045, a0 + side * (u - .5) * .2, .02, 1), a = a0 + side * (u - .5) * .2; button(s, bone, p[0], p[1], p[2], Math.sin(a), Math.cos(a), .0085, st.button, PAL.coatLight, 'cloth'); }
    }
    // Buttons down the front edge: torso buttons ride the chest / spine bones, skirt buttons the skirt flap.
    if (st.buttons > 0) for (const p of coatButtonSpots(d, st, side, st.buttons)) {
      const bn = p.y > 1.25 ? B.chest : p.y >= WAIST ? B.spine : bone;
      button(s, bn, p.x * 1.0, p.y, p.z + .004, p.nx, p.nz, .0165, st.button, PAL.coatLight, 'cloth');
    }
  }
}

/** Linen shirt under the coat: V neck opening, bloused over the belt. */
export function shirt(s: Sculpt, d: BuildDims, o: { colour: string; skin: string; open: number }): void {
  const nu = pick(s, 8, 14, 20), nv = pick(s, 3, 5, 6), top = 1.60, bot = 1.0;
  const surf = (y: number, a: number): V3 => { const t = torsoProfile(d, y), k = 1.015 + .02 * ss(1.15, 1.0, y); return [Math.sin(a) * t.rx * k, y, Math.cos(a) * t.rz * k]; };
  // The shirt is split at the chest: upper part with the open V neckline, lower part (belly) closed down the middle.
  s.paint(o.colour, B.chest, 'cloth').add(clothSheet((u, v) => {
    const y = top - (top - 1.27) * v, gap = (o.open + .1) * ss(1.28, 1.58, y) * (1 - .0 * v), a = gap + u * (TAU - 2 * gap);
    return surf(y, a);
  }, nu, nv, { thick: .004, rims: { u0: true, u1: true } }), 0, 0, 0);
  s.paint(o.colour, B.spine, 'cloth').add(clothSheet((u, v) => { const y = 1.29 - (1.29 - bot) * v; return surf(y, u * TAU); }, nu, pick(s, 2, 3, 4), { thick: 0 }), 0, 0, 0);
  // Bare chest in the V (skin, a little hair-shadow tone), tendon hollow at the throat.
  blob(s.paint(o.skin, B.chest, 'skin'), 0, 1.505, d.td * .12, d.tw * .6, .1, d.td * .86);
  // Collar band round the neck, open at the front.
  s.paint(shade(o.colour, .88), B.chest, 'cloth').add(clothSheet((u, v) => {
    const a = .5 + u * (TAU - 1.0), y = 1.616 - .03 * v;
    return [Math.sin(a) * (.088 + .006 * v), y, Math.cos(a) * (.082 + .006 * v) - .004];
  }, pick(s, 8, 14, 20), 1, { thick: .004, rims: { u0: true, u1: true, hem: true, top: true } }), 0, 0, 0);
}

// ───────── sleeves ─────────

export function sleeves(s: Sculpt, d: BuildDims, st: Pick<CoatStyle, 'colour' | 'light' | 'dark' | 'cuff' | 'rolled' | 'button' | 'surface'> & { skin: string; /** Sleeve radius as a multiple of the arm (default 1.3). */ bulk?: number; /** Turned-cuff radius multiple (default 1.78). */ cuffR?: number }): void {
  const L = lod(s), hi = L.hi, lseg = s.low ? 7 : s.seg, limb = pick(s, 5, 6, 7);
  const zone = (c: number, w: number, lam: number) => ({ c, w, step: lam / (hi ? 4 : 3) });
  for (const side of [-1, 1] as const) {
    const x = side * d.sh, ua = side > 0 ? B.uaL : B.uaR, fa = side > 0 ? B.faL : B.faR;
    const R = d.arm * (st.bulk ?? 1.3);
    const crook = (t: number) => .35 + .65 * (.5 + .5 * Math.cos(t));
    const upperFold: Fold = (t, y) => L.detail ? smooth(ELBOW - .02, ELBOW + .1, y) * (1 - smooth(ELBOW + .12, ELBOW + .2, y)) * crook(t) * Math.sin((y - ELBOW) / .05 * TAU + 1.7 * Math.sin(t) * side) * .011 + Math.sin(4 * t + side) * .004 * smooth(1.3, 1.45, y) * (1 - smooth(1.5, 1.56, y)) : 0;
    blob(s.paint(st.colour, B.chest, st.surface ?? 'cloth'), side * (d.sh - .05), 1.51, 0, R * 1.08, .08, R * .98);
    s.paint(st.colour, ua, st.surface ?? 'cloth').add(foldLathe(ellRings([{ x, cy: 1.38, rx: R, ry: .2, rz: R * .98 }], 1.57, 1.17, zoneYs(1.57, 1.17, limb, L.detail ? [zone(ELBOW + .06, .06, .05)] : [])), lseg, { fold: upperFold, capTop: 0, capBot: 0 }), 0, 0, 0);
    // Forearm: the wool is pushed up in tight folds (rolled sleeve) above the turned cuff; bare skin below it.
    const cuffTop = st.rolled ? ELBOW - .085 : WRIST + .12;
    if (st.cuff !== 'none' || st.rolled) {
      const bunch: Fold = (t, y) => L.detail ? Math.sin((y - ELBOW) / .036 * TAU + 2 * Math.sin(t + side)) * .006 * (.5 + .5 * Math.cos(t - side * .8)) * bump01(y, (ELBOW + cuffTop) / 2, (ELBOW - cuffTop) / 2 + .03) : 0;
      s.paint(st.colour, fa, st.surface ?? 'cloth').add(foldLathe([{ x, y: ELBOW + .07, r: R * .98 }, { x, y: ELBOW, r: R * 1.0 }, { x, y: (ELBOW + cuffTop) / 2, r: R * 1.04 }, { x, y: cuffTop + .01, r: R * 1.16 }], lseg, { fold: bunch, capTop: 0, thick: thick(s) }), 0, 0, 0);
    }
    // Bare forearm: tendons and veins in the fold function (weathered, muscular).
    const sinew: Fold = (t, y) => L.hi ? (.0022 * Math.sin(7 * t + y * 38) * smooth(ELBOW - .05, ELBOW - .2, y) + .0016 * Math.sin(3 * t - 1)) * (1 - smooth(WRIST + .03, WRIST, y)) : 0;
    s.paint(st.skin, fa, 'skin').add(foldLathe(ellRings([{ x, cy: ELBOW - .02, rx: d.arm * .98, ry: .08, rz: d.arm * .92 }, { x, cy: ELBOW - .16, rx: d.arm * .92, ry: .1, rz: d.arm * .86 }, { x, cy: WRIST + .02, rx: d.arm * .78, ry: .09, rz: d.arm * .72 }], ELBOW - .03, WRIST - .01, pick(s, 4, 5, 6)), lseg, { fold: sinew, capTop: 0, capBot: 0 }), 0, 0, 0);
    // Cuffs: wide, turned back over the sleeve, thick, with a stitched edge and two large buttons.
    if (st.cuff === 'turned') {
      const yc = cuffTop - .01, Rc = d.arm * (st.cuffR ?? 1.78);
      const fl: Fold = (t) => Math.sin(5 * t + side * .7) * .004;
      s.paint(st.light, fa, st.surface ?? 'cloth').add(foldLathe([{ x, y: yc + .045, r: d.arm * 1.5 }, { x, y: yc + .028, r: Rc }, { x, y: yc - .02, r: Rc * 1.02 }, { x, y: yc - .06, r: d.arm * 1.58 }], lseg, { fold: fl, thick: .01, capTop: undefined }), 0, 0, 0);
      ridge(s, Array.from({ length: 13 }, (_, i) => { const t = i / 12 * TAU; return [x + Math.sin(t) * (Rc * 1.015), yc - .035, Math.cos(t) * (Rc * 1.015)] as V3; }), .0022, PAL.stitch, fa);
      for (const [dy, ang] of [[0, side * PI / 2 - side * .35], [-.026, side * PI / 2 - side * .35]] as const) {
        const a = ang, bx = x + Math.sin(a) * Rc * 1.03, bz = Math.cos(a) * Rc * 1.03;
        button(s, fa, bx, yc - .005 + dy, bz, Math.sin(a), Math.cos(a), .0135, st.button, PAL.coatLight, 'cloth');
      }
    }
  }
}
const bump01 = (y: number, c: number, w: number) => { const t = Math.min(1, Math.abs(y - c) / Math.max(1e-4, w)); return (1 - t * t) ** 2; };
const thick = (s: Sculpt) => pick(s, 0, 0, .008);

// ───────── breeches, boots, belt ─────────

export function breeches(s: Sculpt, d: BuildDims, o: { colour: string; band: string; baggy?: number; kneeY?: number }): void {
  const L = lod(s), lseg = s.low ? 7 : s.seg, baggy = o.baggy ?? 1.45, limb = pick(s, 5, 6, 8), kneeY = o.kneeY ?? .535;
  for (const side of [-1, 1] as const) {
    const x = side * d.hw, th = side > 0 ? B.thL : B.thR, sh = side > 0 ? B.shL : B.shR, inner = side > 0 ? -PI / 2 : PI / 2;
    const dAng = (t: number) => { let v = (t - inner) % TAU; if (v > PI) v -= TAU; if (v <= -PI) v += TAU; return v; };
    const fold: Fold = (t, y) => {
      if (!L.detail) return 0;
      const g = Math.exp(-(dAng(t) ** 2) / .6), back = .4 + .6 * Math.max(0, -Math.cos(t));
      return Math.sin(y / .05 * TAU + 2 * dAng(t) * side) * .011 * g * ss(.86, .95, y) * (1 - ss(.99, 1.05, y)) + Math.sin(y / .06 * TAU + 1.5 * Math.cos(t)) * .009 * back * ss(.9, .6, y) * ss(.5, .6, y)
        + Math.sin(3 * t + side) * .006 * ss(.6, .8, y) * (1 - ss(.9, 1, y));
    };
    const zn = [{ c: .93, w: .07, step: .03 }, { c: .62, w: .08, step: .04 }].filter(() => L.detail);
    s.paint(o.colour, th, 'cloth').add(foldLathe(ellRings([{ x, cy: .79, rx: d.leg * baggy, ry: .26, rz: d.leg * (baggy + .08) }], 1.04, kneeY + .02, zoneYs(1.04, kneeY + .02, limb, zn)), lseg, { fold, capTop: 0, capBot: 0 }), 0, 0, 0);
    // Gathered overhang at the knee band: shin-bone cloth bloused over the boot top.
    s.paint(o.colour, sh, 'cloth').add(foldLathe([{ x, y: kneeY + .03, r: d.leg * baggy * .96 }, { x, y: kneeY - .005, r: d.leg * 1.3 }, { x, y: kneeY - .065, r: d.leg * 1.36 }, { x, y: kneeY - .115, r: d.leg * 1.26 }], lseg, { fold: (t) => (L.detail ? Math.sin(7 * t + side * 1.3) * .007 : 0), capTop: 0, capBot: 0 }), 0, 0, 0);
    // Knee band with buckle.
    s.paint(o.band, sh, 'leather').add(new T.TorusGeometry(d.leg * 1.3, .0085, 4, pick(s, 8, 12, 16)), x, kneeY + .005, 0, 1, 1, 1, PI / 2, 0, 0);
    s.paint(PAL.iron, sh, 'metal').add(new T.BoxGeometry(.03, .026, .009), x + side * d.leg * .35, kneeY + .005, d.leg * 1.3 * .94, 1, 1, 1, 0, side * .35, 0);
  }
  // Pelvis volume under the coat skirts.
  blob(s.paint(o.colour, B.hips, 'cloth'), 0, .93, 0, d.ww * 1.1, .16, d.wd * 1.05);
}

export function boots(s: Sculpt, d: BuildDims, o: { leather: string; cuff: string; strap: string; buckle: string; sole: string; /** Cuff radius multiple (default 1: slim < 1). */ slim?: number }): void {
  const L = lod(s), sl = o.slim ?? 1, lseg = s.low ? 7 : s.seg, ringsN = pick(s, 4, 6, 7);
  for (const side of [-1, 1] as const) {
    const x = side * d.hw, sh = side > 0 ? B.shL : B.shR, ft = side > 0 ? B.ftL : B.ftR;
    const crease: Fold = (t, y) => L.detail ? (Math.sin(y / .028 * TAU) * .0035 * ss(.26, .12, y) * (.5 + .5 * Math.cos(t)) + Math.sin(5 * t + y * 12) * .0022) : 0;
    const prof = (y: number) => d.leg * 1.0 * (1 + .1 * Math.exp(-(((y - .36) / .1) ** 2)));
    const ys = zoneYs(.56, .105, ringsN, L.detail ? [{ c: .17, w: .04, step: .03 }] : []);
    s.paint(o.leather, sh, 'leather').add(foldLathe(ys.map(y => ({ x, y, r: prof(y) * (y < .18 ? 1.04 : 1.0), rz: prof(y) * 1.08 })), lseg, { fold: crease, capTop: 0, capBot: 0 }), 0, 0, 0);
    // Turned cuff.
    s.paint(o.cuff, sh, 'leather').add(foldLathe([{ x, y: .585, r: d.leg * 1.3 * sl }, { x, y: .56, r: d.leg * 1.42 * sl }, { x, y: .5, r: d.leg * 1.4 * sl }, { x, y: .455, r: d.leg * 1.2 * sl }], lseg, { fold: (t) => (L.detail ? Math.sin(5 * t + side) * .004 : 0), thick: .009, capTop: undefined }), 0, 0, 0);
    // Straps with buckles: ankle instep strap and a calf strap.
    for (const [y, r] of [[.2, prof(.2) * 1.06], [.37, prof(.37) * 1.05]] as const) {
      s.paint(o.strap, sh, 'leather').add(new T.TorusGeometry(r, .0095, 3, pick(s, 8, 10, 12)), x, y, 0, 1, 1, 1.0, PI / 2, 0, 0);
      const bx = x + side * r * .45, bz = r * .9;
      s.paint(o.buckle, sh, 'metal').add(new T.BoxGeometry(.03, .026, .008), bx, y, bz, 1, 1, 1, 0, side * .46, 0);
      s.paint(o.strap, sh, 'leather').add(new T.BoxGeometry(.04, .016, .006), bx + side * .01, y, bz - .004, 1, 1, 1, 0, side * .46, 0);
    }
    // Foot: leather upper over a thick, darker sole with a heel block.
    blob(s.paint(o.leather, ft, 'leather'), x, .092, .058, d.leg * 1.06, .082, .172);
    blob(s.paint(o.sole, ft, 'leather'), x, .03, .062, d.leg * 1.12, .03, .182);
    s.paint(o.sole, ft, 'leather').box(x, .042, -.052, d.leg * 1.5, .055, .06);
    if (L.detail) blob(s.paint(shade(o.leather, 1.35), ft, 'leather'), x, .075, .16, d.leg * .9, .045, .07);   // scuffed toe cap
  }
}

export function belt(s: Sculpt, d: BuildDims, o: { leather: string; buckle: string }): void {
  const L = lod(s), rx = d.ww * 1.1 + .006, rz = d.wd * 1.12 + .006;
  s.paint(o.leather, B.hips, 'leather').add(foldLathe([{ y: 1.0, r: rx, rz }, { y: .945, r: rx + .004, rz: rz + .004 }], s.low ? 7 : s.seg, { thick: .006, capTop: undefined, capBot: undefined }), 0, 0, 0);
  // Buckle (visible through the coat opening), and frogs / hangers for a sword (left) and a pistol (right).
  s.paint(o.buckle, B.hips, 'metal').add(new T.TorusGeometry(.03, .006, 4, 8), 0, .972, rz + .008, 1.15, 1, 1, 0, 0, 0);
  if (!L.detail) return;
  for (const side of [-1, 1] as const) {
    const bx = side * (d.ww * 1.1 + .022);
    s.paint(o.leather, B.hips, 'leather').add(new T.BoxGeometry(.034, .1, .012), bx, .93, .0, 1, 1, 1, 0, side * 1.2, 0);
    s.paint(o.buckle, B.hips, 'metal').add(new T.TorusGeometry(.016, .0038, 3, 8), bx + side * .008, .875, 0, 1, 1, 1, 0, PI / 2, 0);
  }
  // Sword frog: a leather loop the blade slides through, hanging from the left hanger (blade runs back and down).
  s.paint(o.leather, B.hips, 'leather').add(new T.TorusGeometry(.03, .0085, 4, pick(s, 6, 8, 10)), d.ww + .09, .8, -.09, 1, 1, 1, PI / 2 - .55, .1, 0);
  s.paint(o.leather, B.hips, 'leather').line([[d.ww * 1.1 + .02, .92, -.01], [d.ww + .085, .83, -.07]], .0065);
}

// ───────── baldric, necklaces, bracers ─────────

/** Diagonal baldric from the right shoulder to the left hip, with an iron buckle at the chest and a pouch (B.pouch). */
export function baldric(s: Sculpt, d: BuildDims, o: { leather: string; light: string; iron: string; brass: string; pouch: string }): void {
  const L = lod(s), n = pick(s, 6, 10, 14), W = .028;
  // Centre line of the strap on the coat surface: from the right shoulder (t = 0) to the left hip (t = 1); flip -1 = back run.
  const run = (z0: number, flip: 1 | -1) => (t: number): V3 => {
    const y = 1.575 - .60 * t, x = -.17 + .385 * t, c = coatShape(d, COAT_FROCK, Math.max(y, 1.0));
    const q = Math.max(0, 1 - (x / (c.rx + 1e-6)) ** 2);
    return [x, y, flip * (Math.sqrt(q) * c.rz + .016 + z0)];
  };
  for (const [flip, bone] of [[1, B.chest], [-1, B.chest]] as const) {
    const f = run(0, flip);
    for (const [t0, t1, bn] of [[0, .62, bone], [.62, 1, B.spine]] as const)
      s.paint(o.leather, bn, 'leather').add(clothSheet((u, v) => { const t = t0 + (t1 - t0) * v, p = f(t), q = f(Math.min(1, t + .01)), dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1; return [p[0] + (-dy / l) * (u - .5) * W * 2, p[1] + (dx / l) * (u - .5) * W * 2, p[2]]; }, 1, Math.ceil(n * (t1 - t0)), { thick: .007, out: () => [0, 0, flip], rims: { u0: true, u1: true } }), 0, 0, 0);
    ridge(s, Array.from({ length: n }, (_, i) => { const t = i / (n - 1), p = f(t), q = f(Math.min(1, t + .01)), dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1; return [p[0] - dy / l * W * .72, p[1] + dx / l * W * .72, p[2] + flip * .005] as V3; }), .0016, o.light, B.chest, 'leather');
  }
  // Over the shoulder.
  s.paint(o.leather, B.chest, 'leather').add(clothSheet((u, v) => { const x = -.17 + (u - .5) * W * 2, a = v; const zf = .0 + (1 - Math.abs(v - .5) * 2) * 0; return [x, 1.585 - .02 * Math.sin(PI * a) * -1 + 0, -.06 + .12 * v + zf]; }, 1, 4, { thick: .007, out: () => [0, 1, 0] }), 0, 0, 0);
  // Large square iron buckle on the chest, tilted with the strap.
  {
    const t = .3, f = run(0, 1), p = f(t);
    const m = new T.Matrix4().compose(new T.Vector3(p[0], p[1], p[2] + .012), new T.Quaternion().setFromEuler(new T.Euler(-.14, 0, -.55)), new T.Vector3(1, 1, 1));
    const bar = (w: number, h: number, dx: number, dy: number) => { const g = new T.BoxGeometry(w, h, .012); g.applyMatrix4(new T.Matrix4().makeTranslation(dx, dy, 0)); g.applyMatrix4(m); return g; };
    const bw = .088, bh = .084, th = .013;
    s.paint(o.iron, B.chest, 'metal');
    for (const g of [bar(bw, th, 0, bh / 2 - th / 2), bar(bw, th, 0, -bh / 2 + th / 2), bar(th, bh, bw / 2 - th / 2, 0), bar(th, bh, -bw / 2 + th / 2, 0), bar(.016, bh * .86, .005, 0)]) s.add(g, 0, 0, 0);
    if (L.detail) { const g = new T.BoxGeometry(.06, .02, .014); g.applyMatrix4(new T.Matrix4().makeTranslation(.0, -bh * .35, .0)); g.applyMatrix4(m); s.paint(o.leather, B.chest, 'leather').add(g, 0, 0, 0); }
  }
  // Pouch at the left hip: body, flap, stitched edge and a brass stud, on the pouch bone so it swings.
  {
    const px = d.ww * 1.1 + .035, py = .865, pz = .075, w = .1, h = .125, dp = .062;
    s.paint(o.leather, B.spine, 'leather').line([[.17, 1.0, pz + .02], [px - .01, .965, pz + .02]], .011);        // strap end drops to the pouch
    s.paint(o.pouch, B.pouch, 'leather').add(new T.BoxGeometry(dp, h, w), px, py, pz, 1, 1, 1, 0, 0, 0);
    blob(s.paint(o.pouch, B.pouch, 'leather'), px, py - h / 2, pz, dp * .52, .018, w * .52);
    s.paint(o.light, B.pouch, 'leather').add(clothSheet((u, v) => [px + dp / 2 + .004 + .008 * v, py + h * .48 - v * h * .56, pz + (u - .5) * (w + .008)], 2, 3, { thick: .006, out: () => [1, 0, 0], rims: { hem: true, u0: true, u1: true } }), 0, 0, 0);
    blob(s.paint(o.brass, B.pouch, 'metal'), px + dp / 2 + .016, py - h * .06, pz, .007, .007, .006);
    if (L.detail) ridge(s, Array.from({ length: 6 }, (_, i) => [px + dp / 2 + .015, py + h * .44 - i / 5 * h * .5, pz + w * .46] as V3), .0016, PAL.leatherLight, B.pouch, 'leather');
  }
}

export interface NecklaceItem {
  kind: 'beads' | 'cross' | 'charm';
  /** Lowest point above the floor (y), half width at the neck, bead size (m), colours. */
  low: number; neck?: number; size?: number; colour: string; colour2?: string; count?: number;
}
/** Layered necklaces on B.beads: thin cord tubes with beads, a cross pendant and a bone charm. */
export function necklaces(s: Sculpt, d: BuildDims, list: NecklaceItem[]): void {
  const L = lod(s);
  list.forEach((it, k) => {
    const spec: NecklaceSpec = { low: it.low, neck: it.neck ?? .075, off: .008 + .005 * k, sag: it.kind === 'beads' ? 1.5 : 1.1 };
    const cp = necklaceCurve(d, spec, 16);
    const curve = new T.CatmullRomCurve3(cp.map(p => new T.Vector3(...p)));
    s.paint('#201a17', B.beads, 'leather').add(new T.TubeGeometry(curve, pick(s, 6, 10, 14), .0016, 3, false), 0, 0, 0);
    if (it.kind === 'beads') {
      const n = it.count ?? pick(s, 6, 12, 18), r = it.size ?? .0085;
      curve.getSpacedPoints(n).forEach((p, i) => {
        const dark = i % 3 === 0, rr = r * (.85 + .3 * hash(i, k + 2));
        s.paint(dark && it.colour2 ? it.colour2 : it.colour, B.beads, 'metal').add(L.hi ? new T.IcosahedronGeometry(1, 0) : new T.OctahedronGeometry(1, 0), p.x, p.y, p.z, rr, rr * (1 - .12 * (i % 2)), rr);
      });
    } else {
      const c = cp[Math.floor(cp.length / 2)], z = c[2] + .012;
      if (it.kind === 'cross') {
        s.paint('#c7c9c8', B.beads, 'metal');
        s.add(new T.BoxGeometry(.011, .06, .006), c[0], c[1] - .036, z, 1, 1, 1, 0, 0, 0);
        s.add(new T.BoxGeometry(.04, .011, .006), c[0], c[1] - .021, z, 1, 1, 1, 0, 0, 0);
        s.paint(PAL.brass, B.beads, 'metal').add(new T.TorusGeometry(.007, .0022, 3, 6), c[0], c[1] - .004, z, 1, 1, 1, 0, 0, 0);
      } else {
        // Small bone skull charm: cranium, jaw and two dark sockets.
        blob(s.paint(PAL.bone, B.beads, 'metal'), c[0], c[1] - .022, z, .019, .017, .014);
        blob(s.paint(PAL.bone, B.beads, 'metal'), c[0], c[1] - .042, z - .002, .011, .008, .009);
        if (L.detail) for (const sx of [-1, 1]) blob(s.paint('#1a1512', B.beads, 'metal'), c[0] + sx * .007, c[1] - .024, z + .011, .0048, .0055, .003);
      }
    }
  });
}

/** Leather wrist bracers with criss-cross lacing, a brass bangle (right) and a blue bead bracelet (left). */
export function bracers(s: Sculpt, d: BuildDims, o: { leather: string; lace: string; beads: string; bangle: string }): void {
  const L = lod(s), lseg = s.low ? 7 : s.seg;
  for (const side of [-1, 1] as const) {
    const x = side * d.sh, fa = side > 0 ? B.faL : B.faR, R = d.arm * .86;
    s.paint(o.leather, fa, 'leather').add(foldLathe([{ x, y: WRIST + .115, r: R * 1.12 }, { x, y: WRIST + .06, r: R * 1.03 }, { x, y: WRIST + .008, r: R * .98 }], lseg, { thick: .006, fold: (t) => (L.detail ? Math.sin(3 * t) * .0015 : 0), capTop: undefined, capBot: undefined }), 0, 0, 0);
    if (L.detail) for (let j = 0; j < pick(s, 2, 3, 4); j++) {
      const y = WRIST + .02 + j * .028, a = side * .1;
      s.paint(o.lace, fa, 'leather').add(new T.BoxGeometry(.05, .0035, .0035), x + Math.sin(a) * R * 1.07, y + .013, Math.cos(a) * R * 1.07, 1, 1, 1, 0, a * 0 + side * -.3, .5 * (j % 2 ? 1 : -1));
    }
    if (side > 0) { for (let j = 0; j < pick(s, 8, 10, 12); j++) { const a = j / pick(s, 8, 10, 12) * TAU; s.paint(o.beads, fa, 'metal').add(new T.OctahedronGeometry(1, 0), x + Math.sin(a) * R * .9, WRIST - .004, Math.cos(a) * R * .9, .0062, .0062, .0062); } }
    else s.paint(o.bangle, fa, 'metal').add(new T.TorusGeometry(R * .9, .0048, 4, pick(s, 8, 12, 16)), x, WRIST - .004, 0, 1, 1, 1, PI / 2, 0, 0);
  }
}

// ───────── headwear ─────────

export type HatStyle = 'tricorn' | 'bicorne' | 'flat-cap' | 'wide-straw' | 'kerchief' | 'none';
export interface HatOpts {
  style: HatStyle; colour: string; band: string; edge?: string;
  /** Seat height of the band and crown height. */
  seat?: number; crown?: number;
  /** Cocked hats: brim shape overrides (reach, lift, droop, sharp, ...) and the crown top radius factor (1 = as wide as the wall: a flat top). */
  brim?: Partial<BrimOpts>; crownTop?: number;
  /** Add the pin / clasp (returns its position via `pin`). */
  pin?: boolean; pinColour?: string;
  /** Called with the brass pin position (root space) so a caller can hang a feather on it. */
  onPin?: (p: V3) => void;
  put: (g: T.BufferGeometry, colour: string, surface?: 'cloth' | 'leather' | 'metal') => void;
}

/** Cocked / brimmed hats seated on the frozen head envelope (root space; the Sculpt bone is set by `put`). */
export function hat(s: Sculpt, e: Env, o: HatOpts): void {
  if (o.style === 'none') return;
  const L = lod(s), nu = pick(s, 16, 30, 44), seat0 = o.seat ?? 1.955, crownH = o.crown ?? .105;
  const R = (az: number) => faceR(e, az, seat0) + .024;
  if (o.style === 'tricorn' || o.style === 'bicorne') {
    const corners = o.style === 'tricorn' ? 3 : 2;
    const brim: BrimOpts = { crown: .0, reach: .235, fold: .0, lift: .06, droop: .012, corners, phase: 0, ...o.brim };
    const yAt = (az: number) => seat0 + .008 * Math.cos(az);                      // sits a little lower at the front
    const edge = (az: number) => { const b = tricornBrim(az, { ...brim, crown: R(az) + .03, fold: R(az) + .045 }); return b; };
    // Rows (underside seat -> rim, rim edge, top rim -> crown base) then the crown wall and top.
    const nb = pick(s, 1, 2, 3);
    const rows: { k: 'brim' | 'crown'; a: number; b: number }[] = [];
    for (let j = 0; j <= nb; j++) rows.push({ k: 'brim', a: j / nb, b: -1 });
    rows.push({ k: 'brim', a: 1.0, b: 0 });
    for (let j = nb; j >= 0; j--) rows.push({ k: 'brim', a: j / nb, b: 1 });
    const cw = (az: number) => R(az) + .008;
    for (const [w, h] of [[1, .035], [.995, .075], [.96, crownH - .008], [o.crownTop ?? .78, crownH]] as const) rows.push({ k: 'crown', a: w, b: h });
    const point = (az: number, r: { k: 'brim' | 'crown'; a: number; b: number }): V3 => {
      const y0 = yAt(az), eg = edge(az), th = .005;
      if (r.k === 'crown') {
        const rr = cw(az) * r.a * (1 + .02 * Math.sin(az * 3));
        return [Math.sin(az) * rr, y0 + r.b + .012, Math.cos(az) * rr];
      }
      const seat = R(az) - (r.b < 0 ? .002 : -.004);
      const rad = lerp(seat, eg.radius + (r.b === 0 ? .004 : 0), r.a);
      // Brim rises toward the folded sides: lift follows the radius so it curls like a real turned brim.
      const rise = eg.lift * Math.pow(r.a, 1.5) + .006 * Math.sin(az * 5 + r.a * 2) * r.a;
      const dy = r.b === 0 ? 0 : (r.b < 0 ? -th : th);
      return [Math.sin(az) * rad, y0 + rise + dy + (r.b === 0 ? .001 : 0), Math.cos(az) * rad];
    };
    const g = gridGeo(nu, rows.length, (u, _v, _i, j) => point(u * TAU, rows[j]), { wrapU: true, poleEnd: [0, seat0 + crownH + .014, -.003] });
    o.put(g, o.colour, 'leather');
    // Rolled edge: a thin tube just outside the brim rim (worn lighter leather).
    const rim: V3[] = [];
    const nr = pick(s, 18, 30, 44);
    for (let i = 0; i <= nr; i++) rim.push(point(i / nr * TAU, { k: 'brim', a: 1, b: 0 }));
    o.put(lockGeo(rim, { w: .0065, th: 1, seg: rim.length - 1, rad: pick(s, 3, 3, 4), root: 1, tip: 1, full: .1, out: (p) => [p[0], 0, p[2]] }), o.edge ?? shade(o.colour, 1.35), 'leather');
    // Stitched band round the crown base, with a small brass pin on the front-left fold.
    o.put(latheGeo([[1, .01], [1.02, .014], [1.02, .042], [1, .046]], nu, { warp: (az, r, y) => [cw(az) * r * 1.005, yAt(az) + y] }), o.band, 'cloth');
    if (o.pin !== false && !L.low) {
      const az = o.style === 'tricorn' ? .52 : 1.0, p = point(az, { k: 'crown', a: 1.03, b: .05 });
      const nrm = norm3([Math.sin(az), 0, Math.cos(az)]);
      o.put(new T.CylinderGeometry(.0105, .0105, .007, 8).rotateX(PI / 2).rotateY(az).translate(p[0] + nrm[0] * .004, p[1], p[2] + nrm[2] * .004), o.pinColour ?? PAL.brass, 'metal');
      o.put(new T.CylinderGeometry(.0028, .0028, .05, 4).rotateZ(PI / 2 - .3).translate(p[0] + nrm[0] * .006, p[1] + .005, p[2] + nrm[2] * .006), o.pinColour ?? PAL.brass, 'metal');
      o.onPin?.([p[0] + nrm[0] * .008, p[1] + .004, p[2] + nrm[2] * .008]);
    }
    return;
  }
  if (o.style === 'flat-cap') {
    const yAt = () => seat0 - .01;
    o.put(latheGeo([[.0, .0], [.55, .0], [.9, .0], [1, .012], [.96, .03], [.85, .045], [.3, .05]], nu, { pole: false, warp: (az, r, y, k) => [(R(az) + .015) * r * (k > 1 ? 1.06 : 1), yAt() + y] }), o.colour, 'cloth');
    return;
  }
  if (o.style === 'wide-straw') {
    const rad = .30, crown = .12;
    o.put(latheGeo([[R(0), -.004], [.7 * rad, -.01], [rad, -.02], [rad * 1.01, -.012], [.7 * rad, .0], [R(0) + .01, .006], [R(0) + .012, crown * .5], [R(0) - .004, crown], [0, crown + .005]], nu, { pole: true, warp: (_a, r, y) => [r, seat0 + y] }), o.colour, 'cloth');
    return;
  }
  if (o.style === 'kerchief') {
    o.put(bandGeo(e, { y: (az) => 1.93 + .02 * (1 - Math.cos(az)) / 2, gap: () => .004, h: .02, t: .008, nu: pick(s, 12, 22, 30), rad: 5 }), o.colour, 'cloth');
    const kn = skullAtY(e, PI, 1.95, .035);
    for (const side of [-1, 1]) o.put(lockGeo([kn, add3(kn, [side * .02, -.05, -.04]), add3(kn, [side * .03, -.12, -.05])], { w: .016, th: .3, seg: 5, rad: 4, root: .8, tip: .3, full: .3, out: () => [0, 0, -1] }), o.band, 'cloth');
  }
  void skullN;
}

/** Feather / pin accessory: a curved dark quill with barbs (a lock) rooted at `root` pointing along `dir`. */
export function feather(s: Sculpt, bone: number, root: V3, dir: V3, len: number, colour: string, quill: string): void {
  const L = lod(s), n = pick(s, 4, 6, 8);
  const d = norm3(dir), pts: V3[] = [];
  for (let i = 0; i <= n; i++) { const t = i / n; pts.push([root[0] + d[0] * len * t, root[1] + d[1] * len * t - .045 * t * t, root[2] + d[2] * len * t - .02 * t * t]); }
  s.paint(colour, bone, 'cloth').add(lockGeo(pts, { w: .017, th: .18, seg: n, rad: 4, root: .3, tip: 0, full: .45, pow: 1.1, out: () => [1, 0, 0] }), 0, 0, 0);
  if (L.detail) s.paint(quill, bone, 'cloth').line(pts, .0016);
}

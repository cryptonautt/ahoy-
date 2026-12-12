// Garment builders for the archetype NPC wardrobe (npc-outfits.ts -> npc-body.ts), the counterpart of garments.ts's captain
// pieces: sleeves and bare arms, trousers / rolled / shorts, footwear, closed bodices, split skirts and robes (on the skirt
// bones, so legs can swing), aprons, tabards, shoulder drapes (shawl, mantle, blanket, oilskin), sashes, braces, patches and the small
// belt / bag / key / tool / symbol accessories. Everything is painted on the 19 original bones (B.hips ... B.skR) only; the
// secondary bones belong to the sea captain. Pure geometry from the Sculpt kit: deterministic, no Math.random.
import * as T from 'three';
import { B, Y, LEN, type BuildDims } from './rig';
import type { Sculpt } from './sculpt';
import { clothSheet, ellRings, foldLathe, hash, smooth, tatter, zoneYs, type Fold, type V3 } from './cloth-geo';
import { ELBOW, WRIST, blob, button, lod, pick, ridge, shade } from './garments';
import { torsoProfile } from './garments';
import { ss } from './hair-geo';

const TAU = Math.PI * 2, PI = Math.PI;
const mixc = (a: string, b: string, t: number) => new T.Color(a).lerp(new T.Color(b), t).getStyle();

// ───────── arms ─────────

export type ArmKind = 'long' | 'rolled' | 'short' | 'none' | 'wide';
export interface ArmOpts { kind: ArmKind; colour: string; light: string; skin: string; ragged?: boolean; bulk?: number }

/** Both arms: cloth sleeves (long / wide / short / rolled-up) over skin arms, down to the wrist. */
export function arms(s: Sculpt, d: BuildDims, o: ArmOpts): void {
  const L = lod(s), lseg = s.low ? 7 : s.seg, n = pick(s, 4, 5, 6);
  for (const side of [-1, 1] as const) {
    const x = side * d.sh, ua = side > 0 ? B.uaL : B.uaR, fa = side > 0 ? B.faL : B.faR;
    const R = d.arm * (o.bulk ?? 1.12), sk = d.arm;
    const crook = (t: number) => .4 + .6 * (.5 + .5 * Math.cos(t));
    const fold = (k: number): Fold => (t, y) => L.detail ? Math.sin((y - ELBOW) / .05 * TAU + 1.6 * Math.sin(t) * side) * .0045 * k * crook(t) * smooth(ELBOW - .1, ELBOW + .03, y) * (1 - smooth(ELBOW + .08, ELBOW + .16, y)) : 0;
    const armRings = (y0: number, y1: number, r: (y: number) => number) => zoneYs(y0, y1, n).map(y => ({ x, y, r: r(y), rz: r(y) * .95 }));
    const shoulderR = (y: number) => y > 1.45 ? sk * (1 - .12 * ss(1.45, 1.57, y)) : sk;
    // Skin arm where the cloth stops.
    const skinFrom = o.kind === 'none' ? 1.57 : o.kind === 'short' ? ELBOW + .13 : o.kind === 'rolled' ? ELBOW - .08 : -1;
    const foreR = (y: number) => sk * (.98 - .24 * smooth(ELBOW, WRIST, y)) * (y > ELBOW ? 1 : 1);
    if (skinFrom > 0) {
      const y0 = skinFrom, bound = (y: number) => y >= ELBOW ? ua : fa;
      void bound;
      if (y0 > ELBOW + .02) s.paint(o.skin, ua, 'skin').add(foldLathe(armRings(y0, ELBOW + .03, y => shoulderR(y) * .98), lseg, { capTop: o.kind === 'none' ? 0 : undefined }), 0, 0, 0);
      s.paint(o.skin, fa, 'skin').add(foldLathe(armRings(Math.min(y0, ELBOW + .04), WRIST + .02, foreR), lseg, {}), 0, 0, 0);
    }
    if (o.kind === 'none') continue;
    const cl = o.ragged ? shade(o.colour, .92) : o.colour;
    // Upper sleeve: shoulder to the elbow (or the sleeve end).
    const upEnd = o.kind === 'short' ? ELBOW + .11 : ELBOW - .03;
    s.paint(cl, ua, 'cloth').add(foldLathe(ellRings([{ x, cy: 1.38, rx: R, ry: .2, rz: R * .98 }], 1.57, upEnd, zoneYs(1.57, upEnd, n)), lseg, { fold: fold(1), capTop: 0, thick: undefined }), 0, 0, 0);
    if (o.kind === 'short') {
      s.paint(o.light, ua, 'cloth').add(foldLathe([{ x, y: upEnd + .012, r: R * .98 }, { x, y: upEnd - .012, r: R * 1.0 }], lseg, { thick: .005 }), 0, 0, 0);
      continue;
    }
    if (o.kind === 'wide') {
      // Long hanging bell sleeve: opens from the elbow to well past the wrist.
      const bell = (y: number) => R * (1 + .36 * smooth(ELBOW + .02, WRIST - .02, y));
      const ys = zoneYs(ELBOW + .05, WRIST - .06, n + 2);
      s.paint(cl, fa, 'cloth').add(foldLathe(ys.map(y => ({ x, y, r: bell(y), rz: bell(y) * .92 })), lseg, { fold: (t, y) => L.detail ? Math.sin(4 * t + y * 20) * .006 * smooth(ELBOW, WRIST, y) : 0, thick: L.hi ? .005 : undefined }), 0, 0, 0);
      s.paint(o.light, fa, 'cloth').add(foldLathe([{ x, y: WRIST - .035, r: bell(WRIST - .035) * 1.01, rz: bell(WRIST - .035) * .93 }, { x, y: WRIST - .065, r: bell(WRIST - .065), rz: bell(WRIST - .065) * .92 }], lseg, { thick: .006 }), 0, 0, 0);
      continue;
    }
    const yEnd = o.kind === 'rolled' ? ELBOW - .075 : WRIST + .035;
    const fr = (y: number) => R * (.98 - .2 * smooth(ELBOW, WRIST, y));
    const bunch: Fold = (t, y) => o.kind === 'rolled' && L.detail ? Math.sin((y - ELBOW) / .03 * TAU + 2 * Math.sin(t + side)) * .004 : 0;
    s.paint(cl, fa, 'cloth').add(foldLathe(zoneYs(ELBOW + .06, yEnd, n).map(y => ({ x, y, r: fr(y) + (o.kind === 'rolled' ? .006 : 0), rz: fr(y) * .96 })), lseg, { fold: bunch, thick: L.hi ? .005 : undefined }), 0, 0, 0);
    if (o.kind === 'rolled') s.paint(o.light, fa, 'cloth').add(foldLathe([{ x, y: yEnd + .028, r: R * 1.02 }, { x, y: yEnd + .008, r: R * 1.12 }, { x, y: yEnd - .02, r: R * 1.08 }], lseg, { thick: .006 }), 0, 0, 0);
    else if (L.detail) s.paint(o.light, fa, 'cloth').add(new T.TorusGeometry(fr(WRIST + .04) * 1.03, .006, 3, pick(s, 8, 10, 12)), x, WRIST + .045, 0, 1, 1, 1, PI / 2, 0, 0);
  }
}

// ───────── trunk ─────────

/** Closed upper body garment (smock, tunic, dress, robe, blouse): a lathe over the trunk profile from the neck to `bottom`. */
export function bodice(s: Sculpt, d: BuildDims, o: { colour: string; light: string; bottom?: number; cinch?: number; collar?: boolean; ragged?: boolean }): void {
  const L = lod(s), lseg = s.low ? 7 : s.seg, bottom = o.bottom ?? 1.0;
  const ring = (y: number) => {
    const t = torsoProfile(d, Math.max(y, 1.0)), k = 1.045 + .02 * ss(1.2, 1.0, y), c = 1 - (o.cinch ?? 0) * Math.exp(-(((y - 1.1) / .08) ** 2));
    return { y, r: Math.max(t.rx * k + .006, .088) * c, rz: Math.max(t.rz * k + .006, .084) * c };
  };
  const fold: Fold = (t, y) => L.detail ? Math.sin(5 * t + y * 24) * .003 * smooth(1.35, 1.1, y) * (.5 + .5 * Math.cos(t - PI)) : 0;
  const cut = 1.3;
  const top = zoneYs(1.625, cut, pick(s, 4, 5, 6)).map(ring), low = zoneYs(cut, bottom, pick(s, 3, 4, 5)).map(ring);
  s.paint(o.colour, B.chest, 'cloth').add(foldLathe(top, lseg, { fold, capTop: undefined }), 0, 0, 0);
  s.paint(o.colour, B.spine, 'cloth').add(foldLathe(low, lseg, { fold }), 0, 0, 0);
  if (o.collar !== false) s.paint(o.light, B.chest, 'cloth').add(foldLathe([{ y: 1.64, r: .086, rz: .08 }, { y: 1.622, r: .1, rz: .094 }, { y: 1.6, r: .105, rz: .098 }], lseg, { thick: .005 }), 0, 0, 0);
}

/**
 * Skirt, dress tail or robe hem in two halves on the skirt bones (B.skL / B.skR follow the thighs part-way), from the waist to
 * `hem`, flaring by `flare`, with pleat-like folds, an optional trim band and a torn hem when `ragged`.
 */
export function skirtHalves(s: Sculpt, d: BuildDims, o: { colour: string; trim?: string; hem: number; flare: number; ragged?: boolean; top?: number; seed?: number; fold?: number; gap?: number }): void {
  const L = lod(s), nu = pick(s, 5, 8, 12), nv = pick(s, 3, 4, 6), y0 = o.top ?? 1.02, thick = L.hi ? .005 : 0;
  const hipX = Math.max(d.ww * 1.1, d.hw + d.leg * 1.15) + .02, hipZ = Math.max(d.wd * 1.14, d.leg * 1.5) + .012;
  const gap = o.gap ?? .1;      // half-angle of the front opening (rad): long robes close it almost completely
  for (const side of [-1, 1] as const) {
    const bone = side > 0 ? B.skL : B.skR;
    const surf = (u: number, v: number, lift = 0): V3 => {
      const a = side * (gap + u * (PI - gap)), tt = ss(0, .45, v), e = Math.pow(v, 1.15);
      const waistX = d.ww * 1.1 + .014, waistZ = d.wd * 1.12 + .014;
      const rx = (waistX + (hipX - waistX) * tt) + o.flare * e + lift, rz = (waistZ + (hipZ - waistZ) * tt) + o.flare * .85 * e + lift;
      const aa = Math.abs(a), f = (o.fold ?? 1) * (.006 + .022 * e) * Math.sin(7 * aa + (o.seed ?? 0)) * ss(.2, .6, aa) * ss(PI, PI - .3, aa) * (L.detail ? 1 : .5);
      const hemY = o.hem + (o.ragged ? .05 * (1 - tatter(u, 6, o.seed ?? 3)) : .012 * Math.sin(aa * 3));
      const y = y0 + (hemY - y0) * v;
      return [Math.sin(a) * (rx + f), y, Math.cos(a) * (rz + f)];
    };
    const split = o.trim ? .93 : 1;
    s.paint(o.colour, bone, 'cloth').add(clothSheet((u, v) => surf(u, v * split), nu, nv, { thick, rims: { u0: true, u1: true, hem: !o.trim, top: false } }), 0, 0, 0);
    if (o.trim) s.paint(o.trim, bone, 'cloth').add(clothSheet((u, v) => surf(u, split + (1 - split) * v, .003), nu, 1, { thick: thick + .001, rims: { hem: true, u0: true, u1: true } }), 0, 0, 0);
  }
}

/** Front or back panel from `y0` to `y1` (bib / apron / tabard): a bound upper part on the trunk bones and two lower halves on the skirt bones. */
export function panel(s: Sculpt, d: BuildDims, o: { face: 1 | -1; y0: number; y1: number; w0: number; w1: number; colour: string; trim?: string; ragged?: boolean; seed?: number }): void {
  const L = lod(s), thick = L.hi ? .004 : 0, nu = pick(s, 3, 4, 6), nv = pick(s, 2, 3, 4);
  const hipX = Math.max(d.ww * 1.1, d.hw + d.leg * 1.15) + .02, hipZ = Math.max(d.wd * 1.14, d.leg * 1.5) + .012;
  const zAt = (x: number, y: number): number => {
    if (y >= 1.0) { const t = torsoProfile(d, y), q = Math.max(0, 1 - (x / (t.rx + 1e-6)) ** 2); return Math.sqrt(q) * (t.rz * 1.1 + .012) + .012; }
    const t = ss(1.0, .75, y), rz = d.wd * 1.14 + .014 + (hipZ - d.wd * 1.14 - .014) * t, rx = d.ww * 1.1 + .014 + (hipX - d.ww * 1.1 - .014) * t;
    return Math.sqrt(Math.max(0, 1 - (x / (rx + 1e-6)) ** 2)) * rz + .014 + .05 * ss(.9, .4, y);
  };
  const wAt = (y: number) => o.w0 + (o.w1 - o.w0) * ss(o.y0, o.y1, y);
  /** Part of the panel between heights ya (top) and yb, across lateral fractions qa..qb of the half width at that height. */
  const part = (ya: number, yb: number, qa: number, qb: number, bone: number, ragged: boolean) => {
    if (yb >= ya - .01) return;
    s.paint(o.colour, bone, 'cloth').add(clothSheet((u, v) => {
      const y = ya + (yb - ya) * v, x = (qa + (qb - qa) * u) * wAt(y);
      const hem = ragged ? .03 * (1 - tatter(u, 4, o.seed ?? 5)) * v : 0;
      return [x, y - hem, o.face * zAt(x, y)];
    }, nu, nv, { thick, out: () => [0, 0, o.face], rims: { hem: true, u0: true, u1: true } }), 0, 0, 0);
  };
  // Upper part (bib to the waist) bound to the chest / spine; lower halves on the skirt bones (left half is +x).
  if (o.y0 > 1.0) part(o.y0, 1.0, -1, 1, o.y0 > 1.3 ? B.chest : B.spine, false);
  const top = Math.min(o.y0, 1.0);
  part(top, o.y1, 0, 1, B.skL, !!o.ragged);
  part(top, o.y1, 0, -1, B.skR, !!o.ragged);
  if (o.trim) for (const side of [-1, 1]) s.paint(o.trim, side > 0 ? B.skL : B.skR, 'cloth').add(clothSheet((u, v) => { const px = side * o.w1 * u; return [px, o.y1 + .035 - .035 * v, o.face * zAt(px, o.y1) + .003]; }, nu, 1, { out: () => [0, 0, o.face] }), 0, 0, 0);
}

/**
 * Shoulder drape (shawl, mantle, blanket, oilskin cloak): a shell round the shoulders open at the front, with a hem that
 * dips at the back; the top part is bound to the chest, the middle to the spine and the long part to the skirt bones.
 */
export function drape(s: Sculpt, d: BuildDims, o: { colour: string; trim?: string; hemFront: number; hemBack: number; open: number; spread: number; ragged?: boolean; seed?: number; thick?: boolean }): void {
  const L = lod(s), nu = pick(s, 8, 14, 20), thick = L.hi || o.thick ? .006 : 0;
  const top = 1.62;
  const surfA = (a: number, v: number): V3 => {
    const aa = Math.abs(a), hem = o.hemFront + (o.hemBack - o.hemFront) * Math.pow(aa / PI, 1.3) - (o.ragged ? .05 * (1 - tatter(aa / PI, 7, o.seed ?? 2)) : 0);
    const y = top + (hem - top) * v;
    const t = torsoProfile(d, Math.max(y, 1.0)), below = ss(1.0, .6, y);
    const hipX = Math.max(d.ww * 1.1, d.hw + d.leg * 1.1) + .02, hipZ = Math.max(d.wd * 1.14, d.leg * 1.4) + .012;
    const bx = y >= 1.0 ? t.rx * 1.12 + .012 : lerp(t.rx * 1.12 + .012, hipX, ss(1.0, .85, y)), bz = y >= 1.0 ? t.rz * 1.16 + .012 : lerp(t.rz * 1.16 + .012, hipZ, ss(1.0, .85, y));
    const sp = o.spread * (smooth(.0, .7, v) * (1 + .2 * Math.sin(aa * 2))) * (.6 + .4 * Math.sin(aa)), e = Math.pow(v, 1.2);
    const f = (L.detail ? .007 * Math.sin(6 * aa + v * 5 + (o.seed ?? 0)) : 0) * smooth(0, .4, v);
    void below;
    const rx = Math.max(bx, .1) + sp + .02 * e + f, rz = Math.max(bz, .09) + sp * .9 + .016 * e + f;
    return [Math.sin(a) * rx, y, Math.cos(a) * rz];
  };
  const bands: [number, number, number, boolean][] = [[0, .3, B.chest, true], [.3, .56, B.spine, false], [.56, 1, 0, false]];
  for (const [v0, v1, bone, first] of bands) {
    const lowBone = bone === 0;
    for (const side of lowBone ? [-1, 1] : [0]) {
      const nv = pick(s, 2, 3, 4);
      const f = (u: number, v: number): V3 => {
        const vv = v0 + (v1 - v0) * v;
        const a = lowBone ? side * (o.open + u * (PI - o.open)) : o.open + u * (TAU - 2 * o.open);
        return surfA(a, vv);
      };
      s.paint(o.colour, lowBone ? (side > 0 ? B.skL : B.skR) : bone, 'cloth').add(clothSheet(f, lowBone ? Math.ceil(nu / 2) : nu, nv, { thick, rims: { u0: true, u1: true, hem: v1 === 1, top: first } }), 0, 0, 0);
    }
  }
  if (o.trim && L.detail) for (const side of [-1, 1]) ridge(s, Array.from({ length: pick(s, 5, 8, 10) }, (_, i): V3 => { const v = i / (pick(s, 5, 8, 10) - 1) * .96; const p = surfA(side * (o.open + .01), v); return [p[0] * 1.004, p[1], p[2] * 1.004 + .004]; }), .0035, o.trim, B.chest);
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// ───────── legs and feet ─────────

export type TrouserKind = 'trousers' | 'rolled' | 'shorts';
/** Straight trousers (to the ankle or tucked into boots), rolled-up trousers (turned up below the knee) or shorts, with skin below. */
export function trousers(s: Sculpt, d: BuildDims, o: { kind: TrouserKind; colour: string; skin: string; tuck?: boolean; ragged?: boolean; light?: string; seed?: number }): void {
  const L = lod(s), lseg = s.low ? 7 : s.seg, n = pick(s, 4, 5, 6);
  const hem = o.kind === 'shorts' ? .72 : o.kind === 'rolled' ? .36 : o.tuck ? .5 : .125;
  const knee = .5;
  for (const side of [-1, 1] as const) {
    const x = side * d.hw, th = side > 0 ? B.thL : B.thR, sh = side > 0 ? B.shL : B.shR;
    const rad = (y: number) => d.leg * (y > knee ? 1.12 + .42 * smooth(.75, 1.04, y) : 1.12 - .12 * smooth(knee, .2, y) + (o.tuck ? .06 * smooth(.62, .5, y) : 0));
    const crease: Fold = (t, y) => L.detail ? (Math.sin(y / .05 * TAU + 2 * t * side) * .0055 * smooth(.9, .6, y) * smooth(.4, .55, y) + Math.sin(3 * t + side + (o.seed ?? 0)) * .004 * smooth(.5, 1.0, y)) : 0;
    const cut = o.ragged ? 0 : 0;
    void cut;
    const ring = (y: number) => ({ x, y, r: rad(y), rz: rad(y) * 1.04 });
    if (hem < knee) {
      s.paint(o.colour, sh, 'cloth').add(foldLathe(zoneYs(knee + .01, hem, pick(s, 3, 4, 5)).map(ring), lseg, { fold: crease }), 0, 0, 0);
    }
    const thighBot = Math.max(hem, knee);
    s.paint(o.colour, th, 'cloth').add(foldLathe(zoneYs(1.04, thighBot, n).map(ring), lseg, { fold: crease }), 0, 0, 0);
    if (hem > knee) {
      // Shorts / rolled trousers end above or below the knee: bare skin from there to the ankle.
      const sr = (y: number) => d.leg * (y > knee ? .98 : .88 - .26 * smooth(knee, .13, y));
      if (o.kind === 'shorts') s.paint(o.skin, th, 'skin').add(foldLathe(zoneYs(hem + .01, knee, 3).map(y => ({ x, y, r: sr(y), rz: sr(y) * .98 })), lseg, {}), 0, 0, 0);
    }
    if (hem > .13 && o.kind !== 'shorts' || o.kind === 'shorts') {
      const y0 = o.kind === 'shorts' ? knee + .005 : Math.min(hem + .01, .62);
      s.paint(o.skin, sh, 'skin').add(foldLathe(zoneYs(y0, .1, pick(s, 4, 5, 6)).map(y => ({ x, y, r: d.leg * (.9 - .3 * smooth(knee, .13, y)), rz: d.leg * (.86 - .28 * smooth(knee, .13, y)) })), lseg, { fold: (t, y) => L.hi ? .0016 * Math.sin(4 * t + 3) * smooth(.4, .3, y) : 0 }), 0, 0, 0);
    }
    if (hem > .13 && o.kind === 'rolled') {
      // Turned-up cuff band.
      s.paint(o.light ?? shade(o.colour, 1.2), sh, 'cloth').add(foldLathe([{ x, y: hem + .035, r: rad(hem) * 1.0 }, { x, y: hem + .012, r: rad(hem) * 1.14 }, { x, y: hem - .02, r: rad(hem) * 1.1 }], lseg, { thick: .006 }), 0, 0, 0);
    } else if (o.kind === 'trousers' && !o.tuck && L.detail) {
      s.paint(shade(o.colour, .85), sh, 'cloth').add(foldLathe([{ x, y: hem + .01, r: rad(hem) * 1.0 }, { x, y: hem - .012, r: rad(hem) * 1.04 }], lseg, { thick: .005 }), 0, 0, 0);
    }
  }
  blob(s.paint(o.colour, B.hips, 'cloth'), 0, .93, 0, d.ww * 1.1, .16, d.wd * 1.05);
}

/** Bare, hosed or robed legs: skin lathes for the whole leg (hidden under skirts and robes). */
export function bareLegs(s: Sculpt, d: BuildDims, o: { skin: string; hose?: string }): void {
  const lseg = s.low ? 7 : s.seg;
  for (const side of [-1, 1] as const) {
    const x = side * d.hw, th = side > 0 ? B.thL : B.thR, sh = side > 0 ? B.shL : B.shR;
    const r = (y: number) => d.leg * (y > .5 ? 1.0 + .2 * smooth(.75, 1.0, y) : .9 - .3 * smooth(.5, .13, y));
    const col = o.hose ?? o.skin, sf = o.hose ? 'cloth' : 'skin';
    s.paint(col, th, sf).add(foldLathe(zoneYs(1.0, .5, pick(s, 3, 3, 4)).map(y => ({ x, y, r: r(y), rz: r(y) * .98 })), lseg, {}), 0, 0, 0);
    s.paint(col, sh, sf).add(foldLathe(zoneYs(.51, .1, pick(s, 4, 5, 6)).map(y => ({ x, y, r: r(y), rz: r(y) * .92 })), lseg, {}), 0, 0, 0);
  }
  blob(s.paint(o.hose ?? o.skin, B.hips, o.hose ? 'cloth' : 'skin'), 0, .93, 0, d.ww * 1.05, .15, d.wd * 1.0);
}

export type FeetKind = 'shoes' | 'sandals' | 'bare' | 'wraps';
/** Feet: low leather shoes with a buckle, sandals with straps, bare feet with toes, or rag-wrapped feet. (Boots: garments.boots.) */
export function feet(s: Sculpt, d: BuildDims, o: { kind: FeetKind; colour: string; skin: string; sole?: string; light?: string }): void {
  const L = lod(s), lseg = s.low ? 7 : s.seg;
  const sole = o.sole ?? '#241a14';
  for (const side of [-1, 1] as const) {
    const x = side * d.hw, sh = side > 0 ? B.shL : B.shR, ft = side > 0 ? B.ftL : B.ftR;
    if (o.kind === 'shoes') {
      s.paint(o.colour, sh, 'leather').add(foldLathe([{ x, y: .185, r: d.leg * .94, rz: d.leg * .9 }, { x, y: .15, r: d.leg * 1.0, rz: d.leg * .96 }, { x, y: .105, r: d.leg * 1.04, rz: d.leg * 1.0 }], lseg, { thick: .004 }), 0, 0, 0);
      blob(s.paint(o.colour, ft, 'leather'), x, .088, .062, d.leg * 1.04, .075, .165);
      blob(s.paint(sole, ft, 'leather'), x, .03, .064, d.leg * 1.1, .03, .178);
      s.paint(sole, ft, 'leather').box(x, .04, -.048, d.leg * 1.4, .05, .055);
      if (L.detail) { s.paint('#b0a58a', ft, 'metal').add(new T.BoxGeometry(.034, .026, .006), x, .118, .1, 1, 1, 1, -.5, 0, 0); s.paint(shade(o.colour, .8), ft, 'leather').add(new T.BoxGeometry(.05, .012, .008), x, .125, .092, 1, 1, 1, -.5, 0, 0); }
      continue;
    }
    // Skin foot for the rest.
    const skin = o.kind === 'wraps' ? o.colour : o.skin, sf = o.kind === 'wraps' ? 'cloth' : 'skin';
    blob(s.paint(skin, ft, sf), x, .075, .066, d.leg * .94, .066, .158);
    blob(s.paint(skin, ft, sf), x, .08, -.02, d.leg * .8, .06, .08);
    if (o.kind === 'bare' && L.detail) for (let k = 0; k < pick(s, 0, 3, 5); k++) blob(s.paint(mixc(o.skin, '#d8a58a', .2), ft, 'skin'), x + (k - 2) * d.leg * .3 * (side > 0 ? 1 : 1), .05, .222 - Math.abs(k - 1.6) * .006, .0125, .0105, .015);
    if (o.kind === 'sandals') {
      s.paint(sole, ft, 'leather').add(new T.BoxGeometry(d.leg * 2.0, .012, .34), x, .012, .06, 1, 1, 1, 0, 0, 0);
      for (const [y, z, w] of [[.1, .115, .52], [.07, .005, .32]] as const) s.paint(o.colour, ft, 'leather').add(new T.TorusGeometry(d.leg * w * 1.45, .0075, 3, pick(s, 6, 8, 10)), x, y, z, 1, .7, 1, PI / 2 + (z > .05 ? -.5 : 0), 0, 0);
    }
    if (o.kind === 'wraps') for (const y of [.14, .11, .08, .22, .3]) s.paint(shade(o.colour, y > .2 ? .85 : 1), sh, 'cloth').add(new T.TorusGeometry(d.leg * (y > .12 ? .78 : .86) + .005, .0085, 3, pick(s, 6, 8, 10)), x, y, y < .12 ? .03 : 0, 1, 1, .9, PI / 2, 0, 0);
  }
  void LEN; void Y;
}

// ───────── belts, sashes, braces ─────────

/** Plain waist belt: leather with a buckle, or a rope belt with a knot and hanging end. */
export function plainBelt(s: Sculpt, d: BuildDims, o: { colour: string; buckle: string; rope?: boolean; width?: number }): void {
  const L = lod(s), rx = d.ww * 1.1 + .01, rz = d.wd * 1.12 + .01, w = o.width ?? 1;
  s.paint(o.colour, B.hips, o.rope ? 'cloth' : 'leather').add(foldLathe([{ y: 1.0 + .01 * w, r: rx, rz }, { y: .96 - .02 * w, r: rx + .004, rz: rz + .004 }], s.low ? 7 : s.seg, { thick: .006 }), 0, 0, 0);
  if (o.rope) {
    blob(s.paint(shade(o.colour, .9), B.hips, 'cloth'), d.ww * .55, .975, rz + .012, .02, .022, .016);
    s.paint(o.colour, B.skL, 'cloth').line([[d.ww * .55, .965, rz + .016], [d.ww * .62, .88, rz + .02], [d.ww * .64, .8, rz + .012]], .0085);
    return;
  }
  s.paint(o.buckle, B.hips, 'metal').add(new T.TorusGeometry(.024, .005, 3, 8), 0, .975, rz + .008, 1.2, 1, 1, 0, 0, 0);
  void L;
}

/** Wide sash round the waist with a knot at the left hip and two hanging tails. */
export function sash(s: Sculpt, d: BuildDims, o: { colour: string; trim?: string }): void {
  const L = lod(s), rx = d.ww * 1.1 + .02, rz = d.wd * 1.12 + .02;
  s.paint(o.colour, B.hips, 'cloth').add(foldLathe([{ y: 1.07, r: rx, rz }, { y: 1.02, r: rx + .006, rz: rz + .006 }, { y: .94, r: rx + .008, rz: rz + .008 }, { y: .9, r: rx }], s.low ? 7 : s.seg, { thick: .006, fold: (t, y) => L.detail ? Math.sin(9 * t + y * 40) * .0028 : 0 }), 0, 0, 0);
  const kx = d.ww * .62, kz = rz + .01;
  blob(s.paint(shade(o.colour, .88), B.hips, 'cloth'), kx, .98, kz, .03, .03, .02);
  for (const [dx, len, ph] of [[.012, .3, 0], [.032, .24, 1.7]] as const) s.paint(o.trim && ph ? o.trim : shade(o.colour, ph ? .92 : 1), B.skL, 'cloth').add(clothSheet((u, v) => [kx + dx + (u - .5) * .05 + .02 * v * Math.sin(ph + v), .96 - len * v, kz + .005 + .02 * v], 2, pick(s, 2, 3, 4), { thick: .003, out: () => [0, 0, 1], rims: { hem: true } }), 0, 0, 0);
}

/** Braces (suspenders) over the shirt: two straps from the trouser top over the shoulders, front and back. */
export function braces(s: Sculpt, d: BuildDims, o: { colour: string; buckle?: string }): void {
  const L = lod(s);
  for (const side of [-1, 1] as const) for (const face of [1, -1] as const) {
    const x0 = side * (.065 + d.tw * .1), x1 = side * (.07 + d.tw * .08);
    s.paint(o.colour, B.chest, 'cloth').add(clothSheet((u, v) => {
      const y = 1.58 - .58 * v, x = (x0 + (x1 - x0) * v) + (u - .5) * .036, t = torsoProfile(d, Math.max(y, 1.0)), q = Math.max(0, 1 - (x / (t.rx + 1e-6)) ** 2);
      return [x, y, face * (Math.sqrt(q) * (t.rz * 1.045 + .014) + .008)];
    }, 1, pick(s, 4, 5, 6), { out: () => [0, 0, face], rims: { hem: false } }), 0, 0, 0);
    if (L.detail && face === 1) s.paint(o.buckle ?? '#9c9a94', B.chest, 'metal').add(new T.BoxGeometry(.03, .014, .004), x1, 1.33, torsoProfile(d, 1.33).rz * 1.06 + .018, 1, 1, 1, 0, 0, 0);
  }
}

/** Knotted neckerchief: a collar ring with the triangle knot hanging on the chest. */
export function neckerchief(s: Sculpt, d: BuildDims, o: { colour: string }): void {
  const lseg = s.low ? 7 : s.seg;
  s.paint(o.colour, B.chest, 'cloth').add(foldLathe([{ y: 1.64, r: .084, rz: .08 }, { y: 1.6, r: .1, rz: .095 }, { y: 1.575, r: .105, rz: .1 }], lseg, { thick: .004 }), 0, 0, 0);
  s.paint(shade(o.colour, .92), B.chest, 'cloth').add(clothSheet((u, v) => [(u - .5) * .09 * (1 - v), 1.585 - .075 * v, torsoProfile(d, 1.5).rz + .02 + .01 * v], 2, 2, { out: () => [0, 0, 1], thick: .003, rims: { hem: true } }), 0, 0, 0);
}

// ───────── bags, keys, tools, symbols, patches ─────────

/** Two belt pouches (right hip and back) with flaps and studs. */
export function pouches(s: Sculpt, d: BuildDims, o: { colour: string; n?: number }): void {
  const L = lod(s), rz = d.wd * 1.12;
  const one = (x: number, z: number, yaw: number, w: number, h: number) => {
    s.paint(o.colour, B.hips, 'leather').add(new T.BoxGeometry(w, h, .05), x, .9, z, 1, 1, 1, 0, yaw, 0);
    s.paint(shade(o.colour, 1.18), B.hips, 'leather').add(new T.BoxGeometry(w * 1.04, h * .45, .056), x + Math.sin(yaw) * .002, .9 + h * .27, z + Math.cos(yaw) * .002, 1, 1, 1, 0, yaw, 0);
    if (L.detail) s.paint('#a98a43', B.hips, 'metal').add(new T.SphereGeometry(1, 5, 3), x + Math.sin(yaw) * .03, .9 + h * .02, z + Math.cos(yaw) * .03, .007, .007, .005);
  };
  one(-(d.ww * 1.1 + .04), .06, -1.2, .09, .12);
  if ((o.n ?? 2) > 1) one(.06, -(rz + .04), 0, .1, .11);
}

/** Key ring on the left hip with three iron keys. */
export function keys(s: Sculpt, d: BuildDims): void {
  const L = lod(s), x = d.ww * 1.1 + .04, z = .02;
  s.paint('#5a5a5c', B.hips, 'metal').add(new T.TorusGeometry(.022, .004, 3, pick(s, 6, 8, 10)), x, .9, z, 1, 1, 1, 0, PI / 2, 0);
  for (const [dz, len] of [[-.014, .085], [0, .1], [.014, .075]] as const) {
    s.paint('#6a6a6e', B.hips, 'metal').add(new T.BoxGeometry(.008, len, .007), x + .004, .9 - len / 2 - .018, z + dz, 1, 1, 1, 0, 0, 0);
    if (L.detail) s.paint('#6a6a6e', B.hips, 'metal').add(new T.BoxGeometry(.02, .01, .007), x + .004, .9 - len - .018, z + dz, 1, 1, 1, 0, 0, 0);
  }
}

/** Satchel: a cloth strap over the shoulder and a flapped bag at the hip. */
export function satchel(s: Sculpt, d: BuildDims, o: { strap: string; bag: string; herbs?: boolean; right?: boolean }): void {
  const L = lod(s), sgn = o.right ? -1 : 1;
  const run = (face: 1 | -1) => (t: number): V3 => { const y = 1.58 - .62 * t, x = sgn * (-.15 + .36 * t), c = torsoProfile(d, Math.max(y, 1.0)), q = Math.max(0, 1 - (x / (c.rx * 1.1 + 1e-6)) ** 2); return [x, y, face * (Math.sqrt(q) * (c.rz * 1.1 + .016) + .01)]; };
  for (const face of [1, -1] as const) {
    const f = run(face);
    for (const [t0, t1, bn] of [[0, .62, B.chest], [.62, 1, B.spine]] as const)
      s.paint(o.strap, bn, 'leather').add(clothSheet((u, v) => { const t = t0 + (t1 - t0) * v, p = f(t), q = f(Math.min(1, t + .01)), dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1; return [p[0] + (-dy / l) * (u - .5) * .04, p[1] + dx / l * (u - .5) * .04, p[2]]; }, 1, pick(s, 3, 5, 6), { out: () => [0, 0, face], rims: { hem: false } }), 0, 0, 0);
  }
  const bx = sgn * (d.ww * 1.1 + .05), by = .88, bz = .0;
  s.paint(o.bag, B.hips, 'cloth').add(new T.BoxGeometry(.075, .15, .2), bx, by, bz, 1, 1, 1, 0, 0, 0);
  s.paint(shade(o.bag, 1.15), B.hips, 'cloth').add(new T.BoxGeometry(.082, .07, .206), bx + sgn * .002, by + .055, bz, 1, 1, 1, 0, 0, 0);
  if (L.detail) s.paint('#a98a43', B.hips, 'metal').add(new T.BoxGeometry(.01, .026, .02), bx + sgn * .044, by + .02, bz, 1, 1, 1, 0, 0, 0);
  if (o.herbs) for (let k = 0; k < pick(s, 2, 3, 4); k++) {
    const z = -.07 + k * .045, col = ['#5f7a3a', '#7e8c44', '#8a6d3a', '#6a7f4a'][k % 4];
    s.paint('#7a5a3a', B.hips, 'cloth').line([[bx + sgn * .02, by + .07, z], [bx + sgn * .035, by + .15, z + .01]], .0035);
    s.paint(col, B.hips, 'cloth').add(new T.SphereGeometry(1, 5, 3), bx + sgn * .036, by + .17, z + .01, .02, .035, .016);
  }
}

/** Tools at the belt: a hammer in a loop and pliers. */
export function toolBelt(s: Sculpt, d: BuildDims): void {
  const x = -(d.ww * 1.1 + .035), L = lod(s);
  s.paint('#5a3a22', B.hips, 'wood').add(new T.BoxGeometry(.02, .2, .02), x, .84, .03, 1, 1, 1, 0, 0, .08);
  s.paint('#5d5f63', B.hips, 'metal').add(new T.BoxGeometry(.034, .04, .075), x - .002, .95, .03, 1, 1, 1, 0, 0, .08);
  if (L.detail) { s.paint('#5a3a22', B.hips, 'leather').add(new T.BoxGeometry(.04, .02, .04), x, .93, .03, 1, 1, 1, 0, 0, 0); s.paint('#5d5f63', B.hips, 'metal').add(new T.BoxGeometry(.012, .15, .014), x, .86, -.04, 1, 1, 1, 0, 0, -.06); }
}

/** Bar towel hanging over the left shoulder, front and back, with a darker stripe near the ends. */
export function towel(s: Sculpt, d: BuildDims, o: { colour: string; stripe: string }): void {
  const x = d.sh * .5;
  for (const face of [1, -1] as const) {
    const f = (u: number, v: number): V3 => { const y = 1.575 - .3 * v, t = torsoProfile(d, y); return [x + (u - .5) * .1, y, face * (t.rz * 1.1 + .02 + .006 * v)]; };
    s.paint(o.colour, B.chest, 'cloth').add(clothSheet(f, 2, 2, { thick: .003, out: () => [0, 0, face], rims: { hem: true, u0: true, u1: true } }), 0, 0, 0);
    s.paint(o.stripe, B.chest, 'cloth').add(clothSheet((u, v) => { const p = f(u, .86 + .06 * v); return [p[0], p[1], p[2] + face * .002]; }, 2, 1, { out: () => [0, 0, face] }), 0, 0, 0);
  }
  s.paint(o.colour, B.chest, 'cloth').add(new T.BoxGeometry(.1, .022, .1), x, 1.584, 0);
}

/** Wooden holy symbol on a cord: an equal-armed sun-cross inside a ring. */
export function symbol(s: Sculpt, d: BuildDims, o: { wood: string; cord: string }): void {
  const L = lod(s), z = torsoProfile(d, 1.4).rz * 1.05 + .022;
  s.paint(o.cord, B.chest, 'leather').line([[-.058, 1.6, .04], [-.04, 1.5, z * .88], [0, 1.4, z], [.04, 1.5, z * .88], [.058, 1.6, .04]], .0022);
  s.paint(o.wood, B.chest, 'wood');
  s.add(new T.BoxGeometry(.014, .07, .01), 0, 1.385, z + .004, 1, 1, 1, 0, 0, 0);
  s.add(new T.BoxGeometry(.056, .014, .01), 0, 1.395, z + .004, 1, 1, 1, 0, 0, 0);
  if (L.detail) s.add(new T.TorusGeometry(.024, .0036, 3, pick(s, 6, 8, 10)), 0, 1.395, z + .004, 1, 1, 1, 0, 0, 0);
}

/** Bangles on both wrists. */
export function bangles(s: Sculpt, d: BuildDims, o: { colour: string }): void {
  for (const side of [-1, 1] as const) for (let k = 0; k < 2; k++) s.paint(o.colour, side > 0 ? B.faL : B.faR, 'metal').add(new T.TorusGeometry(d.arm * .86, .004, 3, pick(s, 6, 8, 10)), side * d.sh, WRIST + .005 + k * .013, 0, 1, 1, 1, PI / 2, 0, 0);
}

/** Coil of rope on the left hip. */
export function ropeCoil(s: Sculpt, d: BuildDims, o: { colour: string }): void {
  const x = d.ww * 1.1 + .045;
  for (let k = 0; k < pick(s, 2, 3, 4); k++) s.paint(shade(o.colour, 1 - .05 * k), B.hips, 'cloth').add(new T.TorusGeometry(.065 - k * .004, .01, 3, pick(s, 7, 9, 12)), x, .86 + k * .016, -.02, 1, 1, 1, 0, PI / 2, 0);
}

/** Knife in a sheath behind the right hip. */
export function knife(s: Sculpt, d: BuildDims): void {
  const x = -(d.ww * .6), z = -(d.wd * 1.12 + .03);
  s.paint('#3a2a20', B.hips, 'leather').add(new T.BoxGeometry(.03, .13, .016), x, .88, z, 1, 1, 1, .2, 0, .15);
  s.paint('#6b4a2a', B.hips, 'wood').add(new T.BoxGeometry(.022, .06, .02), x - .01, .97, z + .01, 1, 1, 1, .2, 0, .15);
}

/** Sewn patches (contrast cloth with a stitched border) at deterministic spots on the legs, hips and sleeves. */
export function patches(s: Sculpt, d: BuildDims, o: { colour: string; seed: number; legs: boolean; sleeves: boolean }): void {
  const L = lod(s), n = pick(s, 1, 2, 3);
  const spots: { bone: number; p: V3; yaw: number; w: number; h: number }[] = [];
  if (o.legs) {
    spots.push({ bone: B.shL, p: [d.hw * (.9 + hash(o.seed) * .3), .5 + .08 * hash(o.seed, 1), d.leg * 1.12 + .006], yaw: 0, w: .07, h: .08 });
    spots.push({ bone: B.thR, p: [-d.hw * .95, .78 + .1 * hash(o.seed, 2), d.leg * 1.4 + .004], yaw: 0, w: .06, h: .07 });
  }
  if (o.sleeves) spots.push({ bone: B.faR, p: [-d.sh - d.arm * .6, ELBOW - .02, d.arm * 1.0], yaw: -.7, w: .055, h: .06 });
  spots.push({ bone: B.chest, p: [d.tw * .45, 1.32, torsoProfile(d, 1.32).rz * 1.05 + .008], yaw: .3, w: .075, h: .07 });
  spots.slice(0, n + (o.legs ? 1 : 0)).forEach((sp, k) => {
    const col = k % 2 ? mixc(o.colour, '#9a8a6a', .35) : o.colour;
    s.paint(shade(col, .78), sp.bone, 'cloth').add(new T.BoxGeometry(sp.w + .01, sp.h + .01, .004), sp.p[0], sp.p[1], sp.p[2] - .001, 1, 1, 1, 0, sp.yaw, 0);
    s.paint(col, sp.bone, 'cloth').add(new T.BoxGeometry(sp.w, sp.h, .005), sp.p[0], sp.p[1], sp.p[2] + .001, 1, 1, 1, 0, sp.yaw, 0);
    if (L.detail) for (const q of [-1, 1]) s.paint('#c9bd9a', sp.bone, 'cloth').add(new T.BoxGeometry(sp.w * .86, .0018, .0016), sp.p[0], sp.p[1] + q * sp.h * .42, sp.p[2] + .0045, 1, 1, 1, 0, sp.yaw, 0);
  });
}

/** Rows of metal studs / rivets on a jerkin's front panels. */
export function studs(s: Sculpt, d: BuildDims, o: { length: number; colour: string }): void {
  for (const side of [-1, 1] as const) for (let k = 0; k < pick(s, 3, 5, 7); k++) {
    const y = 1.46 - k * .058, t = torsoProfile(d, y), a = side * (.45 + .08 * k * 0), x = Math.sin(a) * t.rx * 1.11, z = Math.cos(a) * t.rz * 1.15 + .004;
    button(s, B.chest, x, y, z, Math.sin(a), Math.cos(a), .0085, o.colour, undefined, 'metal');
  }
  void o.length;
}

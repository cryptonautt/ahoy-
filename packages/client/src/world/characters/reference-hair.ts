// Hair, facial hair and headwear (hats, hood, bandana, goggles, spectacles).
// Region module of the reference-cast body (see reference-body.ts, which calls it). Shared kit + frozen head envelope:
// sculpt.ts; geometry helpers (tapered locks, scalp caps, bands, lathes): hair-geo.ts. Everything is placed against the
// frozen HEAD envelope only, so the face can be re-sculpted inside it.
import * as T from 'three';
import { B } from './rig';
import type { CharacterSurface } from './materials';
import { HEAD, gold, darkGold, leather, rope, type RefCtx } from './sculpt';
import { PAL, feather, hat } from './garments';
import { npcHair, npcHeadwear } from './npc-head';
import {
  add3, bandGeo, capGeo, clamp, faceR, facePt, gridGeo, hash, headEnv, latheGeo, lerp, lockGeo, mix3, norm3, polAt, skullAtY,
  skullN, skullPt, ss, table, type Env, type LockOpt, type V3,
} from './hair-geo';

const H = B.head, PI = Math.PI;
export const tint = (c: string, k: number) => new T.Color(c).multiplyScalar(k).getStyle();
const blend = (a: string, b: string, t: number) => new T.Color(a).lerp(new T.Color(b), t).getStyle();

/** Per-build helpers shared by the hair and headwear builders. */
export function kit(r: RefCtx) {
  const { s } = r, e = headEnv(r);
  /** 0 low, 1 medium, 2 high. */
  const L = s.low ? 0 : s.seg > 12 ? 2 : 1;
  const P = <X>(lo: X, me: X, hi: X): X => (L === 0 ? lo : L === 1 ? me : hi);
  const put = (g: T.BufferGeometry, color: string, surface: CharacterSurface = 'hair') => s.paint(color, H, surface).add(g, 0, 0, 0);
  /** Long lock / short lock resolutions. */
  const LONG = { seg: P(4, 7, 10), rad: P(3, 5, 6) }, SHORT = { seg: P(3, 4, 6), rad: P(3, 4, 5) };
  const lock = (color: string, pts: V3[], o: Partial<LockOpt> & { w: number }, res = LONG, surface: 'hair' | 'cloth' = 'hair') =>
    put(lockGeo(pts, { ...res, ...o }), color, surface);
  /** Hairline given as [azimuth, height] pairs (symmetric), as polar angles for capGeo. */
  const hairline = (pts: [number, number][]) => { const f = table(pts); return (az: number) => polAt(e, f(az)); };
  return { s, e, L, P, put, lock, LONG, SHORT, hairline };
}
export type Kit = ReturnType<typeof kit>;

/**
 * Lock path rooted on the scalp at (az0, pol0) that lies `off` over the skull to (az1, pol1) and then hangs to `yEnd`
 * (skipped when yEnd is above that point), with optional flare, sideways wave and outward push.
 */
export function fall(e: Env, az0: number, pol0: number, az1: number, pol1: number, off: number, yEnd: number,
  o: { flare?: number; wave?: number; waves?: number; ph?: number; out?: number; nS?: number; nH?: number; curl?: number } = {}): V3[] {
  const pts: V3[] = [], nS = o.nS ?? 3, nH = o.nH ?? 4;
  for (let k = 0; k <= nS; k++) { const t = k / nS; pts.push(skullPt(e, lerp(az0, az1, t), lerp(pol0, pol1, t), off * lerp(.5, 1, Math.sqrt(t)))); }
  const D = pts[pts.length - 1];
  if (yEnd < D[1] - .01) {
    const rr = Math.hypot(D[0], D[2]), ux = D[0] / rr, uz = D[2] / rr, az = Math.atan2(ux, uz);
    for (let k = 1; k <= nH; k++) {
      const t = k / nH, y = lerp(D[1], yEnd, t);
      const wv = (o.wave ?? 0) * Math.sin((o.ph ?? 0) + t * PI * (o.waves ?? 1.5)) * Math.min(1, t * 2.5);
      const rad = Math.max(rr * (1 + (o.flare ?? .08) * t) + (o.out ?? 0) * t + (k === nH ? o.curl ?? 0 : 0), faceR(e, az, y) + off);
      pts.push([ux * rad - uz * wv, y, uz * rad + ux * wv]);
    }
  }
  return pts;
}

/** Braid as alternating fat lobes (fishtail read) along a centre line. */
export function braid(k: Kit, color: string, pts: V3[], w: number, n: number, out: V3 = [0, 0, -1]) {
  const curve = new T.CatmullRomCurve3(pts.map(p => new T.Vector3(...p)), false, 'centripetal');
  const o = new T.Vector3(...out);
  for (let j = 0; j < n; j++) {
    const t0 = j / n, t1 = Math.min(1, (j + 1.45) / n), side = j % 2 ? 1 : -1, ww = w * (1 - .35 * t0);
    const p0 = curve.getPointAt(t0), p1 = curve.getPointAt(t1), tg = curve.getTangentAt((t0 + t1) / 2);
    const lat = new T.Vector3().crossVectors(tg, o).normalize();
    const a = p0.clone().addScaledVector(lat, side * ww * .55), b = p1.clone().addScaledVector(lat, -side * ww * .3);
    const m = p0.clone().lerp(p1, .5).addScaledVector(lat, side * ww * .12).addScaledVector(o, ww * .25);
    k.lock(j % 3 === 1 ? tint(color, 1.12) : color, [[a.x, a.y, a.z], [m.x, m.y, m.z], [b.x, b.y, b.z]],
      { w: ww * .62, th: .75, root: .45, tip: .3, full: .45, pow: 1.2, out: () => out }, { seg: k.P(2, 3, 4), rad: k.P(3, 5, 6) });
  }
}

/** Ringlet: a tapered helix hanging from `root` along `dir`. */
export function ringlet(k: Kit, color: string, root: V3, dir: V3, len: number, rad: number, turns: number, w: number, ph = 0) {
  const d = norm3(dir), a = norm3([d[2], 0, -d[0]].some(v => v) ? [d[2], 0, -d[0]] : [1, 0, 0]);
  const b: V3 = [d[1] * a[2] - d[2] * a[1], d[2] * a[0] - d[0] * a[2], d[0] * a[1] - d[1] * a[0]];
  const pts: V3[] = [], n = 4 + Math.ceil(turns * 4);
  for (let j = 0; j <= n; j++) {
    const t = j / n, ang = ph + t * turns * PI * 2, rr = rad * (.35 + .65 * Math.min(1, t * 3)) * (1 - .3 * t);
    pts.push(add3(add3(add3(root, d, t * len), a, Math.cos(ang) * rr), b, Math.sin(ang) * rr));
  }
  k.lock(color, pts, { w, th: .9, root: .8, tip: .15, full: .15, pow: 1.1, out: () => a }, { seg: k.P(6, 10, 14), rad: k.P(3, 3, 4) });
}

/** Beard: a surface that leaves the skin along its top edge, covers the jaw and hangs below it, then tucks back under
 *  the chin into the throat. Placed on the face surface computed from HEAD (skull ∪ jaw), never on face parts. */
export function beard(k: Kit, color: string, o: { azMax: number; top: (az: number) => number; bottom: (az: number) => number; thick: (az: number, v: number) => number; jut?: number; nu: number; nv: number; clump?: number }) {
  const { e } = k, j = e.jaw, yj = j.cy - j.ry * .72;
  const cols: T.CatmullRomCurve3[] = [];
  for (let i = 0; i < o.nu; i++) {
    const az = lerp(-o.azMax, o.azMax, i / (o.nu - 1)), yt = o.top(az), yb = Math.min(o.bottom(az), yj + .004);
    const cl = 1 + (o.clump ?? 0) * Math.cos(az * 9) * ss(o.azMax, o.azMax * .7, Math.abs(az));
    const th = (v: number) => o.thick(az, v) * cl;
    const pts: V3[] = [facePt(e, az, yt, -.003), facePt(e, az, yt - .006, th(.05) * .7)];
    const ny = 3;
    for (let q = 1; q <= ny; q++) { const y = lerp(yt - .006, Math.max(yj, yb), q / ny); pts.push(facePt(e, az, y, th(.1 + .3 * q / ny))); }
    const base = faceR(e, az, yj), sx = Math.sin(az), sz = Math.cos(az), jut = (o.jut ?? 0) * Math.max(0, Math.cos(az));
    if (yb < yj - .01) {
      // Free-hanging part: comes forward a little and narrows towards the point.
      const mid = (yj + yb) / 2;
      pts.push([sx * (base + th(.65)) * .92, mid, sz * (base + th(.65)) + jut * .7]);
      pts.push([sx * (base + th(.9)) * .6, yb, sz * (base * .9 + th(.9)) * .95 + jut]);
      pts.push([sx * base * .3, yb + .01, sz * base * .55 + jut * .5]);
    } else pts.push([sx * (base * .8 + th(.9) * .5), yj - .02, sz * (base * .8 + th(.9) * .5)]);
    // Tuck under the chin into the throat.
    pts.push([sx * .045, HEAD.neckY + .04, sz * .045 + .01]);
    cols.push(new T.CatmullRomCurve3(pts.map(p => new T.Vector3(...p)), false, 'centripetal'));
  }
  k.put(gridGeo(o.nu, o.nv, (_u, v, i) => { const p = cols[i].getPointAt(v); return [p.x, p.y, p.z]; }), color);
  return cols;
}

/** Moustache half: tapered lock from under the nose centre out to the side (`side` = ±1), points relative to HEAD. */
export function moustache(k: Kit, color: string, side: number, pts: [number, number, number][], w: number) {
  const { e } = k;
  // Each point: [x, y, offset over the face surface]; the azimuth that lands on x is found by fixed-point iteration.
  const path = pts.map(([x, y, off]) => {
    let az = 0;
    for (let i = 0; i < 4; i++) az = Math.asin(clamp(x / Math.max(.02, faceR(e, az, y) + off), -1, 1));
    return facePt(e, side * az, y, off);
  });
  k.lock(color, path, { w, th: .7, root: .7, tip: .05, full: .25, pow: 1.3, out: () => [0, -.15, 1] }, k.SHORT);
}

/** Clumps laid over a beard surface from depth v0 down to its end, poking slightly past it. */
export function beardLocks(k: Kit, color: string, cols: T.CatmullRomCurve3[], idx: number[], v0: number, w: number, extra = .015) {
  for (const i of idx) {
    const c = cols[i], pts: V3[] = [];
    for (let q = 0; q <= 4; q++) { const p = c.getPointAt(lerp(v0, .74, q / 4)); pts.push([p.x * 1.03, p.y - (q === 4 ? extra : 0), p.z + .006 + (q === 4 ? .004 : 0)]); }
    k.lock(color, pts, { w, th: .55, root: .5, tip: 0, full: .3, out: () => [0, 0, 1] }, k.SHORT);
  }
}

/** Scalp hair, fringes, braids/buns, moustaches and beards. */
export function buildHair(r: RefCtx): void {
  if (r.c.outfit) { npcHair(r); return; }
  const k = kit(r), { e, P, put, lock, hairline } = k, c = r.c, is = r.is, hair = c.hair;
  const dark = tint(hair, .78), light = tint(hair, 1.18);
  if (r.id === 'player-captain') { seaCaptainHair(k, r); return; }
  const capRes = { nu: P(10, 20, 28), nv: P(4, 6, 8) };

  if (is('captain')) {
    // Long wavy hair, centre parting, swept to the sides; the back gathered into a low braid with a red ribbon.
    const edge = hairline([[0, 1.958], [.4, 1.95], [.8, 1.922], [1.2, 1.885], [1.45, 1.874], [1.8, 1.864], [2.05, 1.785], [2.5, 1.72], [PI, 1.70]]);
    put(capGeo(e, { ...capRes, edge, thick: (az, pol) => {
      const a = Math.atan2(Math.sin(az), Math.cos(az)), groove = Math.exp(-(((a * Math.sin(pol)) / .012) ** 2)) * ss(.05, .25, pol) * ss(1.05, .8, pol);
      return (.016 + .013 * ss(1.7, .4, pol)) * (1 - .7 * groove);
    } }), hair);
    // Darker under-layer behind the hanging locks so no scalp or gaps show between them.
    for (const side of [-1, 1]) for (const [az, yEnd] of P([[2.1, 1.57]], [[1.9, 1.6], [2.5, 1.55]], [[1.85, 1.6], [2.2, 1.56], [2.6, 1.55]]) as [number, number][])
      lock(dark, fall(e, side * az, 1.05, side * (az + .1), 1.65, .012, yEnd, { flare: .12 }), { w: .05, th: .4, root: .9, tip: .35 });
    // Top sweeps from the parting: [root polar, drop azimuth, drop polar, end height, half-width].
    const sweeps: [number, number, number, number, number][] = [
      [.86, 1.12, 1.30, 1.70, .024], [.70, 1.95, 1.62, 1.60, .03], [.55, 2.12, 1.62, 1.575, .032],
      [.42, 2.32, 1.66, 1.555, .032], [.30, 2.5, 1.70, 1.54, .03], [.18, 2.62, 1.75, 1.54, .028],
    ];
    const pick = P([0, 2, 4], [0, 1, 3, 5], [0, 1, 2, 3, 4, 5]);
    for (const side of [-1, 1]) for (const j of pick) {
      const [p0, az1, p1, yEnd, w] = sweeps[j];
      lock(j % 2 ? light : hair, fall(e, side * .1, p0, side * az1, p1, .026, yEnd, { wave: .018, waves: 1.6, ph: j + side, flare: .16, curl: .014 }),
        { w: w * 1.1, th: .6, root: .8, tip: .05 });
    }
    // Back of the head combed down into the braid.
    const braidTop = skullPt(e, PI, polAt(e, 1.80), .03);
    for (const side of [-1, 1]) for (const a of P([.7], [.45, 1.1], [.35, .8, 1.25])) {
      const pts = fall(e, side * (PI - a), .35, side * (PI - .08), 2.05, .02, 9);
      pts[pts.length - 1] = add3(braidTop, [side * .012, .01, .005]);
      lock(a > .9 ? light : hair, pts, { w: .036, th: .45, root: .8, tip: .2 });
    }
    // Low braid from the back of the head to the ribbon, then a loose wavy tail.
    const bEnd: V3 = [.01, 1.585, -.172];
    braid(k, hair, [braidTop, [.004, 1.72, -.158], [.008, 1.65, -.166], bEnd], .036, P(5, 8, 11));
    ribbon(k, c.accent, bEnd);
    for (const [dx, len, ph] of P([[0, .15, 0]], [[-.012, .14, 0], [.014, .16, 2]], [[-.014, .13, 0], [.0, .165, 1.4], [.016, .15, 2.6]]) as [number, number, number][])
      lock(dx > 0 ? light : hair, [add3(bEnd, [dx * .5, .012, .004]), add3(bEnd, [dx, -.04, -.012]), add3(bEnd, [dx * 1.6 + .01 * Math.sin(ph), -len * .6, -.022]), add3(bEnd, [dx * 1.2 - .008, -len, -.02])],
        { w: .022, th: .55, root: .6, tip: 0, full: .3 }, k.LONG);
    return;
  }

  if (is('gunner')) {
    // Bald crown with a grey horseshoe fringe, bushy brows (face), a big bushy beard with two braids and a walrus moustache.
    const top = table([[1.2, 1.905], [1.6, 1.935], [2.2, 1.955], [PI, 1.965]]), bot = table([[1.2, 1.80], [1.33, 1.862], [1.45, 1.874], [1.8, 1.874], [2.0, 1.80], [2.5, 1.72], [PI, 1.70]]);
    put(patch(e, { a0: 1.2, a1: 2 * PI - 1.2, top, bot, thick: (az, v) => .02 + .006 * Math.sin(az * 7 + v * 4), nu: P(9, 16, 22), nv: P(3, 4, 5) }), hair);
    for (let j = 0, n = P(4, 8, 12); j < n; j++) {
      const az = (j % 2 ? 1 : -1) * lerp(1.45, 2.9, Math.floor(j / 2) / Math.max(1, n / 2 - 1)), y = lerp(top(az), bot(az), .45);
      const p = skullAtY(e, az, y, .012), nn = skullN(e, p);
      lock(j % 3 ? hair : light, [p, add3(add3(p, nn, .012), [0, -.016, 0]), add3(add3(p, nn, .016), [0, -.04 - .01 * hash(j), -.01])], { w: .016, th: .45, root: .8, tip: .1 }, k.SHORT);
    }
    const cols = beard(k, hair, {
      azMax: 1.4, nu: P(7, 13, 17), nv: P(6, 9, 12), jut: .055, clump: .15,
      top: table([[0, 1.733], [.28, 1.737], [.45, 1.768], [.62, 1.80], [1.0, 1.81], [1.4, 1.83]]),
      bottom: table([[0, 1.50], [.4, 1.53], [.8, 1.6], [1.2, 1.66]]),
      thick: (az, v) => (.03 - .01 * Math.abs(az) / 1.4) * (.6 + .4 * ss(0, .4, v)),
    });
    beardLocks(k, light, cols, P([3], [2, 4, 6, 8, 10], [2, 4, 6, 8, 10, 12, 14]), .25, .016, .02);
    for (const side of [-1, 1]) {
      moustache(k, light, side, [[.004, 1.776, .012], [.03, 1.772, .018], [.055, 1.755, .016], [.066, 1.72, .012]], .014);
      if (r.detail) moustache(k, hair, side, [[.01, 1.784, .006], [.04, 1.778, .012], [.06, 1.762, .01]], .009);
      // Two beard braids with brass rings.
      const b0: V3 = [side * .028, 1.53, .19], b1: V3 = [side * .034, 1.42, .2];
      braid(k, hair, [b0, mix3(b0, b1, .5), b1], .016, P(3, 4, 5), [0, 0, 1]);
      k.s.paint(darkGold, H, 'metal').ring(b1[0], b1[1] + .008, b1[2], .012, .004, 1, 1, PI / 2);
    }
    return;
  }

  if (is('quartermaster')) {
    // Hair pulled up into a big curly puff at the crown, short curls at the temples and nape.
    const edge = hairline([[0, 1.96], [.5, 1.952], [.9, 1.925], [1.25, 1.885], [1.45, 1.874], [1.8, 1.864], [2.05, 1.79], [2.5, 1.735], [PI, 1.715]]);
    put(capGeo(e, { ...capRes, edge, thick: (az, pol) => .011 + .004 * Math.sin(az * 11) * Math.sin(pol * 9) * ss(.2, .6, pol) }), hair);
    const pc: V3 = [0, 2.06, -.088];
    k.s.paint(dark, H, 'hair').ell(pc[0], pc[1], pc[2], .095, .07, .09);
    const n = P(6, 12, 18);
    for (let j = 0; j < n; j++) {
      const y = 1 - 1.25 * (j + .5) / n, rr = Math.sqrt(1 - y * y), a = j * 2.39996, d: V3 = [Math.cos(a) * rr, y * .8 + .1, Math.sin(a) * rr];
      put(curlBall(add3(pc, [d[0] * .09, d[1] * .075, d[2] * .085]), .04 + .006 * hash(j), P(5, 6, 8), P(4, 5, 6), j), j % 3 ? hair : light);
    }
    if (r.detail) for (const side of [-1, 1]) {
      ringlet(k, hair, skullAtY(e, side * 1.18, 1.905, .008), [side * .25, -1, .15], .055, .008, 1.6, .0065, side);
      if (L2(k)) ringlet(k, light, skullAtY(e, side * 2.6, 1.76, .01), [side * .2, -1, -.4], .045, .008, 1.4, .006, 1 + side);
    }
    return;
  }

  if (is('fisher')) {
    // Under the straw hat: hair at the sides and back, tucked behind the ears into one long braid down the back.
    put(patch(e, { a0: .9, a1: 2 * PI - .9, top: () => 1.975, bot: table([[.9, 1.93], [1.2, 1.885], [1.45, 1.874], [1.8, 1.864], [2.05, 1.79], [2.5, 1.735], [PI, 1.715]]),
      thick: () => .013, nu: P(8, 14, 20), nv: P(3, 4, 5), topTuck: false }), hair);
    for (const side of [-1, 1]) for (const [az, yEnd] of P([[2.0, 1.76]], [[1.15, 1.80], [2.0, 1.74]], [[1.12, 1.80], [1.95, 1.74], [2.4, 1.73]]) as [number, number][])
      lock(side > 0 ? hair : light, fall(e, side * (az - .25), polAt(e, 1.97), side * az, polAt(e, 1.86), .016, yEnd, { wave: .006, flare: .05 }), { w: .02, th: .5 }, k.SHORT);
    const b0 = skullPt(e, PI, polAt(e, 1.77), .022);
    braid(k, hair, [b0, [0, 1.70, -.15], [.006, 1.60, -.205], [.012, 1.50, -.27]], .03, P(5, 8, 11));
    k.s.paint(c.accent, H, 'cloth').ring(.012, 1.495, -.272, .017, .006, 1, 1, PI / 2 - .5);
    lock(hair, [[.012, 1.49, -.272], [.014, 1.45, -.285], [.01, 1.42, -.29]], { w: .016, th: .6, root: .8 }, k.SHORT);
    return;
  }

  if (is('saboteur')) {
    // Under the open hood: dark hair across the forehead and long locks falling from the temples over the cowl.
    const edge = hairline([[0, 1.958], [.5, 1.95], [.9, 1.922], [1.25, 1.885], [1.45, 1.874], [2.05, 1.79], [PI, 1.72]]);
    put(capGeo(e, { nu: P(8, 14, 18), nv: P(3, 4, 6), edge, thick: () => .012 }), hair);
    for (const side of [-1, 1]) {
      lock(light, fall(e, side * .15, .7, side * .95, polAt(e, 1.935), .016, 9), { w: .022, th: .5, tip: .1 }, k.SHORT);
      for (const [a, yEnd, w] of P([[1.05, 1.58, .022]], [[1.0, 1.58, .022], [1.25, 1.62, .02]], [[.98, 1.57, .022], [1.18, 1.6, .02], [1.36, 1.64, .018]]) as [number, number, number][]) {
        const pts = fall(e, side * .5, .9, side * a, polAt(e, 1.86), .018, 9);
        // Down over the cheek and the hood's cowl.
        for (const [y, ro] of [[1.76, .01], [1.67, .045], [yEnd, .075]] as [number, number][]) pts.push(facePt(e, side * (a + .05), y, .03 + ro));
        lock(a > 1.1 ? light : hair, pts, { w, th: .5, tip: .05 });
      }
    }
    return;
  }

  if (is('survivor')) {
    // Long stringy grey hair from under the hat to the shoulders, and a long wispy beard.
    put(patch(e, { a0: 1.0, a1: 2 * PI - 1.0, top: () => 1.965, bot: table([[1.0, 1.90], [1.3, 1.88], [1.45, 1.874], [1.8, 1.874], [2.05, 1.79], [2.5, 1.72], [PI, 1.70]]),
      thick: () => .012, nu: P(8, 14, 20), nv: P(3, 4, 5), topTuck: false }), hair);
    const n = P(6, 10, 14);
    for (let j = 0; j < n; j++) {
      const side = j % 2 ? 1 : -1, a = lerp(1.15, 3.0, Math.floor(j / 2) / Math.max(1, n / 2 - 1)), az = a > 1.3 && a < 1.9 ? (a < 1.6 ? 1.3 : 1.95) : a;
      const yEnd = (az > 2.2 ? 1.55 : az < 1.4 ? 1.66 : 1.6) - .025 * hash(j * 3.1);
      lock(j % 3 === 2 ? light : j % 3 ? hair : dark, fall(e, side * (az - .15), polAt(e, 1.96), side * az, polAt(e, 1.875), .015, yEnd, { wave: .01, waves: 2.2, ph: j, flare: .14 }),
        { w: .013 + .003 * hash(j), th: .5, root: .8 });
    }
    const cols = beard(k, hair, {
      azMax: 1.4, nu: P(6, 11, 15), nv: P(5, 8, 10), jut: .03,
      top: table([[0, 1.733], [.3, 1.738], [.48, 1.77], [.65, 1.80], [1.0, 1.81], [1.4, 1.84]]),
      bottom: table([[0, 1.585], [.4, 1.61], [.9, 1.655]]), thick: (az) => .013 - .004 * Math.abs(az) / 1.4,
    });
    for (const [i, len] of P([[2, .1]], [[4, .09], [5, .11], [6, .1]], [[5, .085], [6, .11], [7, .12], [8, .1], [9, .09]]) as [number, number][]) {
      const p = cols[Math.min(i, cols.length - 1)].getPointAt(.55);
      lock(i % 2 ? light : hair, [[p.x, p.y, p.z], [p.x * 1.1, p.y - len * .4, p.z + .01], [p.x * .8, p.y - len, p.z + .004]], { w: .012, th: .6, root: .9 }, k.SHORT);
    }
    for (const side of [-1, 1]) moustache(k, light, side, [[.004, 1.776, .008], [.03, 1.77, .012], [.046, 1.745, .01], [.05, 1.70, .008]], .009);
    return;
  }

  // Remaining men: raider / smuggler, merchant, shipwright, guide.
  if (is('raider')) {
    // Wild shaggy hair under the headband: tousled crown above it, dread-like locks below it to the shoulders.
    const edge = hairline([[0, 1.962], [.5, 1.952], [.9, 1.928], [1.25, 1.89], [1.45, 1.876], [1.8, 1.874], [2.05, 1.79], [2.5, 1.72], [PI, 1.70]]);
    put(capGeo(e, { ...capRes, edge, thick: (az, pol) => .016 + .01 * ss(1.4, .3, pol) + .004 * Math.sin(az * 9 + pol * 5) }), hair);
    const n = P(4, 7, 10);
    for (let j = 0; j < n; j++) {
      const az = (j / n) * PI * 2 + .3, pol = .25 + .25 * ((j * 7) % 3) / 2, p0 = skullPt(e, az, pol, .015);
      const az1 = az + .25 * hash(j), p1 = skullPt(e, az1, pol + .5, .03), tipP = add3(skullPt(e, az1 + .15 * hash(j + 9), pol + .8, .02), skullN(e, p1), .03);
      lock(j % 2 ? hair : light, [p0, p1, tipP], { w: .022, th: .55, root: .8 }, k.SHORT);
    }
    const nh = P(8, 12, 16);
    for (let j = 0; j < nh; j++) {
      const side = j % 2 ? 1 : -1, t = Math.floor(j / 2) / Math.max(1, nh / 2 - 1), a = lerp(1.15, 3.05, t), az = a > 1.32 && a < 1.92 ? (a < 1.6 ? 1.3 : 1.95) : a;
      const yEnd = (az < 1.4 ? 1.7 : az > 2.3 ? 1.56 : 1.6) + .03 * hash(j * 1.7);
      lock(j % 3 === 1 ? light : hair, fall(e, side * (az - .1), polAt(e, 1.99), side * az, polAt(e, 1.88), .018, yEnd, { wave: .012, waves: 2, ph: j * 1.3, flare: .2 }),
        { w: .017, th: .85, root: .8, tip: .15 });
    }
    // Stubble along the jaw, a pointed goatee and a thin drooping moustache.
    const stub = blend(c.skin, hair, .62);
    beard(k, stub, { azMax: 1.5, nu: P(6, 10, 14), nv: P(3, 4, 5), top: table([[0, 1.736], [.4, 1.75], [.6, 1.79], [1.1, 1.81], [1.5, 1.84]]), bottom: () => 9, thick: () => .0035 });
    beard(k, hair, { azMax: .42, nu: P(4, 6, 7), nv: P(5, 7, 9), jut: .02, top: table([[0, 1.735], [.3, 1.74], [.42, 1.75]]), bottom: table([[0, 1.62], [.42, 1.66]]), thick: () => .012 });
    for (const side of [-1, 1]) moustache(k, hair, side, [[.004, 1.776, .008], [.03, 1.77, .011], [.044, 1.75, .009], [.047, 1.72, .007]], .0075);
    return;
  }

  if (is('merchant')) {
    // Voluminous wavy grey hair swept back to the collar; full trimmed beard and a curled moustache.
    const edge = hairline([[0, 1.966], [.5, 1.955], [.9, 1.925], [1.25, 1.885], [1.45, 1.875], [1.8, 1.872], [2.05, 1.79], [2.5, 1.72], [PI, 1.70]]);
    put(capGeo(e, { ...capRes, edge, thick: (az, pol) => .018 + .012 * ss(1.8, .5, pol) + .003 * Math.sin(az * 10) }), hair);
    const n = P(3, 5, 7);
    for (let j = 0; j < n; j++) {
      // From the hairline up and back over the crown, down the back of the head to the collar, waving.
      const a = lerp(-.8, .8, j / Math.max(1, n - 1)), sw = .06 * Math.sin(j * 2.1);
      const pts: V3[] = [skullPt(e, a, polAt(e, 1.962) - .03, .012), skullPt(e, a, .62, .028), skullPt(e, a * .7, .3, .032), skullPt(e, PI - a * .5 + sw, .45, .034),
        skullPt(e, PI - a * .8 - sw, 1.15, .04), skullPt(e, PI - a * .9 + sw, 1.75, .036), add3(skullPt(e, PI - a, 2.25, .03), [0, -.03, -.02])];
      lock(j % 2 ? light : hair, pts, { w: .036, th: .5, root: .8, tip: .1 });
    }
    for (const side of [-1, 1]) for (const [a, yEnd] of P([[2.2, 1.68]], [[1.95, 1.7], [2.45, 1.67]], [[1.95, 1.7], [2.25, 1.67], [2.6, 1.66]]) as [number, number][])
      lock(a > 2.3 ? hair : light, fall(e, side * .9, .9, side * a, 1.65, .026, yEnd, { wave: .012, ph: a * 3, flare: .18, curl: .015 }), { w: .03, th: .55, tip: .1 });
    const cols = beard(k, hair, {
      azMax: 1.45, nu: P(7, 12, 16), nv: P(5, 8, 10), jut: .015, clump: .1,
      top: table([[0, 1.733], [.3, 1.738], [.48, 1.772], [.65, 1.80], [1.1, 1.815], [1.45, 1.85]]),
      bottom: table([[0, 1.60], [.6, 1.63], [1.1, 1.66]]), thick: (az) => .019 - .006 * Math.abs(az) / 1.45,
    });
    beardLocks(k, light, cols, P([], [3, 6, 9], [3, 5, 7, 9, 11]), .3, .013, .008);
    for (const side of [-1, 1]) moustache(k, light, side, [[.004, 1.777, .01], [.03, 1.772, .016], [.058, 1.762, .012], [.075, 1.775, .006], [.072, 1.792, .004]], .012);
    return;
  }

  if (is('shipwright')) {
    // Grey hair swept back under the red kerchief (headwear), a short tail at the nape, big bushy beard and moustache.
    const edge = hairline([[0, 1.965], [.5, 1.955], [.9, 1.925], [1.25, 1.885], [1.45, 1.875], [1.8, 1.872], [2.05, 1.80], [2.5, 1.73], [PI, 1.71]]);
    put(capGeo(e, { ...capRes, edge, thick: () => .016 }), hair);
    for (let j = 0, n = P(3, 5, 7); j < n; j++) {
      const a = lerp(-1.1, 1.1, j / Math.max(1, n - 1));
      // Swept back from the hairline, slipping under the kerchief's front edge (pol ~.3 at the front, ~1.0 at the sides).
      const kEdge = table([[0, .3], [.8, .5], [1.35, 1.0]]);
      lock(j % 2 ? light : hair, [skullPt(e, a, polAt(e, 1.96) - .03, .01), skullPt(e, a * 1.1, lerp(polAt(e, 1.96), kEdge(a * 1.25), .5), .02), skullPt(e, a * 1.25, kEdge(a * 1.25) - .08, .01)],
        { w: .03, th: .4, root: .9, tip: .3 }, k.SHORT);
    }
    for (const side of [-1, 1]) lock(light, fall(e, side * 1.12, 1.18, side * 2.0, 1.78, .018, 9), { w: .026, th: .45, tip: .2 }, k.SHORT);
    const nape = skullPt(e, PI, polAt(e, 1.765), .02);
    for (const dx of P([0], [-.012, .012], [-.015, 0, .015])) lock(hair, [add3(nape, [dx, .02, .01]), add3(nape, [dx * 1.4, -.04, -.025]), add3(nape, [dx, -.09, -.03])], { w: .015, th: .6 }, k.SHORT);
    const cols = beard(k, hair, {
      azMax: 1.4, nu: P(7, 13, 17), nv: P(6, 9, 12), jut: .04, clump: .15,
      top: table([[0, 1.733], [.28, 1.737], [.45, 1.768], [.62, 1.80], [1.0, 1.81], [1.4, 1.835]]),
      bottom: table([[0, 1.555], [.4, 1.58], [.8, 1.63], [1.2, 1.665]]), thick: (az, v) => (.026 - .008 * Math.abs(az) / 1.4) * (.65 + .35 * ss(0, .4, v)),
    });
    beardLocks(k, light, cols, P([3], [2, 4, 6, 8, 10], [2, 4, 6, 8, 10, 12, 14]), .25, .015, .016);
    for (const side of [-1, 1]) moustache(k, light, side, [[.004, 1.777, .012], [.032, 1.772, .018], [.056, 1.756, .014], [.064, 1.73, .01]], .013);
    return;
  }

  if (is('guide')) {
    // Tousled curly mop over the ears' tops, a curled handlebar moustache and a small pointed goatee.
    const edge = hairline([[0, 1.966], [.5, 1.955], [.9, 1.926], [1.25, 1.89], [1.45, 1.876], [1.8, 1.872], [2.05, 1.79], [2.5, 1.735], [PI, 1.715]]);
    put(capGeo(e, { ...capRes, edge, thick: (az, pol) => .02 + .01 * ss(1.6, .4, pol) + .005 * Math.sin(az * 8) * Math.sin(pol * 7) }), hair);
    const n = P(8, 16, 24);
    for (let j = 0; j < n; j++) {
      // Fibonacci spread over the upper scalp, skipping the forehead.
      const az = j * 2.39996, a = Math.atan2(Math.sin(az), Math.cos(az)), pol = Math.acos(1 - (j + .5) / n) * (edge(a) - .12) / (PI / 2);
      const p0 = skullPt(e, a, pol, .014), nn = skullN(e, p0), fl = norm3(add3(skullPt(e, a, pol + .2), p0, -1));
      const side = hash(j) > 0 ? 1 : -1, lat = norm3([nn[1] * fl[2] - nn[2] * fl[1], nn[2] * fl[0] - nn[0] * fl[2], nn[0] * fl[1] - nn[1] * fl[0]]);
      lock(j % 3 ? hair : light, [p0, add3(add3(p0, nn, .016), fl, .014), add3(add3(add3(p0, nn, .02), fl, .04), lat, side * .01), add3(add3(add3(p0, nn, .008), fl, .05), lat, -side * .006)],
        { w: .022, th: .6, root: .7, tip: .2, full: .35 }, k.SHORT);
    }
    for (const side of [-1, 1]) for (const a of P([2.2], [1.95, 2.6], [1.95, 2.35, 2.75])) {
      const p = skullAtY(e, side * a, 1.80, .02);
      if (r.detail) ringlet(k, a > 2.3 ? hair : light, p, [side * .3, -1, -.2], .05, .01, 1.5, .009, a * 2);
      else lock(hair, [p, add3(p, [side * .01, -.03, -.005]), add3(p, [side * .015, -.05, 0])], { w: .016 }, k.SHORT);
    }
    beard(k, hair, { azMax: .26, nu: P(4, 5, 7), nv: P(5, 7, 9), jut: .012, top: table([[0, 1.733], [.26, 1.737]]), bottom: table([[0, 1.645], [.26, 1.69]]), thick: (az, v) => .009 * (1 - .4 * v) });
    for (const side of [-1, 1]) moustache(k, hair, side, [[.004, 1.771, .007], [.028, 1.768, .01], [.05, 1.762, .008], [.064, 1.768, .005], [.064, 1.781, .003]], .0065);
  }
}
const L2 = (k: Kit) => k.L === 2;

/** Patch of hair between two heights per azimuth (horseshoe fringe, hair under a hat), tucked into the skin. */
export function patch(e: Env, o: { a0: number; a1: number; top: (az: number) => number; bot: (az: number) => number; thick: (az: number, v: number) => number; nu: number; nv: number; topTuck?: boolean }) {
  return gridGeo(o.nu, o.nv, (u, v) => {
    const az = lerp(o.a0, o.a1, u), y = lerp(o.top(az), o.bot(az), v);
    const fade = (o.topTuck === false ? 1 : ss(0, .3, v)) * ss(1, .72, v) * ss(0, .12, u) * ss(1, .88, u);
    return skullAtY(e, az, y, lerp(-.0025, o.thick(az, v), fade));
  });
}

/** Lumpy little sphere: one clump of tight curls. */
export function curlBall(c: V3, rad: number, nu: number, nv: number, seed: number): T.BufferGeometry {
  return gridGeo(nu, nv, (u, v) => {
    const lon = u * PI * 2, lat = lerp(.35, PI - .35, v), bump = 1 + .16 * Math.sin(lon * 3 + seed) * Math.sin(lat * 3 + seed * .7);
    return [c[0] + Math.sin(lat) * Math.cos(lon) * rad * bump, c[1] + Math.cos(lat) * rad * bump, c[2] + Math.sin(lat) * Math.sin(lon) * rad * bump];
  }, { wrapU: true, poleStart: [c[0], c[1] + rad * .95, c[2]], poleEnd: [c[0], c[1] - rad * .95, c[2]] });
}

/** Ribbon tie: wrap, two bow loops and two short tails (captain's braid). */
export function ribbon(k: Kit, color: string, at: V3) {
  const { s } = k;
  s.paint(color, H, 'cloth').ring(at[0], at[1], at[2], .022, .0065, 1, 1, PI / 2 + .15);
  for (const side of [-1, 1]) {
    k.lock(color, [add3(at, [0, .002, -.012]), add3(at, [side * .03, .02, -.022]), add3(at, [side * .045, .004, -.02]), add3(at, [side * .022, -.006, -.016])],
      { w: .011, th: .35, root: .8, tip: .7, full: .4, out: () => [0, 0, -1] }, k.SHORT, 'cloth');
    k.lock(color, [add3(at, [side * .004, -.004, -.018]), add3(at, [side * .016, -.05, -.024]), add3(at, [side * .022, -.09, -.02])],
      { w: .01, th: .3, root: .8, tip: .5, full: .3, out: () => [0, 0, -1] }, k.SHORT, 'cloth');
  }
}

/** Orient a geometry built around +Y so +Y points along `dir`, then move it to `pos`. */
export function along(g: T.BufferGeometry, pos: V3, dir: V3) {
  const q = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), new T.Vector3(...norm3(dir)));
  return g.applyMatrix4(new T.Matrix4().compose(new T.Vector3(...pos), q, new T.Vector3(1, 1, 1)));
}

/** Signature headwear and face accessories. */
export function buildHeadwear(r: RefCtx): void {
  if (r.c.outfit) { npcHeadwear(r); return; }
  const k = kit(r), { s, e, P, put, lock } = k, c = r.c, is = r.is;
  if (r.id === 'player-captain') { seaCaptainHat(k); return; }

  if (is('raider')) {
    // Knotted headband over the forehead and hair, with two long ragged tails.
    const y = (az: number) => 1.94 + .022 * (1 - Math.cos(az)) / 2;
    const gap = (az: number) => lerp(.004, .018, ss(.45, 1.3, Math.abs(Math.atan2(Math.sin(az), Math.cos(az)))));
    put(bandGeo(e, { y, gap, h: (az) => .021 + .003 * Math.sin(az * 5), t: .011, nu: P(10, 20, 28), rad: P(4, 6, 6) }), c.accent, 'cloth');
    const kn = skullAtY(e, PI - .35, y(PI - .35), .035);
    for (const side of [-1, 1]) lock(c.accent, [add3(kn, [0, 0, .008]), add3(kn, [side * .022, .01, -.008]), add3(kn, [side * .03, -.004, -.004])], { w: .014, th: .65, root: .8, tip: .45 }, k.SHORT, 'cloth');
    for (const [dx, len, sw] of [[-.01, .26, -1], [.015, .21, 1]] as [number, number, number][])
      lock(tint(c.accent, dx > 0 ? .85 : 1), [kn, add3(kn, [dx + sw * .02, -.05, -.04]), add3(kn, [dx + sw * .045, -len * .55, -.07]), add3(kn, [dx + sw * .03, -len, -.08])],
        { w: .02, th: .28, root: .7, tip: .3, full: .3, pow: 1, out: (p) => [p[0], 0, p[2] - .1] }, k.LONG, 'cloth');
  }

  if (is('fisher', 'survivor')) {
    const fisher = is('fisher'), straw = fisher ? '#c3a160' : '#5d5242', straw2 = fisher ? '#a07f45' : '#4a4134';
    const ys = fisher ? 1.952 : 1.946, tiltF = fisher ? .02 : .006, R = fisher ? .265 : .25;
    // Seat follows the skull (+ hair) all round; the crown is wider than the head, the brim droops/waves per azimuth.
    const yAt = (az: number) => ys + tiltF * Math.cos(az);
    const seat = (az: number) => faceR(e, az, yAt(az)) + .013;
    const cw = (az: number) => seat(az) + .012;
    // Profile rows: brim underside (seat → rim), rim, brim top (rim → crown), crown wall, crown top.
    const nb = P(2, 4, 5);
    const prof: [number, number][] = [];
    for (let j = 0; j <= nb; j++) prof.push([j / nb, -1]);           // underside, normalised 0 (seat) → 1 (rim)
    prof.push([1.02, 0]);                                            // rim edge
    for (let j = nb; j >= 0; j--) prof.push([j / nb, 1]);            // top
    for (const [h, sh] of [[.04, .99], [.08, .95], [.106, .8]]) prof.push([2 + sh, h]); // crown wall (2 + width factor)
    prof.push([0 + 2, .1]);
    const brimY = (az: number, t: number) => {
      const droop = fisher ? -.006 * Math.cos(az) + .007 * Math.sin(az * 3) : -.012 - .03 * ss(.5, 2.5, Math.abs(Math.atan2(Math.sin(az), Math.cos(az)))) - .008 * Math.sin(az * 3 + 1);
      return yAt(az) + droop * t * t;
    };
    const ragged = (az: number) => fisher ? 0 : .012 * hash(Math.round(az * 6));
    const warp = (az: number, a: number, b: number, j: number): [number, number] => {
      if (a >= 2) { // crown
        const w = a - 2, h = b, top = j === prof.length - 1;
        return [top ? 0 : cw(az) * w * (1 + (fisher ? 0 : .04 * Math.sin(az * 2))), (top ? ys : yAt(az)) + h + (fisher ? .003 : .006) - (top ? (fisher ? .012 : .008) : 0)];
      }
      if (b === 0) return [R + ragged(az) + .004, brimY(az, 1) + .001];
      const rr = lerp(seat(az) - (b < 0 ? .002 : -.006), R + ragged(az), a), th = fisher ? .0045 : .006;
      return [rr, brimY(az, a) + (b < 0 ? -th : th)];
    };
    const nu = P(10, 24, 32);
    const g = (mask?: (i: number, j: number) => boolean, pole = true) => latheGeo(pole ? prof : prof.slice(0, -1), nu, { warp, mask, pole });
    if (fisher && r.detail) {
      // Woven straw: two-tone checker on the brim and crown.
      put(g((i, j) => (i + j) % 2 === 0), straw, 'wood');
      put(g((i, j) => (i + j) % 2 === 1, false), straw2, 'wood');
    } else put(g(), straw, fisher ? 'wood' : 'cloth');
    // Hat band.
    const band = latheGeo([[1, .012], [1.03, .015], [1.03, .036], [1, .039]], nu, { warp: (az, a, b) => [cw(az) * a * .985, yAt(az) + b] });
    put(band, fisher ? c.accent : rope, 'cloth');
    if (fisher) {
      // Ribbon bow and a little posy of flowers on the left side.
      const bp = facePt(e, 1.2, yAt(1.2) + .026, .03);
      for (const side of [-1, 1]) lock(c.accent, [bp, add3(bp, [.004, .012 * side, side * .02]), add3(bp, [.01, side * .004, side * .03])], { w: .01, th: .4, root: .8, tip: .6 }, k.SHORT, 'cloth');
      if (r.detail) lock(c.accent, [bp, add3(bp, [.015, -.03, -.01]), add3(bp, [.02, -.06, -.02])], { w: .009, th: .3, tip: .4 }, k.SHORT, 'cloth');
      for (const [da, dy, col] of (r.detail ? [[-.25, .01, '#e7c74a'], [-.08, .02, '#f2ecd9'], [.12, .012, '#d9893f']] : [[-.08, .02, '#e7c74a']]) as [number, number, string][]) {
        const fp = facePt(e, 1.2 + da, yAt(1.2 + da) + .028 + dy * .3, .033);
        s.paint(col, H, 'cloth').star(fp[0], fp[1], fp[2], .016, 1.2 + da, -.2);
        if (r.detail) s.paint('#8a5a2a', H, 'cloth').ell(fp[0] + .003, fp[1], fp[2], .005, .005, .005);
      }
    } else if (r.detail) {
      // Shells and a starfish on the band.
      for (const [az, col] of [[.5, '#ddcdb0'], [.9, '#c9b28c'], [-.7, '#d8c4a0']] as [number, string][]) {
        const p = facePt(e, az, yAt(az) + .03, .028);
        s.paint(col, H, 'cloth').ell(p[0], p[1], p[2], .014, .011, .008);
      }
      const sp = facePt(e, -1.4, yAt(-1.4) + .03, .03);
      s.paint('#b98a5e', H, 'cloth').star(sp[0], sp[1], sp[2], .018, -1.4, 0);
    }
  }

  if (is('saboteur')) hood(k, c.coat);

  if (is('quartermaster')) {
    // Gold headband around the hairline, rising under the puff at the back.
    put(bandGeo(e, { y: (az) => 1.968 + .034 * (1 - Math.cos(az)) / 2, gap: () => .012, h: .012, t: .006, nu: P(10, 20, 26), rad: P(4, 5, 6) }), gold, 'metal');
    // Round spectacles: rims, bridge over the nose and temple arms back over the ears (lens plane in front of HEAD.rz).
    const z = e.rz + .027, ex = HEAD.eyeX + .002, ey = HEAD.eyeY - .002, rr = .026;
    for (const side of [-1, 1]) {
      s.paint(gold, H, 'metal').ring(side * ex, ey, z - Math.abs(ex) * .12, rr, .0032, 1, 1, 0, side * -.12);
      lock(gold, [[side * (ex + rr * .96), ey + .004, z - .012], [side * (e.rx - .008), ey + .008, z - .045], [side * (e.rx + .004), ey + .01, .03], [side * (e.earX + .004), HEAD.earY + .048, -.004], [side * (e.earX + .0), HEAD.earY + .02, -.03]],
        { w: .0028, th: 1, root: 1, tip: .8, full: .1 }, k.SHORT, 'cloth');
    }
    put(lockGeo([[-ex + rr * .9, ey + .006, z - .004], [0, ey + .013, z + .004], [ex - rr * .9, ey + .006, z - .004]], { w: .0028, th: 1, root: 1, tip: .9, full: .1, ...k.SHORT }), gold, 'metal');
  }

  if (is('shipwright')) {
    // Red kerchief over the crown and back, knotted at the nape with two tails; work goggles pushed up on the forehead.
    const edge = table([[0, .3], [.8, .5], [1.35, 1.0], [1.9, 1.6], [2.5, 2.0], [PI, 2.12]]);
    const kc = c.accent;
    put(gridGeo(P(10, 20, 26), P(3, 5, 7), (u, v) => {
      const az = PI + u * PI * 2, w = (v + 1 / 6) / (1 + 1 / 6), pol = w * edge(az);
      return skullPt(e, az, pol, .028 + .003 * Math.sin(az * 6 + pol * 4) * w - .007 * ss(.85, 1, w));
    }, { wrapU: true, poleStart: skullPt(e, 0, 0, .029) }), kc, 'cloth');
    // Rolled hem along the kerchief edge.
    const hem: V3[] = [];
    for (let j = 0, n = P(8, 14, 18); j <= n; j++) { const az = -PI * .98 + j / n * PI * 1.96; hem.push(skullPt(e, az, edge(az), .02)); }
    if (r.detail) lock(tint(kc, .85), hem, { w: .006, th: 1, root: 1, tip: 1, full: .05 }, { seg: P(5, 16, 24), rad: P(3, 4, 5) }, 'cloth');
    const kn = skullPt(e, PI, 2.0, .03);
    for (const side of [-1, 1]) {
      lock(kc, [kn, add3(kn, [side * .022, .006, -.012]), add3(kn, [side * .032, -.006, -.006])], { w: .013, th: .65, root: .8, tip: .45 }, k.SHORT, 'cloth');
      lock(tint(kc, side > 0 ? .85 : 1), [kn, add3(kn, [side * .02, -.04, -.03]), add3(kn, [side * .04, -.09, -.045]), add3(kn, [side * .03, -.12, -.04])],
        { w: .018, th: .3, root: .7, tip: .3, full: .3, pow: 1 }, k.SHORT, 'cloth');
    }
    // Goggles: leather cups with brass rims and teal lenses, seated on the forehead's normal, joined by a strap.
    const gy = 1.946, gx = .062;
    for (const side of [-1, 1]) {
      const az = Math.asin(gx / faceR(e, 0, gy)), p = skullAtY(e, side * az, gy, .001), n = skullN(e, p);
      if (r.detail) {
        put(along(latheGeo([[.02, -.004], [.029, .001], [.031, .014], [.029, .02], [.024, .021]], P(7, 12, 14)), p, n), leather, 'leather');
        put(along(latheGeo([[.0235, .019], [.031, .018], [.033, .023], [.03, .027], [.023, .026]], P(7, 12, 14)), p, n), '#b08a3e', 'metal');
      } else put(along(latheGeo([[.02, -.004], [.031, .006], [.031, .024], [.024, .026]], 7), p, n), '#b08a3e', 'metal');
      put(along(latheGeo([[.023, .024], [.012, .0265], [0, .027]], P(6, 12, 14), { pole: true }), p, n), '#5d9aa6', 'metal');
    }
    const sy = (az: number) => lerp(gy, 1.915, ss(.6, PI, Math.abs(Math.atan2(Math.sin(az), Math.cos(az)))));
    put(bandGeo(e, { y: sy, gap: (az) => lerp(.004, .03, ss(.8, 1.6, Math.abs(Math.atan2(Math.sin(az), Math.cos(az))))), h: .0085, t: .005, nu: P(8, 16, 22), rad: P(3, 4, 5), az0: .82, az1: 2 * PI - .82 }), leather, 'leather');
    if (r.detail) lock(leather, [skullAtY(e, -.32, gy, .008), skullAtY(e, 0, gy + .004, .012), skullAtY(e, .32, gy, .008)], { w: .006, th: .6, root: 1, tip: 1, full: .1 }, k.SHORT, 'cloth');
  }
}

/** Saboteur's deep hood: outer and inner shells with a rolled rim around the face opening, drape folds, a drooping back
 *  peak, and a cowl that flares over the shoulder mantle (reference-body.ts, top ring r = .10 at y = 1.66). */
export function hood(k: Kit, coat: string) {
  const { e, P, put } = k;
  const rows: number[] = P([2.0, 1.92, 1.8, 1.7, 1.6], [2.012, 1.985, 1.94, 1.88, 1.82, 1.76, 1.70, 1.65, 1.6],
    [2.018, 2.0, 1.985, 1.96, 1.92, 1.88, 1.84, 1.80, 1.76, 1.72, 1.69, 1.655, 1.62, 1.585]);
  const open = table([[1.66, 0], [1.69, .42], [1.74, .9], [1.82, 1.04], [1.9, 1.0], [1.95, .78], [1.985, .3], [2.0, 0]], false);
  const nu = P(10, 18, 26);
  const pt = (az: number, y: number, inset: number): V3 => {
    let p: V3;
    if (y >= 1.74) p = skullAtY(e, az, Math.min(y, e.top + .02), .034 - inset);
    else {
      // Cowl: from the skull at 1.74 out over the neck to the mantle radius at the shoulders.
      const t = ss(1.74, 1.585, y), a = skullAtY(e, az, 1.74, .034 - inset), sx = Math.sin(az), cz = Math.cos(az);
      const rx = lerp(Math.abs(a[0]), Math.abs(sx) * (.185 - inset), t), rz = lerp(Math.abs(a[2]), Math.abs(cz) * (.15 - inset) + (cz > 0 ? .0 : .01), t);
      p = [Math.sign(sx) * rx, y, Math.sign(cz) * rz + (cz > 0 ? .012 * t : 0)];
    }
    // Back peak: the crown pulls back and down into a soft point.
    const back = Math.exp(-(((Math.abs(Math.atan2(Math.sin(az), Math.cos(az))) - PI) / .7) ** 2)) * ss(1.86, 2.02, y);
    p = add3(p, [0, -.01, -1], back * .06);
    // Drape folds, deeper towards the shoulders.
    const fold = .006 * Math.sin(az * 7 + y * 30) * ss(1.95, 1.62, y);
    const n = norm3([p[0], 0, p[2]]);
    return add3(p, n, fold);
  };
  const shell = (inset: number) => gridGeo(nu + 1, rows.length, (u, _v, _i, j) => {
    const y = rows[j], o = open(y), az = o + u * (PI * 2 - 2 * o);
    return pt(az, y, inset);
  }, { poleStart: [0, e.top + .036 - inset, -.012] });
  put(shell(0), coat, 'cloth');
  if (k.L) put(shell(.008), tint(coat, .62), 'cloth');
  // Rolled rim: up the left edge of the opening, over the brow, down the right edge.
  const rim: V3[] = [];
  const edgeRows = rows.filter(y => open(y) > 0);
  for (let j = edgeRows.length - 1; j >= 0; j--) rim.push(pt(open(edgeRows[j]), edgeRows[j], .004));
  rim.push(pt(0, 1.998, .004));
  for (let j = 0; j < edgeRows.length; j++) rim.push(pt(-open(edgeRows[j]), edgeRows[j], .004));
  k.lock(tint(coat, 1.12), rim, { w: .0075, th: .9, root: 1, tip: 1, full: .05 }, { seg: P(8, 16, 22), rad: P(3, 4, 5) }, 'cloth');
}


/**
 * The video captain's hair and facial hair: dark hair going grey at the temples, receding, swept back over the ears and
 * hanging behind to the collar; a salt-and-pepper goatee and moustache (stubble is a skin patch in reference-head.ts).
 */
function seaCaptainHair(k: Kit, r: RefCtx): void {
  const { e, P, put, lock, hairline } = k, hair = r.c.hair, dark = tint(hair, .8), grey = '#6e6963', salt = '#5f5a54', pepper = '#3a3531';
  const edge = hairline([[0, 1.932], [.35, 1.926], [.7, 1.902], [1.1, 1.884], [1.4, 1.873], [1.8, 1.86], [2.05, 1.78], [2.5, 1.70], [PI, 1.66]]);
  put(capGeo(e, { nu: P(10, 20, 28), nv: P(4, 6, 8), edge, thick: (_az, pol) => .011 + .011 * ss(1.7, .4, pol) }), hair);
  // Temples and sides, grey-streaked, combed back over the ears.
  for (const side of [-1, 1]) for (const [j, az, yEnd, w] of P([[0, 1.55, 1.79, .024]], [[0, 1.45, 1.80, .022], [1, 1.75, 1.76, .026]], [[0, 1.35, 1.815, .02], [1, 1.6, 1.79, .022], [2, 1.85, 1.75, .026], [3, 2.1, 1.7, .028]]) as [number, number, number, number][])
    lock(j % 3 === 1 ? grey : hair, fall(e, side * az, .95, side * (az + .25), 1.62, .012, Math.max(yEnd, 1.74), { flare: .06, wave: .006, ph: j }), { w, th: .5, root: .8, tip: .1 }, k.SHORT);
  // Back: dark hair falling from under the hat to the collar, in loose waves.
  const backs: [number, number, number][] = P([[2.4, 1.62, .034], [3.0, 1.60, .04]], [[1.9, 1.66, .03], [2.4, 1.62, .034], [2.8, 1.6, .036], [3.1, 1.58, .04]], [[1.85, 1.67, .028], [2.15, 1.64, .03], [2.45, 1.615, .033], [2.75, 1.6, .035], [3.0, 1.585, .038], [3.2, 1.58, .04]]);
  let j = 0;
  for (const side of [-1, 1]) for (const [az, yEnd, w] of backs) { j++; lock(j % 5 === 0 ? grey : j % 2 ? hair : dark, fall(e, side * az, 1.2, side * (az + .04), 1.78, .016, yEnd, { flare: .12, wave: .012, waves: 1.3, ph: j, nH: 5 }), { w, th: .5, root: .8, tip: .12 }); }
  // Goatee: a soft grey-streaked chin beard that tapers to a rounded point, joined to a drooping moustache.
  softGoatee(k, { base: '#706c66', streak: '#85827c', dark: '#64605b' });
  for (const side of [-1, 1]) {
    moustache(k, '#85827d', side, [[.004, 1.776, .012], [.03, 1.772, .017], [.054, 1.756, .015], [.063, 1.738, .012]], .0125);
    if (r.detail) moustache(k, pepper, side, [[.008, 1.781, .006], [.036, 1.776, .012], [.058, 1.760, .011]], .0085);
    // Moustache ends run down the mouth corners into the goatee (a circle beard).
    k.lock('#77736d', [facePt(e, side * .5, 1.742, .013), facePt(e, side * .45, 1.716, .014), facePt(e, side * .34, 1.69, .014)], { w: .0095, th: .6, root: .9, tip: .5, full: .5, out: () => [0, -.1, 1] }, k.SHORT);
  }
}

/**
 * Soft goatee on the face surface from the lip to the chin: a smooth shell narrowing toward a rounded U-shaped end (no
 * separate points), over which a few wide, blunt, overlapping tufts in two greys and a dark under-tone lie in layers.
 */
export function softGoatee(k: Kit, c: { base: string; streak: string; dark: string }): void {
  const { e, P, put } = k, j = e.jaw, yBot = j.cy - j.ry + .004;
  const azW = .46;
  const sm = (x: number) => x * x * (3 - 2 * x);
  const at = (uu: number, v: number, extra = 0): V3 => {
    const aa = Math.abs(uu), a = uu * azW * (1 - .42 * sm(v)) * (1 - .1 * v);
    const yTop = 1.733 + .03 * aa * aa;
    const end = 1.618 + (1.708 - 1.618) * Math.pow(aa, 1.7);                      // U-shaped lower edge, lowest in the middle
    const y = lerp(yTop, end, Math.pow(v, .9));
    const tuck = 1 - sm(clamp((aa - .78) / .22));                                 // edges sink into the skin
    // The top rows ease from slightly sunk (-3 mm) to the full shell over the first quarter, so the upper edge feathers into the
    // skin along a smooth line instead of stepping out at the first row (which read as a jagged lip).
    const th = (-.003 * (1 - ss(0, .26, v)) + (.007 + .013 * ss(0, .5, v) * (1 - .35 * aa)) * ss(0, .3, v)) * (.2 + .8 * tuck) + extra;
    const yy = Math.max(y, yBot), base = faceR(e, a, yy);
    return [Math.sin(a) * (base + th), y, Math.cos(a) * (base + th) + .006 * v * (1 - aa)];
  };
  const nu = P(7, 11, 15), nv = P(5, 8, 11);
  put(gridGeo(nu, nv, (u, v) => at(u * 2 - 1, v)), c.base);
  // Layered tufts: [azimuth, root y, end y, half width, layer offset, colour]. Wide and blunt (tip .45) so the edge stays soft.
  const tufts: [number, number, number, number, number, string][] = [
    [0, 1.728, 1.62, .026, .016, c.streak], [-.17, 1.726, 1.634, .02, .02, c.base], [.17, 1.726, 1.636, .02, .02, c.streak],
    [-.33, 1.732, 1.665, .016, .017, c.dark], [.33, 1.732, 1.668, .016, .017, c.base], [0, 1.722, 1.642, .016, .027, c.dark],
  ];
  const nT = P(2, 4, 6);
  tufts.slice(0, nT).forEach(([az, y0, y1, w, off, col]) => {
    const pts: V3[] = [0, .35, .7, 1].map(q => {
      const y = lerp(y0, y1, q), a = az * (1 - .45 * q), yy = Math.max(y, yBot);
      const p = facePt(e, a, yy, off * (.6 + .5 * Math.sin(q * 1.6)) + .004);
      return [p[0], y, p[2] + .004 * q];
    });
    put(lockGeo(pts, { w, th: .85, seg: P(3, 4, 6), rad: P(3, 5, 6), root: .8, tip: .5, full: .3, pow: 1.2, out: () => [0, .35, 1] }), col);
  });
}

/**
 * The video captain's black leather tricorn (garments.hat) with a brass pin and a feather on the feather bone, the black
 * bandana underneath and its two cloth tails hanging behind from a nape knot (tail bones, so they swing).
 */
function seaCaptainHat(k: Kit): void {
  const { s, e, P, put } = k, H = B.head;
  hat(s, e, {
    style: 'tricorn', colour: PAL.hat, band: '#1b1716', edge: '#4a3f38', seat: 1.955, crown: .086, crownTop: .9,
    // Three distinct corners (peak at the front, one over each ear-back), the sides turned up and pinned against the crown.
    brim: { reach: .222, lift: .082, droop: .014, sharp: 3.4, fold: .0 },
    put: (g, col, surf = 'cloth') => put(g, col, surf),
    onPin: (p) => feather(s, B.feather, p, [.2, .65, -.72], .13, '#171413', '#34302c'),
  });
  const black = '#171615';
  put(bandGeo(e, { y: (az) => 1.926 + .012 * (1 - Math.cos(az)) / 2, gap: () => .005, h: .014, t: .007, nu: P(10, 20, 26), rad: P(4, 5, 6) }), black, 'cloth');
  const kn = skullAtY(e, PI, 1.80, .03);
  put(new T.SphereGeometry(1, P(5, 7, 8), P(4, 5, 6)).scale(.022, .017, .017).translate(kn[0], kn[1], kn[2] - .004), black, 'cloth');
  for (const side of [-1, 1]) {
    const bone = side > 0 ? B.tailL : B.tailR;
    const tail = (dx: number, len: number, w: number, sway: number, col: string) =>
      s.paint(col, bone, 'cloth').add(lockGeo([kn, add3(kn, [side * dx * .5, -.05, -.036]), add3(kn, [side * (dx + sway * .5), -len * .55, -.062]), add3(kn, [side * (dx + sway), -len, -.075])],
        { w, th: .22, seg: P(4, 7, 9), rad: P(3, 4, 5), root: .7, tip: .28, full: .3, pow: 1, out: () => [0, 0, -1] }), 0, 0, 0);
    tail(.02, .32, .021, .018, black);
    tail(.034, .22, .017, .03, '#232120');
  }
  void H;
}

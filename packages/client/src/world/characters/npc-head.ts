// Hair, facial hair and headwear for the wardrobe NPCs (npc-outfits.ts): twelve hair styles, seven beard styles and eighteen
// hats / scarves, placed on the frozen head envelope with the same helpers as reference-hair.ts (which dispatches here when a
// variant carries an outfit). Hat and hair choices never cover the eyes, brows or mouth (archetypes.test.ts checks it).
import * as T from 'three';
import { B } from './rig';
import { HEAD, type RefCtx } from './sculpt';
import { PAL, hat, ELBOW as _E } from './garments';
import type { HairKind, BeardKind, NpcOutfit } from './npc-outfits';
import {
  add3, bandGeo, capGeo, clamp, faceR, facePt, gridGeo, hash, latheGeo, lerp, lockGeo, norm3, polAt, skullAtY, skullN, skullPt, ss, table, type V3,
} from './hair-geo';
import { along, beard, beardLocks, braid, curlBall, fall, hood, kit, moustache, patch, ribbon, ringlet, softGoatee, tint, type Kit } from './reference-hair';

const PI = Math.PI, H = B.head;
void _E;
const mixc = (a: string, b: string, t: number) => new T.Color(a).lerp(new T.Color(b), t).getStyle();
/** Standard hairline: [azimuth, height] pairs (forehead .. nape). */
const EDGE: [number, number][] = [[0, 1.964], [.5, 1.954], [.9, 1.925], [1.25, 1.885], [1.45, 1.875], [1.8, 1.872], [2.05, 1.79], [2.5, 1.72], [PI, 1.70]];

export function npcHair(r: RefCtx): void {
  const k = kit(r), o = r.c.outfit!, hair = r.c.hair, light = tint(hair, 1.16), dark = tint(hair, .78);
  hairStyle(k, r, o.hair, hair, light, dark, o);
  facialHair(k, r, o.beard, hair, light);
}

/** Recolour a just-added skin part by height: `crown` (warm, slightly lifted skin) above y1 grading to `edge` (stubble shadow) at y0. */
function gradeScalp(g: T.BufferGeometry, skin: string, edge: string, y0: number, y1: number): void {
  const pos = g.getAttribute('position'), col = g.getAttribute('color');
  const crown = new T.Color(skin).lerp(new T.Color('#e9a982'), .01), lo = new T.Color(edge), c = new T.Color();
  for (let i = 0; i < pos.count; i++) {
    const f = ss(y0, y1, pos.getY(i)), n = .975 + .025 * Math.sin(pos.getX(i) * 211 + pos.getZ(i) * 167 + pos.getY(i) * 97);
    c.copy(lo).lerp(crown, f).multiplyScalar(n);
    col.setXYZ(i, c.r, c.g, c.b);
  }
  col.needsUpdate = true;
}

function hairStyle(k: Kit, r: RefCtx, style: HairKind, hair: string, light: string, dark: string, o: NpcOutfit): void {
  const { e, P, put, lock, hairline } = k;
  const capRes = { nu: P(10, 18, 26), nv: P(4, 5, 7) };
  const edge = hairline(EDGE);
  const cap = (thick: (az: number, pol: number) => number, ed = edge, col = hair) => put(capGeo(e, { ...capRes, edge: ed, thick }), col);
  switch (style) {
    case 'bald': {
      // A thin fringe round the back and sides, none on top.
      const bot = table([[1.3, 1.85], [1.5, 1.865], [1.8, 1.865], [2.05, 1.79], [2.5, 1.725], [PI, 1.705]]);
      put(patch(e, { a0: 1.3, a1: 2 * PI - 1.3, top: table([[1.3, 1.9], [1.8, 1.92], [PI, 1.93]]), bot, thick: () => .011, nu: P(8, 14, 20), nv: P(3, 4, 5) }), hair);
      return;
    }
    case 'shaved': {
      // A shaved scalp is the face's own warm skin with a faint blue-grey stubble shadow toward the hairline, not a flat patch:
      // the colour grades from the crown (skin, a touch warmer) to the edge (skin pulled toward the hair) and varies a little.
      // Finer around the rim than the hair caps (the edge is a long visible line on a bare scalp) and the rim itself takes the face's own tone.
      put(capGeo(e, { nu: P(14, 30, 44), nv: P(4, 6, 8), edge: hairline([[0, 1.935], [.6, 1.93], [1.2, 1.89], [1.5, 1.88], [2.1, 1.8], [PI, 1.74]]), thick: () => .0065 }), r.c.skin, 'skin');
      gradeScalp(r.s.parts[r.s.parts.length - 1], r.c.skin, mixc(r.c.skin, hair, .07), 1.88, 1.97);
      return;
    }
    case 'cropped': cap(() => .009, hairline([[0, 1.95], [.6, 1.94], [1.2, 1.9], [1.5, 1.884], [2.1, 1.8], [PI, 1.74]])); return;
    case 'short': {
      cap((az, pol) => .013 + .004 * Math.sin(az * 7) * Math.sin(pol * 5));
      if (r.detail) for (const side of [-1, 1]) lock(side > 0 ? hair : light, fall(e, side * 1.0, 1.0, side * 1.5, 1.45, .014, 1.84, { flare: .04 }), { w: .02, th: .5, tip: .2 }, k.SHORT);
      return;
    }
    case 'long': {
      cap((_az, pol) => .014 + .01 * ss(1.6, .4, pol));
      for (const side of [-1, 1]) for (const [az, yEnd] of P([[2.0, 1.55]], [[1.35, 1.66], [2.1, 1.55]], [[1.3, 1.68], [1.8, 1.6], [2.3, 1.55]]) as [number, number][])
        lock(az > 1.5 ? hair : light, fall(e, side * (az - .2), 1.1, side * az, 1.65, .016, yEnd, { flare: .12, wave: .01, waves: 1.3, ph: az }), { w: az > 1.6 ? .034 : .026, th: .45, root: .8, tip: .15 });
      for (const a of P([PI], [PI - .4, PI + .4], [PI - .6, PI, PI + .6])) lock(hair, fall(e, a, .8, a, 1.7, .016, 1.52, { flare: .1, wave: .01, ph: a }), { w: .04, th: .45, root: .8, tip: .15 });
      return;
    }
    case 'braid': {
      cap((_az, pol) => .013 + .005 * ss(1.4, .4, pol));
      const b0 = skullPt(e, PI, polAt(e, 1.80), .022);
      braid(k, hair, [b0, [0, 1.70, -.152], [.006, 1.60, -.2], [.012, 1.48, -.255]], .034, P(5, 8, 11));
      ribbon(k, r.c.accent, [.012, 1.47, -.258]);
      lock(hair, [[.012, 1.46, -.26], [.014, 1.42, -.272], [.01, 1.39, -.278]], { w: .016, th: .6, root: .8 }, k.SHORT);
      return;
    }
    case 'ponytail': {
      cap(() => .012);
      const tie = skullPt(e, PI, polAt(e, 1.9), .024);
      for (const [dx, len, w] of P([[0, .22, .03]], [[-.012, .2, .022], [.012, .22, .022]], [[-.016, .19, .02], [0, .23, .022], [.016, .2, .02]]) as [number, number, number][])
        lock(dx > 0 ? light : hair, [tie, add3(tie, [dx, -.04, -.06]), add3(tie, [dx * 1.4, -.12, -.075]), add3(tie, [dx * 1.2, -len, -.06])], { w, th: .6, root: .6, tip: .1, full: .3 });
      r.s.paint(r.c.accent, H, 'cloth').ring(tie[0], tie[1] - .01, tie[2] - .004, .017, .006, 1, 1, PI / 2 + .6);
      return;
    }
    case 'topknot': {
      cap(() => .008, hairline([[0, 1.94], [.7, 1.935], [1.2, 1.905], [1.5, 1.888], [2.1, 1.8], [PI, 1.74]]));
      const c: V3 = [0, 2.082, -.012];
      put(curlBall(c, .05, P(6, 8, 10), P(4, 5, 7), 3), hair);
      r.s.paint(r.c.accent, H, 'cloth').ring(c[0], c[1] - .042, c[2], .037, .0055, 1, 1, PI / 2);
      return;
    }
    case 'curly': {
      cap((az, pol) => .018 + .008 * ss(1.6, .4, pol) + .004 * Math.sin(az * 8) * Math.sin(pol * 7));
      const n = P(8, 14, 22);
      for (let j = 0; j < n; j++) {
        const az = j * 2.39996, a = Math.atan2(Math.sin(az), Math.cos(az)), pol = Math.acos(1 - (j + .5) / n) * (edge(a) - .12) / (PI / 2);
        const c = skullPt(e, a, pol, .026);
        put(curlBall(c, .026 + .006 * hash(j), P(5, 6, 7), P(4, 4, 5), j), j % 3 ? hair : light);
      }
      return;
    }
    case 'bun': {
      cap((_az, pol) => .012 + .004 * ss(1.4, .4, pol), hairline([[0, 1.956], [.6, 1.95], [1.2, 1.9], [1.5, 1.88], [2.1, 1.79], [PI, 1.74]]));
      const c: V3 = [0, 1.89, -.146];
      put(curlBall(c, .052, P(6, 8, 10), P(4, 5, 7), 5), hair);
      r.s.paint(r.c.accent, H, 'cloth').ring(c[0], c[1], c[2] + .036, .046, .005, 1, 1, .2);
      return;
    }
    case 'bob': {
      cap((_az, pol) => .014 + .006 * ss(1.4, .4, pol));
      for (const side of [-1, 1]) for (const [az, w] of P([[1.9, .05]], [[1.45, .034], [2.25, .04]], [[1.4, .03], [1.85, .034], [2.4, .036]]) as [number, number][])
        lock(az > 2 ? hair : light, fall(e, side * (az - .2), 1.0, side * az, 1.62, .016, 1.7, { flare: .16, curl: -.02 }), { w, th: .5, root: .8, tip: .5, full: .4 });
      return;
    }
    case 'wispy': {
      // Thin, straggly hair at the sides and back (crown mostly bare).
      put(patch(e, { a0: 1.0, a1: 2 * PI - 1.0, top: () => 1.935, bot: table([[1.0, 1.9], [1.3, 1.88], [1.8, 1.872], [2.05, 1.79], [2.5, 1.72], [PI, 1.70]]), thick: () => .007, nu: P(8, 14, 20), nv: P(3, 4, 5), topTuck: false }), hair);
      const n = P(5, 8, 12);
      for (let j = 0; j < n; j++) {
        const side = j % 2 ? 1 : -1, a = lerp(1.2, 3.0, Math.floor(j / 2) / Math.max(1, n / 2 - 1)), yEnd = 1.56 - .04 * hash(j * 3.1);
        lock(j % 3 ? hair : light, fall(e, side * (a - .15), polAt(e, 1.94), side * a, polAt(e, 1.87), .014, yEnd, { wave: .012, waves: 2.2, ph: j, flare: .14 }), { w: .012, th: .5, root: .8, tip: .1 }, k.SHORT);
      }
      return;
    }
  }
  void dark; void o; void ringlet; void norm3; void clamp;
}

function facialHair(k: Kit, r: RefCtx, style: BeardKind, hair: string, light: string): void {
  const { e, P, put } = k;
  const stubble = mixc(r.c.skin, hair, .45);
  switch (style) {
    case 'none': return;
    case 'stubble':
      beard(k, stubble, { azMax: 1.32, nu: P(7, 12, 16), nv: P(4, 5, 6), jut: 0, top: table([[0, 1.733], [.34, 1.738], [.55, 1.77], [.8, 1.80], [1.1, 1.835], [1.32, 1.855]]), bottom: table([[0, 1.66], [.6, 1.68], [1.2, 1.72]]), thick: () => .0026 });
      return;
    case 'full': {
      const cols = beard(k, hair, {
        azMax: 1.42, nu: P(7, 12, 16), nv: P(5, 8, 10), jut: .02, clump: .08,
        top: table([[0, 1.733], [.3, 1.738], [.48, 1.772], [.65, 1.80], [1.1, 1.815], [1.42, 1.85]]), bottom: table([[0, 1.585], [.6, 1.61], [1.1, 1.65]]), thick: (az) => .02 - .006 * Math.abs(az) / 1.42,
      });
      beardLocks(k, light, cols, P([], [3, 6, 9], [3, 5, 7, 9, 11]), .3, .016, -.004);
      for (const side of [-1, 1]) moustache(k, hair, side, [[.004, 1.777, .01], [.03, 1.772, .016], [.058, 1.762, .012], [.075, 1.775, .006], [.072, 1.792, .004]], .012);
      return;
    }
    case 'long': {
      const cols = beard(k, hair, {
        azMax: 1.3, nu: P(7, 12, 16), nv: P(6, 9, 12), jut: .05, clump: .12,
        top: table([[0, 1.733], [.3, 1.738], [.48, 1.77], [.8, 1.8], [1.3, 1.83]]), bottom: table([[0, 1.42], [.4, 1.45], [.8, 1.52], [1.2, 1.62]]), thick: (az, v) => (.022 - .007 * Math.abs(az) / 1.3) * (.7 + .3 * ss(0, .4, v)),
      });
      beardLocks(k, light, cols, P([3], [2, 4, 6, 8], [2, 4, 6, 8, 10, 12]), .3, .016, -.006);
      for (const side of [-1, 1]) moustache(k, light, side, [[.004, 1.777, .012], [.032, 1.772, .018], [.056, 1.756, .014], [.064, 1.73, .01]], .012);
      return;
    }
    case 'mutton': {
      // Sideburns widening to chops along the jaw, joined by a thin moustache; chin shaved.
      for (const side of [-1, 1]) put(patch(e, { a0: side > 0 ? 1.06 : -1.5, a1: side > 0 ? 1.5 : -1.06, top: table([[1.06, 1.89], [1.5, 1.87]], false), bot: table([[1.06, 1.775], [1.5, 1.74]], false), thick: () => .016, nu: P(4, 6, 8), nv: P(3, 4, 5), topTuck: false }), hair);
      for (const side of [-1, 1]) moustache(k, hair, side, [[.004, 1.777, .01], [.03, 1.772, .015], [.058, 1.76, .012], [.07, 1.752, .006]], .0105);
      return;
    }
    case 'moustache':
      for (const side of [-1, 1]) {
        moustache(k, hair, side, [[.004, 1.777, .01], [.03, 1.773, .016], [.058, 1.762, .013], [.076, 1.748, .008], [.08, 1.735, .005]], .0115);
        if (r.detail) moustache(k, light, side, [[.01, 1.781, .006], [.04, 1.776, .012], [.062, 1.762, .01]], .006);
      }
      return;
    case 'goatee':
      softGoatee(k, { base: tint(hair, .95), streak: tint(hair, 1.2), dark: tint(hair, .78) });
      for (const side of [-1, 1]) moustache(k, hair, side, [[.004, 1.777, .01], [.03, 1.772, .016], [.056, 1.758, .013], [.062, 1.74, .01]], .0105);
      return;
  }
}

// ───────── headwear ─────────

export function npcHeadwear(r: RefCtx): void {
  const k = kit(r), { s, e, P, put, lock } = k, o = r.c.outfit!, col = o.hatColour, band = o.hatBand;
  const seat0 = 1.955, R = (az: number, y = seat0) => faceR(e, az, y);
  const nu = P(9, 22, 30);
  const dome = (az: number, base: number, pad: number) => R(az, base) + pad;
  const hatKind = s.low && (o.hat === 'bicorne' || o.hat === 'tricorn') ? 'felt' : o.hat;
  switch (hatKind) {
    case 'none': break;
    case 'cap': {
      // Soft flat cap: a low crown pulled forward over a short peak.
      put(latheGeo([[1.0, .004], [1.03, .03], [1.1, .058], [.95, .086], [.5, .104], [0, .108]], nu, { pole: true, warp: (az, rr, y) => [R(az, seat0 + y) * rr + .012 + (rr > .9 ? .006 * Math.cos(az) : 0), seat0 + y + .012 * Math.cos(az) * ss(.0, .09, y)] }), col, 'cloth');
      put(latheGeo([[1.0, .0], [1.0, .012]], nu, { warp: (az, rr, y) => [R(az, seat0) * rr + .014, seat0 + y] }), band, 'cloth');
      put(latheGeo([[R(0) + .014, 0], [R(0) + .075, -.014], [R(0) + .078, -.008], [R(0) + .014, .008]], P(6, 8, 10), { mask: (i) => { const a = i / P(6, 8, 10) * PI * 2; return Math.min(a, PI * 2 - a) < 1.0; }, warp: (az, rr, y) => [rr, seat0 - .002 + y] }), tint(col, .82), 'cloth');
      break;
    }
    case 'straw':
      hat(s, e, { style: 'wide-straw', colour: col, band: o.extraColour, put: (g, c, sf = 'cloth') => put(g, c, sf === 'cloth' ? 'wood' : sf) });
      break;
    case 'bicorne':
      hat(s, e, { style: 'bicorne', colour: col, band, edge: tint(col, 1.5), seat: seat0, crown: .09, crownTop: .85, brim: { reach: .2, lift: .07, sharp: 2.4 }, pin: true, put: (g, c, sf = 'cloth') => put(g, c, sf) });
      break;
    case 'tricorn':
      hat(s, e, { style: 'tricorn', colour: col, band, put: (g, c, sf = 'cloth') => put(g, c, sf) });
      break;
    case 'kerchief': case 'coif': case 'bonnet': scarfLike(k, r, hatKind, col, band); break;
    case 'headband': {
      put(bandGeo(e, { y: (az) => 1.935 + .016 * (1 - Math.cos(az)) / 2, gap: () => .006, h: .022, t: .009, nu: P(10, 20, 28), rad: P(4, 6, 6) }), col, 'cloth');
      const kn = skullAtY(e, PI - .5, 1.945, .03);
      if (!s.low) for (const side of [-1, 1]) lock(col, [kn, add3(kn, [side * .02, -.04, -.04]), add3(kn, [side * .035, -.1, -.05])], { w: .014, th: .3, root: .8, tip: .3, full: .3, out: () => [0, 0, -1] }, k.SHORT, 'cloth');
      break;
    }
    case 'watch-cap': {
      put(capGeo(e, { nu: P(10, 18, 26), nv: P(4, 5, 7), edge: k.hairline([[0, 1.95], [.6, 1.945], [1.2, 1.91], [1.6, 1.89], [2.3, 1.84], [PI, 1.8]]), thick: (_az, pol) => .03 + .008 * ss(1.2, .3, pol) }), col, 'cloth');
      put(bandGeo(e, { y: (az) => 1.935 + .02 * (1 - Math.cos(az)) / 2, gap: () => .018, h: .02, t: .014, nu: P(10, 20, 28), rad: P(4, 6, 6) }), tint(col, 1.18), 'cloth');
      lock(col, [skullPt(e, PI, .5, .03), add3(skullPt(e, PI, .5, .03), [0, .01, -.06]), add3(skullPt(e, PI, .5, .03), [0, -.04, -.1])], { w: .026, th: .8, root: .8, tip: .3 }, k.SHORT, 'cloth');
      break;
    }
    case 'turban': {
      put(capGeo(e, { nu: P(10, 18, 26), nv: P(3, 4, 5), edge: k.hairline([[0, 1.955], [.8, 1.95], [1.6, 1.94], [PI, 1.93]]), thick: () => .036 }), col, 'cloth');
      for (const [y0, g, hh, ph] of ([[1.94, .016, .03, 0], [1.972, .022, .028, 1.3], [2.0, .026, .024, 2.4]] as const).slice(0, P(1, 3, 3)))
        put(bandGeo(e, { y: (az) => y0 + .012 * Math.sin(az + ph), gap: () => g + .012, h: hh, t: .03, nu: P(12, 22, 30), rad: P(4, 6, 6) }), tint(col, 1 + (ph - 1.2) * .05), 'cloth');
      if (!s.low) s.paint(PAL.brass, H, 'metal').add(new T.SphereGeometry(1, 6, 4), .03, 2.012, R(.2) + .042, .012, .012, .006);
      break;
    }
    case 'flat-hat': case 'beret': {
      const beret = o.hat === 'beret';
      const prof: [number, number][] = beret ? [[1, .0], [1.12, .02], [1.18, .05], [1.04, .075], [.5, .088], [0, .09]] : [[1, .0], [1.55, .004], [1.8, .014], [1.7, .026], [1.25, .034], [1.15, .075], [.7, .082], [0, .084]];
      put(latheGeo(prof, nu, { pole: true, warp: (az, rr, y) => [dome(az, seat0 + y, .016) * rr * (beret ? 1 + .1 * Math.cos(az - .6) : 1), seat0 + y * (beret ? 1 : 1) - (beret ? .01 * Math.cos(az) : 0) + (beret ? .02 * Math.cos(az - .6) * y / .09 : 0)] }), col, 'cloth');
      put(latheGeo([[1.0, .012], [1.02, .016], [1.02, .034], [1.0, .038]], nu, { warp: (az, rr, y) => [(dome(az, seat0, .018)) * rr, seat0 + y] }), band, 'cloth');
      if (!beret) put(new T.SphereGeometry(1, 5, 3).scale(.012, .03, .006).rotateZ(.5).translate(.08, seat0 + .07, R(.6) + .06), '#e8e0cc', 'cloth');
      break;
    }
    case 'kettle': {
      const brim = .205;
      put(latheGeo([[1, .004], [1.55, -.002], [brim / R(0), -.022], [brim / R(0) + .02, -.03], [1.5, -.01], [1.08, .02], [1.05, .075], [.8, .112], [.4, .126], [0, .13]], nu, { pole: true, warp: (az, rr, y, kk) => [kk >= 1 && kk <= 4 ? R(az, seat0) * rr + .004 : R(az, seat0 + y) * rr + .012, seat0 + y] }), col, 'leather');
      if (!s.low) for (let i = 0; i < 6; i++) { const az = i / 6 * PI * 2 + .4; s.paint(tint(col, 1.3), H, 'metal').add(new T.SphereGeometry(1, 5, 3), Math.sin(az) * (R(az) + .02), seat0 + .06, Math.cos(az) * (R(az) + .02), .008, .008, .008); }
      s.paint(tint(col, 1.18), H, 'metal').add(new T.CylinderGeometry(.005, .005, .06, 4), 0, seat0 + .13, 0, 1, 1, 1);
      break;
    }
    case 'tall-hat': {
      const h = .19;
      put(latheGeo([[1, .0], [1.9, .004], [2.1, .016], [1.75, .026], [1.06, .03], [1.06, h * .5], [1.12, h * .95], [.9, h], [0, h + .002]], nu, { pole: true, warp: (az, rr, y, kk) => [(R(az, seat0) + (kk <= 4 ? .006 : .014)) * rr + (kk > 0 && kk < 4 ? .0 : 0), seat0 + y] }), col, 'cloth');
      put(latheGeo([[1.06, .026], [1.08, .03], [1.08, .062], [1.06, .066]], nu, { warp: (az, rr, y) => [(R(az, seat0) + .014) * rr, seat0 + y] }), band, 'leather');
      s.paint(PAL.brass, H, 'metal').add(new T.BoxGeometry(.03, .026, .006), 0, seat0 + .047, R(0) + .02, 1, 1, 1, 0, 0, 0);
      break;
    }
    case 'felt': {
      const rad = .215, crown = .1;
      put(latheGeo([[1.0, -.004], [1.55, -.006], [rad / R(0), -.018], [rad / R(0) + .02, -.012], [1.5, .0], [1.1, .008], [1.08, crown * .6], [1.02, crown], [.55, crown + .006], [0, crown - .012]], nu, { pole: true, warp: (az, rr, y, kk) => {
        const flop = kk >= 2 && kk <= 4 ? -.022 * ss(.4, 2.6, Math.abs(Math.atan2(Math.sin(az), Math.cos(az)))) * (kk - 1) / 3 : 0;
        return [(kk >= 5 ? R(az, seat0 + y) * rr + .012 : R(az, seat0) * rr + .004), seat0 + y + flop + (kk >= 5 ? -.01 * Math.cos(az * 2) : 0)];
      } }), col, 'cloth');
      put(latheGeo([[1.02, .012], [1.04, .016], [1.04, .036], [1.02, .04]], nu, { warp: (az, rr, y) => [(R(az, seat0) + .016) * rr, seat0 + y] }), band, 'leather');
      break;
    }
    case 'sou-wester': {
      // Oilskin hat: round crown, a short front brim and a long brim sloping down over the neck.
      const base = 1.945;
      put(latheGeo([[1.0, -.004], [1.5, -.012], [1.9, -.022], [1.92, -.012], [1.5, 0], [1.1, .012], [1.08, .06], [1.0, .1], [.5, .122], [0, .128]], nu, { pole: true, warp: (az, rr, y, kk) => {
        const back = ss(.5, PI, Math.abs(Math.atan2(Math.sin(az), Math.cos(az))));
        if (kk >= 5) return [R(az, base + y) * rr + .014, base + y];
        const reach = kk <= 4 ? rr * R(az, base) + .002 : rr;
        return [kk >= 1 && kk <= 4 ? R(az, base) + (rr - 1) * (.09 + .15 * back) + .004 : reach, base + y - back * (.02 + .06 * Math.min(1, kk / 3)) * (kk >= 1 && kk <= 4 ? 1 : 0)];
      } }), col, 'cloth');
      put(latheGeo([[1.0, .012], [1.03, .016], [1.03, .034], [1.0, .038]], nu, { warp: (az, rr, y) => [(R(az, base + .02) + .014) * rr, base + y] }), band, 'leather');
      for (const side of [-1, 1]) put(lockGeo([skullAtY(e, side * 1.55, 1.9, .03), add3(skullAtY(e, side * 1.5, 1.8, .036), [0, 0, .01]), [side * .05, 1.68, .075]], { w: .006, th: .5, seg: 4, rad: 3, root: 1, tip: 1, full: .1 }), tint(col, .7), 'leather');
      break;
    }
    case 'hood':
      hood(k, col);
      break;
    case 'none' as never: break;
  }
  void lock; void norm3; void clamp; void facePt; void gridGeo; void ribbon;
  // Goggles pushed up on the forehead (extra).
  if (o.extras.includes('goggles') && !s.low) goggles(k);
}

/** Headscarf (knotted kerchief), bonnet (frilled, tied under the chin) or coif (tight linen cap) over the crown. */
function scarfLike(k: Kit, r: RefCtx, kind: 'kerchief' | 'coif' | 'bonnet', col: string, band: string): void {
  const { e, P, put, lock } = k;
  const edgeTab = kind === 'bonnet' ? table([[0, .42], [.8, .62], [1.35, 1.02], [1.9, 1.5], [2.5, 1.95], [PI, 2.1]]) : kind === 'coif' ? table([[0, .36], [.8, .5], [1.35, 1.12], [1.9, 1.5], [2.5, 1.9], [PI, 2.05]]) : table([[0, .3], [.8, .5], [1.35, 1.0], [1.9, 1.55], [2.5, 1.98], [PI, 2.12]]);
  const puff = kind === 'bonnet' ? .034 : kind === 'coif' ? .024 : .028;
  put(gridGeo(P(10, 20, 26), P(3, 5, 7), (u, v) => {
    const az = PI + u * PI * 2, w = (v + 1 / 6) / (1 + 1 / 6), pol = w * edgeTab(az);
    return skullPt(e, az, pol, puff + .004 * Math.sin(az * 6 + pol * 4) * w - .007 * ss(.85, 1, w));
  }, { wrapU: true, poleStart: skullPt(e, 0, 0, puff + .001) }), col, 'cloth');
  const hem: V3[] = [];
  for (let j = 0, n = P(8, 14, 18); j <= n; j++) { const az = -PI * .98 + j / n * PI * 1.96; hem.push(skullPt(e, az, edgeTab(az), .02)); }
  if (r.detail) lock(tint(col, kind === 'bonnet' ? 1.1 : .86), hem, { w: kind === 'bonnet' ? .011 : .006, th: 1, root: 1, tip: 1, full: .05 }, { seg: P(5, 16, 24), rad: P(3, 4, 5) }, 'cloth');
  if (kind === 'bonnet') {
    // Ties from both ears to a bow under the chin.
    for (const side of [-1, 1]) lock(band === PAL.leather ? tint(col, .8) : band, [skullAtY(e, side * 1.5, 1.82, .03), [side * .1, 1.72, .07], [side * .05, 1.66, .125], [side * .012, 1.65, .13]], { w: .0075, th: .3, root: 1, tip: .9, full: .5, out: () => [0, 1, .3] }, k.SHORT, 'cloth');
    return;
  }
  if (kind === 'kerchief') {
    const kn = skullPt(e, PI, 2.0, .03);
    for (const side of [-1, 1]) {
      lock(col, [kn, add3(kn, [side * .022, .006, -.012]), add3(kn, [side * .032, -.006, -.006])], { w: .013, th: .65, root: .8, tip: .45 }, k.SHORT, 'cloth');
      lock(tint(col, side > 0 ? .85 : 1), [kn, add3(kn, [side * .02, -.04, -.03]), add3(kn, [side * .04, -.09, -.045]), add3(kn, [side * .03, -.12, -.04])], { w: .018, th: .3, root: .7, tip: .3, full: .3, pow: 1 }, k.SHORT, 'cloth');
    }
  }
}

/** Work goggles pushed up on the forehead on a leather strap. */
function goggles(k: Kit): void {
  const { e, P, put } = k, gy = 1.946, gx = .062;
  for (const side of [-1, 1]) {
    const az = Math.asin(gx / faceR(e, 0, gy)), p = skullAtY(e, side * az, gy, .004), n = skullN(e, p);
    put(along(latheGeo([[.02, -.004], [.029, .001], [.031, .014], [.029, .02], [.024, .021]], P(7, 10, 12)), p, n), '#4b3023', 'leather');
    put(along(latheGeo([[.0235, .019], [.031, .018], [.033, .023], [.03, .027], [.023, .026]], P(7, 10, 12)), p, n), '#b08a3e', 'metal');
    put(along(latheGeo([[.023, .024], [.012, .0265], [0, .027]], P(6, 10, 12), { pole: true }), p, n), '#5d9aa6', 'metal');
  }
  put(bandGeo(e, { y: (az) => lerp(gy, 1.915, ss(.6, PI, Math.abs(Math.atan2(Math.sin(az), Math.cos(az))))), gap: (az) => lerp(.006, .03, ss(.8, 1.6, Math.abs(Math.atan2(Math.sin(az), Math.cos(az))))), h: .0085, t: .005, nu: P(8, 16, 22), rad: P(3, 4, 5), az0: .82, az1: 2 * PI - .82 }), '#4b3023', 'leather');
  void HEAD;
}

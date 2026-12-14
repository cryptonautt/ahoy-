// Hands: palm with thenar/hypothenar pads, four three-phalanx fingers, a two-segment opposed thumb, fingernails (high)
// and the per-sheet gloves. One rigid hand bone per side (no finger bones), so each hand is ONE static sculpt: a
// relaxed power grip whose channel is fitted to the prop handles (see GRIP below). Every part is a lofted tube
// (hand-loft.ts), so a finger is one smooth mesh with knuckle swellings rather than a stack of ellipsoids.
// Region module of the reference-cast body (see reference-body.ts, which calls it). Shared kit + frozen head envelope: sculpt.ts.
import * as T from 'three';
import { LEN } from './rig';
import { leather, type RefCtx } from './sculpt';
import type { CharacterSurface } from './materials';
import { ellipse, loft, patch, ringsAlong } from './hand-loft';

const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);

/**
 * Grip channel, in the RIGHT hand bone's frame (hand-local, rest pose: -Y down the hand, +Z forward, +X = the
 * character's left = medial for the right hand). Props are placed at the grip point (figure.ts: 0, -LEN.grip, 0.01)
 * but oriented in root space, so the handle's direction relative to the hand changes from pose to pose. AXIS is the
 * least-squares fit of the handle directions over the reference idles (cutlass, daggers, harpoon, tankard), cannons
 * (rammer, both hands), fishing (rod, both hands), repair (hammer) and bail (bucket): the fingers wrap a channel of
 * radius R around it, and the palm is laid parallel to it so it runs obliquely across the palm, hypothenar to index
 * knuckle, as in a real power grip. The left hand mirrors x.
 */
export const GRIP = {
  point: V(0, -LEN.grip, 0.01),
  axis: V(-0.52, -0.53, 0.67).normalize(),
  /** Channel radius. Handles: dagger 0.03, cutlass/hammer 0.035, rod/rammer/harpoon 0.04 (those press ~4 mm into the
   *  finger pads, which reads as a firm grip; a 0.04 channel would leave an 8 cm hole in every empty hand). */
  R: 0.036,
};

/**
 * Right-hand frame: K across the knuckles (toward the index), L distal (wrist → knuckles), N out of the palm.
 * N is the palm normal closest to medial that lies square to the grip axis; L is the in-palm direction closest to
 * straight down. Result: palm turned ~25° toward the front, fingers hanging nearly straight, channel ~34° oblique.
 */
export function handFrame(): { K: T.Vector3; L: T.Vector3; N: T.Vector3 } {
  const G = GRIP.axis;
  const N = V(1, 0, 0).addScaledVector(G, -G.x).normalize();
  const down = V(0, -1, 0);
  const L = down.addScaledVector(N, -down.dot(N)).normalize();
  const K = new T.Vector3().crossVectors(L, N).normalize();
  return { K, L, N };
}

// Canonical hand space (metres): k toward the index side, l distal from the wrist joint, n volar (out of the palm).
const F = handFrame();
const toCanon = (p: T.Vector3) => V(p.dot(F.K), p.dot(F.L), p.dot(F.N));
const GP = toCanon(GRIP.point), GA = toCanon(GRIP.axis);
/** Channel centre in the (l, n) plane of a finger at knuckle offset k. */
const chan = (k: number) => { const s = (k - GP.x) / GA.x; return V(k, GP.y + s * GA.y, GP.z + s * GA.z); };
/** Distance from the channel axis (canonical space). */
const chanDist = (p: T.Vector3) => { const d = p.clone().sub(GP); return d.sub(GA.clone().multiplyScalar(d.dot(GA))).length(); };

/** Palm: dorsal offset of its centre plane (so the handle clears the volar surface), half widths, knuckle line. */
const PALM = {
  /** Volar half thickness (without pads) and dorsal half thickness. */
  tv: 0.0145, td: 0.0125,
  /** Shift of the palm toward the little-finger side under the knuckles (the oblique channel sits nearer the index). */
  k: -0.006,
  /** Wrist / base / knuckle half widths (k). */
  w0: 0.032, w1: 0.040, w2: 0.045,
};
/** Palm centre plane n at the knuckles: just behind the channel's volar-most reach (keeps the palm off the handle). */
const N0 = GP.z - GRIP.R - PALM.tv - 0.004;
/** Palm centre plane at l (eases from near the forearm axis at the wrist to N0 under the knuckles). */
const palmN = (l: number) => N0 * Math.min(1, Math.max(0.45, 0.45 + (l + 0.02) / 0.055 * 0.55));

interface Finger { k: number; lk: number; ph: [number, number, number]; r: number; gap: number; curl: number }
/** Index, middle, ring, little: knuckle k / l, phalanx lengths (middle longest, little shortest), radius, grip gap. */
const FINGERS: Finger[] = [
  { k: 0.0235, lk: 0.091, ph: [0.037, 0.024, 0.019], r: 0.0112, gap: 0.003, curl: 0.92 },
  { k: 0.0025, lk: 0.095, ph: [0.040, 0.026, 0.020], r: 0.0118, gap: 0.001, curl: 1 },
  { k: -0.0175, lk: 0.092, ph: [0.038, 0.025, 0.019], r: 0.0111, gap: 0, curl: 1 },
  { k: -0.0355, lk: 0.083, ph: [0.031, 0.019, 0.016], r: 0.0097, gap: 0, curl: 1.05 },
];
/** Relaxed-curl joint ratios (rad per unit curl) for MCP, PIP, DIP, and the fallback minimum. */
const CURL = [0.62, 0.78, 0.42], FLEX_MIN = [0.25, 0.35, 0.18];

/**
 * Joint chain of one finger in canonical space: MCP, PIP, DIP, tip. Each joint flexes as far as it can while the
 * finger tube stays `gap` clear of the grip channel, so the fingers hug the handle (a relaxed power grip).
 */
function fingerChain(f: Finger): T.Vector3[] {
  const mcp = V(f.k, f.lk, palmN(f.lk) + (Math.abs(f.k) > 0.02 ? 0.002 : -0.001));
  // Direction in the (l, n) plane, as an angle from +l toward +n; starts along the palm.
  const ang0 = Math.atan2(palmN(f.lk) - palmN(f.lk - 0.03), 0.03);
  const need = GRIP.R + f.r + f.gap;
  /** Joint points for flexions `fl` (missing joints at their minimum), or null if any part cuts into the channel. */
  const walk = (fl: number[]): T.Vector3[] | null => {
    let p = mcp, ang = ang0;
    const pts = [mcp];
    for (let j = 0; j < 3; j++) {
      ang += fl[j] ?? FLEX_MIN[j];
      // Fingers converge slightly toward the thumb's base as they curl.
      const dir = V(-f.k * 0.12, Math.cos(ang), Math.sin(ang)).normalize(), len = f.ph[j], rad = f.r * (1 - 0.07 * j);
      for (const t of [0.35, 0.7, 1]) if (chanDist(p.clone().addScaledVector(dir, len * t)) < need - (f.r - rad)) return null;
      p = p.clone().addScaledVector(dir, len);
      pts.push(p);
    }
    return pts;
  };
  // Coordinated curl (as in a real relaxed hand the PIP bends most, the DIP least): one scale c for all three joints,
  // the largest that keeps the whole finger clear of the channel.
  let fl = FLEX_MIN.slice();
  for (let c = 1.6; c >= 0.4; c -= 0.02) {
    const t = CURL.map(w => w * c * f.curl);
    if (walk(t)) { fl = t; break; }
  }
  return walk(fl) ?? walkLoose(mcp, ang0, f, fl);
}
/** Fallback (channel unreachable): the chosen flexions without the clearance test. */
function walkLoose(mcp: T.Vector3, ang0: number, f: Finger, fl: number[]): T.Vector3[] {
  let p = mcp, ang = ang0;
  const pts = [mcp];
  for (let j = 0; j < 3; j++) { ang += fl[j]; p = p.clone().addScaledVector(V(-f.k * 0.12, Math.cos(ang), Math.sin(ang)).normalize(), f.ph[j]); pts.push(p); }
  return pts;
}

/** Thumb chain: CMC (in the thenar pad), MCP, IP, tip. Wraps the channel's radial end from the proximal side toward
 *  the front, opposed to the fingers (which come round from the distal side). */
function thumbChain(): T.Vector3[] {
  const R = GRIP.R + 0.0122 + 0.001;
  // Cylindrical placement about the channel: beta from e1 (volar) toward e2 (distal), both square to the channel axis.
  const e1 = V(0, 0, 1), e2 = new T.Vector3().crossVectors(e1, GA).normalize();
  const at = (k: number, beta: number, rr: number) => {
    const off = e1.clone().multiplyScalar(rr * Math.cos(beta)).addScaledVector(e2, rr * Math.sin(beta));
    return chan(k - off.x).add(off);
  };
  const b0 = THUMB.mcpBeta, mcp = at(THUMB.k[0], b0, R + 0.004);
  const ip = at(THUMB.k[1], b0 + THUMB.ph[0] / R, R);
  const tip = at(THUMB.k[2], b0 + (THUMB.ph[0] + THUMB.ph[1]) / R, R - 0.001);
  // Metacarpal: back from the MCP toward the wrist's radial side, buried in the thenar pad.
  const cmc = mcp.clone().add(V(0.014, 0.012, palmN(0.012) + 0.006).sub(mcp).normalize().multiplyScalar(THUMB.meta));
  return [cmc, mcp, ip, tip];
}
/** Thumb: k of MCP / IP / tip, MCP angle round the channel (rad, from volar toward distal), phalanx and metacarpal lengths. */
const THUMB = { k: [0.05, 0.042, 0.029], mcpBeta: -1.95, ph: [0.033, 0.028], meta: 0.044 };

type Glove = { color: string; surface: CharacterSurface; full: boolean };
/** Gloves per sheet: fingerless leather (captain, raider + smuggler, saboteur, quartermaster), full leather gauntlet
 *  gloves (gunner), cloth hand wraps (saltborn survivor); merchant, shipwright, fisher and guide are bare. */
function gloveFor(r: RefCtx): Glove | null {
  if (r.is('gunner')) return { color: '#4e3424', surface: 'leather', full: true };
  if (r.id === 'player-captain') return null; // the video captain's weathered bare hands (bracers are in garments.ts)
  if (r.is('captain')) return { color: '#4e3424', surface: 'leather', full: false };
  if (r.is('raider', 'saboteur')) return { color: leather, surface: 'leather', full: false };
  if (r.is('quartermaster')) return { color: '#3a2b24', surface: 'leather', full: false };
  if (r.is('survivor')) return { color: '#7b6a50', surface: 'cloth', full: false };
  return null;
}

/** Build one hand. `x` = shoulder-line x of that arm, `wrist` = wrist height (rest pose), `hand` = hand bone index. */
export function buildHand(r: RefCtx, side: number, x: number, wrist: number, hand: number): void {
  const { s, c, quality } = r;
  const lo = quality === 'low', hi = quality === 'high';
  const glove = gloveFor(r);
  // Canonical → model: wrist joint + frame, mirrored in x for the left hand (side = +1).
  const mx = -side;
  const M = (p: T.Vector3) => V(x + mx * (p.x * F.K.x + p.y * F.L.x + p.z * F.N.x), wrist + p.x * F.K.y + p.y * F.L.y + p.z * F.N.y, p.x * F.K.z + p.y * F.L.z + p.z * F.N.z);
  const mdir = (p: T.Vector3) => M(p).sub(V(x, wrist, 0));
  const K = mdir(V(1, 0, 0)), N = mdir(V(0, 0, 1));
  const skin = c.skin, palmColor = glove ? glove.color : skin, palmSurf: CharacterSurface = glove ? glove.surface : 'skin';
  const fingerColor = glove?.full ? glove.color : skin, fingerSurf: CharacterSurface = glove?.full ? glove.surface : 'skin';
  const add = (g: T.BufferGeometry, color: string, surf: CharacterSurface) => s.paint(color, hand, surf).add(g, 0, 0, 0);

  // ── Palm: wrist root (up inside the cuff) → knuckles, superellipse section with hypothenar pad and a cupped centre.
  const palmL = lo ? [-0.03, 0.02, 0.064, 0.091] : hi ? [-0.03, -0.004, 0.022, 0.046, 0.068, 0.085, 0.095] : [-0.03, 0.012, 0.047, 0.076, 0.094];
  const palmSides = lo ? 6 : hi ? 16 : 10;
  const palmPts = palmL.map(l => M(V(PALM.k * Math.min(1, Math.max(0, (l + 0.01) / 0.05)), l, palmN(l))));
  const palmShape = palmL.map(l => {
    const u = Math.min(1, Math.max(0, (l - 0.0) / 0.05)), w = l < 0 ? PALM.w0 : PALM.w0 + (PALM.w1 - PALM.w0) * u + (PALM.w2 - PALM.w1) * Math.max(0, (l - 0.05) / 0.035);
    const end = l > 0.09 ? 0.82 : 1;
    const hyp = lo ? 0 : 0.006 * Math.max(0, Math.sin(Math.PI * Math.min(1, Math.max(0, (l - 0.005) / 0.075))));
    const cup = lo ? 0 : 0.003 * Math.max(0, Math.sin(Math.PI * Math.min(1, Math.max(0, (l - 0.02) / 0.06))));
    const knuck = hi && l > 0.08 && l < 0.093 ? 0.0028 : 0;
    const base = ellipse(w * end, 1, 2.6);
    return (a: number): [number, number] => {
      const [du, sv] = base(a), cu = Math.cos(a), sn = Math.sin(a);
      let dv: number;
      if (sn > 0) dv = sv * (PALM.tv * end + hyp * Math.exp(-(((cu + 0.62) / 0.33) ** 2)) - cup * Math.exp(-((cu / 0.4) ** 2)));
      else dv = sv * (PALM.td * end + knuck * (0.5 + 0.5 * Math.cos(cu * Math.PI * 4.2)));
      return [du, dv];
    };
  });
  add(loft(ringsAlong(palmPts, K, palmShape, mx), palmSides, 0, lo ? 0.004 : 0.006), palmColor, palmSurf);

  // ── Cuff edge of a glove: a slightly flared band over the palm root, so the glove reads as worn over the wrist.
  if (glove && !lo) {
    const cl = [-0.03, -0.006, 0.006];
    const cuff = cl.map(l => M(V(-0.002, l, palmN(l))));
    const grow = glove.full ? [1.22, 1.2, 1.12] : [1.17, 1.16, 1.1];
    const cs = cl.map((_, i) => ellipse(PALM.w0 * grow[i] + 0.002, (PALM.tv + PALM.td) * 0.5 * grow[i] + 0.002, 2.4));
    add(loft(ringsAlong(cuff, K, cs, mx), hi ? 16 : 10, null, null), glove.color, glove.surface);
  }

  // ── Fingers.
  const chains = FINGERS.map(fingerChain);
  // Full gauntlet glove (gunner sheet): a stiff riveted knuckle plate across the back of the knuckles.
  if (glove?.full && !lo) {
    const kp = FINGERS.map(f => V(f.k, f.lk - 0.004, palmN(f.lk) - PALM.td - 0.0035));
    const ends = [kp[0].clone().add(V(0.008, -0.002, 0.002)), ...kp, kp[3].clone().add(V(-0.007, -0.003, 0.002))];
    const shp = ends.map((_, i) => ellipse(0.0105 - (i === 0 || i === ends.length - 1 ? 0.004 : 0), 0.0042));
    add(loft(ringsAlong(ends.map(M), mdir(V(0, 1, 0)), shp, mx), hi ? 8 : 6, 0, 0), '#3b2a1e', 'leather');
  }
  if (lo) {
    // Mitten: one curled slab through the middle two fingers' chain, wide enough to cover all four.
    const a = chains[1], b = chains[2];
    const mid = a.map((p, i) => p.clone().add(b[i]).multiplyScalar(0.5));
    const pts = [mid[0].clone().add(V(0, -0.012, 0)), mid[1], mid[2], mid[3]].map(M);
    const sh = [ellipse(0.036, 0.0105), ellipse(0.035, 0.0098), ellipse(0.032, 0.009), ellipse(0.028, 0.008)];
    add(loft(ringsAlong(pts, K, sh, mx), 6, null, 0.008), fingerColor, fingerSurf);
  } else {
    const fs = hi ? 8 : 6;
    FINGERS.forEach((f, i) => {
      const [mcp, pip, dip, tip] = chains[i];
      const back = mcp.clone().add(mcp.clone().sub(pip).normalize().multiplyScalar(0.014));
      const lerp = (a: T.Vector3, b: T.Vector3, t: number) => a.clone().lerp(b, t);
      const pre = lerp(dip, tip, 0.78);
      const pts = hi
        ? [back, mcp, lerp(mcp, pip, 0.5), pip, lerp(pip, dip, 0.5), dip, lerp(dip, tip, 0.45), pre]
        : [back, mcp, pip, dip, pre];
      // Radius along the finger: knuckle swellings at PIP/DIP, slight waist mid-phalanx, flattened pad at the tip.
      const rr = f.r, wv = 0.86;
      const prof = hi
        ? [[1.05, 1], [1.04, 1], [0.93, 0.92], [1.0, 0.96], [0.86, 0.86], [0.9, 0.88], [0.84, 0.84], [0.74, 0.7]]
        : [[1.05, 1], [1.02, 1], [0.98, 0.94], [0.88, 0.86], [0.74, 0.7]];
      const sh = prof.map(([u, v]) => ellipse(rr * u, rr * v * wv));
      add(loft(ringsAlong(pts.map(M), K, sh, mx), fs, null, rr * 0.75), fingerColor, fingerSurf);
      // Fingerless glove: leather tube over the base of the proximal phalanx, cut off square (the cut edge shows).
      if (glove && !glove.full) {
        const st = [back, mcp, lerp(mcp, pip, 0.42)];
        add(loft(ringsAlong(st.map(M), K, [ellipse(rr * 1.2, rr * 1.12 * wv), ellipse(rr * 1.18, rr * 1.12 * wv), ellipse(rr * 1.16, rr * 1.1 * wv)], mx), fs, null, 0),
          glove.color, glove.surface);
      }
      // Fingernails (high): a thin curved plate on the back of the distal phalanx.
      if (hi && !glove?.full) {
        const along = tip.clone().sub(dip).normalize();
        const dorsal = new T.Vector3().crossVectors(V(1, 0, 0), along).normalize().negate();
        const nail = patch(2, 2, (u, t) => {
          const c0 = lerp(dip, tip, 0.42 + 0.5 * u);
          const ang = (t - 0.5) * 1.5;
          return M(c0.clone().addScaledVector(V(1, 0, 0), Math.sin(ang) * rr * 0.7)
            .addScaledVector(dorsal, (Math.cos(ang) * rr * 0.86 * wv * (0.95 - 0.2 * u)) + 0.0012));
        }, mdir(dorsal));
        add(nail, nailColor(skin), 'skin');
      }
    });
  }

  // ── Thumb: metacarpal buried in the thenar pad (its swelling IS the pad), then proximal and distal phalanges.
  const [cmc, tmcp, tip0, ttip] = thumbChain();
  const tl = (a: T.Vector3, b: T.Vector3, t: number) => a.clone().lerp(b, t);
  // Width axis: normal of the thumb's curl plane (the channel axis runs too close to the metacarpal to be stable).
  const thumbSide = new T.Vector3().crossVectors(tip0.clone().sub(tmcp), ttip.clone().sub(tip0)).normalize();
  if (lo) {
    const pts = [cmc, tmcp, tip0, tl(tip0, ttip, 0.75)].map(M);
    add(loft(ringsAlong(pts, mdir(thumbSide), [ellipse(0.018, 0.015), ellipse(0.0145, 0.013), ellipse(0.013, 0.012), ellipse(0.011, 0.01)], mx), 5, 0, 0.009), fingerColor, fingerSurf);
  } else {
    const ts = hi ? 8 : 6;
    const pts = hi
      ? [cmc, tl(cmc, tmcp, 0.45), tmcp, tl(tmcp, tip0, 0.5), tip0, tl(tip0, ttip, 0.45), tl(tip0, ttip, 0.8)]
      : [cmc, tl(cmc, tmcp, 0.5), tmcp, tip0, tl(tip0, ttip, 0.8)];
    const prof = hi ? [[1.55, 1.25], [1.45, 1.2], [1.12, 1.0], [1.0, 0.92], [1.04, 0.95], [0.98, 0.9], [0.84, 0.76]]
      : [[1.55, 1.25], [1.4, 1.15], [1.1, 1.0], [1.02, 0.95], [0.84, 0.76]];
    const tr = 0.0122;
    const sh = prof.map(([u, v]) => ellipse(tr * u, tr * v));
    // The thenar part follows the palm colour (glove), the phalanges the finger colour.
    const split = hi ? 3 : 3;
    const thenar = pts.slice(0, split), phal = pts.slice(split - 1);
    add(loft(ringsAlong(thenar.map(M), mdir(thumbSide), sh.slice(0, split), mx), ts, 0, null), palmColor, palmSurf);
    add(loft(ringsAlong(phal.map(M), mdir(thumbSide), sh.slice(split - 1), mx), ts, null, tr * 0.7), fingerColor, fingerSurf);
    if (hi && !glove?.full) {
      const along = ttip.clone().sub(tip0).normalize();
      const out = ttip.clone().sub(chan(ttip.x)).normalize();
      const dorsal = out.clone().addScaledVector(along, -out.dot(along)).normalize();
      const side2 = new T.Vector3().crossVectors(along, dorsal).normalize();
      const nail = patch(2, 2, (u, t) => {
        const c0 = tl(tip0, ttip, 0.4 + 0.5 * u), ang = (t - 0.5) * 1.5;
        return M(c0.clone().addScaledVector(side2, Math.sin(ang) * tr * 0.72).addScaledVector(dorsal, Math.cos(ang) * tr * 0.9 + 0.0015));
      }, mdir(dorsal));
      add(nail, nailColor(skin), 'skin');
    }
  }
}

function nailColor(skin: string): string { return new T.Color(skin).lerp(new T.Color('#f3dccf'), 0.45).getStyle(); }

/** For tests/tools: the canonical-space helpers. */
export const HAND_DEBUG = { F, GP, GA, chan, chanDist, fingerChain: (i: number) => fingerChain(FINGERS[i]), thumbChain, N0 };

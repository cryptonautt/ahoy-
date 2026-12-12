// Walls, gables, windows and doors for the detailed village buildings (see building-parts.ts for the frames and primitives).
// Every wall is dressed on top of the plain wall box: board seams, battens, clapboard laps or limewash with a timber frame are
// thin overlays standing a few centimetres proud, split around openings so nothing pokes through a window or door.
import type { Mesher } from './mesher';
import {
  MAT, beam, fp, fq, jit, mixc, pickOf, qn, rnd, shade, slabF, tn, type Frame, type Lod, type P3,
} from './building-parts';
import type { WallStyle } from './building-variants';

export interface Opening { u0: number; u1: number; y0: number; y1: number }
export interface WallSpec {
  style: WallStyle; color: string; trim: string; seed: string; y0: number; y1: number; lod: Lod;
  open: readonly Opening[]; timbered: boolean; wear: number;
}

const MOSS = 0x55603a, DAUB = 0xa8845e;

/** Vertical intervals of [ya, yb] left after removing the openings that overlap the column u0..u1. */
export function freeSpans(open: readonly Opening[], u0: number, u1: number, ya: number, yb: number): [number, number][] {
  let spans: [number, number][] = [[ya, yb]];
  for (const o of open) {
    if (o.u1 <= u0 || o.u0 >= u1) continue;
    const next: [number, number][] = [];
    for (const [a, b] of spans) {
      if (o.y1 <= a || o.y0 >= b) { next.push([a, b]); continue; }
      if (o.y0 > a) next.push([a, o.y0]);
      if (o.y1 < b) next.push([o.y1, b]);
    }
    spans = next;
  }
  return spans.filter(([a, b]) => b - a > 0.04);
}

/** Dress one wall (rectangular part) in its style. u runs -W/2..W/2 as seen from outside. */
export function wallFace(m: Mesher, f: Frame, W: number, s: WallSpec): void {
  const { y0, y1, seed, lod } = s;
  const wearMix = 0.1 + 0.35 * s.wear;
  const weathered = (c: string, k: string, a: number) => mixc(jit(c, seed + k, 1, a), 0x8d8a82, wearMix * 0.6);
  if (s.style === 'board' || s.style === 'batten') {
    m.setMat(MAT.timber);
    const pitch = s.style === 'batten' ? 0.36 : 0.27;
    let u = -W / 2, i = 0;
    while (u < W / 2 - 0.02) {
      const bw = pitch * (0.85 + rnd(seed, i) * 0.3), ub = Math.min(u + bw, W / 2);
      const base = weathered(s.color, `b${i}`, 0.12);
      for (const [a, b] of freeSpans(s.open, u, ub, y0, y1)) {
        // Foot of the board: damp, mossy, salt-stained; the rest keeps the board colour. Boards stand a little proud and vary in depth.
        const lift = 0.025 + rnd(seed, i * 5 + 1) * 0.018, gap = 0.012;
        const foot = Math.min(b, y0 + 0.5);
        if (a < foot) fq(m, f, u + gap, a, ub - gap, foot, lift, mixc(base, MOSS, 0.2 + 0.15 * rnd(seed, i + 40)));
        if (b > foot) fq(m, f, u + gap, Math.max(a, foot), ub - gap, b, lift, base);
        // A board joint here and there: a short dark butt line.
        if (lod > 1 && rnd(seed, i * 3 + 2) < 0.22) { const jy = a + (b - a) * (0.3 + 0.4 * rnd(seed, i * 3 + 4)); if (jy > a + 0.1 && jy < b - 0.1) fq(m, f, u + gap, jy - 0.012, ub - gap, jy + 0.012, lift + 0.003, shade(base, 0.45)); }
      }
      u += bw; i++;
    }
    if (s.style === 'batten') {
      // Battens over the seams every ~0.9 m, a darker rail at mid height and at the top.
      for (let bu = -W / 2 + 0.45; bu < W / 2 - 0.2; bu += 0.9) {
        for (const [a, b] of freeSpans(s.open, bu - 0.05, bu + 0.05, y0, y1)) slabF(m, f, bu - 0.045, bu + 0.045, a, b, 0.02, 0.06, jit(shade(s.color, 0.8), seed, Math.round(bu * 9), 0.1), undefined, false);
      }
    }
  } else if (s.style === 'clapboard') {
    m.setMat(MAT.timber);
    const rh = 0.22, rows = Math.max(2, Math.round((y1 - y0) / rh)), h = (y1 - y0) / rows;
    for (let r = 0; r < rows; r++) {
      const ya = y0 + r * h, yb = ya + h;
      let u = -W / 2 - rnd(seed, r) * 0.6, k = 0;
      while (u < W / 2) {
        const sl = 1.1 + rnd(seed, r * 17 + k) * 1.4, ua = Math.max(u, -W / 2), ub = Math.min(u + sl, W / 2);
        if (ub - ua > 0.05) {
          let col = weathered(s.color, `c${r}.${k}`, 0.1);
          if (r < 2) col = mixc(col, MOSS, 0.2);
          for (const [a, b] of freeSpans(s.open, ua, ub, ya, yb)) {
            const t0 = (a - ya) / h, t1 = (b - ya) / h;
            // Each board is laid on a slant: its lower edge stands proud and the next board laps over the top of it.
            m.quad(fp(f, ua, a, 0.05 - 0.04 * t0), fp(f, ub, a, 0.05 - 0.04 * t0), fp(f, ub, b, 0.05 - 0.04 * t1), fp(f, ua, b, 0.05 - 0.04 * t1), col);
          }
        }
        u += sl; k++;
      }
    }
  } else {
    // Limewash / plaster: stained foot, peeling patches that show the daub or brick beneath, and (optionally) a timber frame.
    m.setMat(MAT.plaster);
    const stainCol = mixc(jit(s.color, seed, 7, 0.06), MOSS, 0.28), salt = mixc(s.color, 0xf2eee0, 0.5);
    for (let u = -W / 2; u < W / 2 - 0.05; u += 0.9) {
      const ub = Math.min(u + 0.9, W / 2), sh = 0.2 + 0.28 * rnd(seed, Math.round(u * 5) + 3);
      for (const [a, b] of freeSpans(s.open, u, ub, y0, y0 + sh)) fq(m, f, u, a, ub, b, 0.012, stainCol);
      if (lod > 1 && rnd(seed, Math.round(u * 5) + 50) < 0.4) for (const [a, b] of freeSpans(s.open, u + 0.2, u + 0.55, y0 + sh, y0 + sh + 0.35)) fq(m, f, u + 0.2, a, u + 0.55, b, 0.013, salt);
    }
    const patches = lod > 1 ? 2 + Math.round(s.wear * 4) : 0;
    for (let p = 0; p < patches; p++) {
      const pu = (rnd(seed, p * 3 + 70) - 0.5) * (W - 0.8), pw = 0.25 + rnd(seed, p * 3 + 71) * 0.45, py = y0 + 0.5 + rnd(seed, p * 3 + 72) * Math.max(0.2, y1 - y0 - 1.1), ph = 0.22 + rnd(seed, p * 3 + 73) * 0.4;
      for (const [a, b] of freeSpans(s.open, pu - pw / 2, pu + pw / 2, py, py + ph)) {
        const col = rnd(seed, p + 74) < 0.7 ? DAUB : shade(s.color, 0.8);
        qn(m, fp(f, pu - pw / 2, a, 0.016), fp(f, pu + pw / 2 - 0.05, a, 0.016), fp(f, pu + pw / 2, b, 0.016), fp(f, pu - pw / 2 + 0.06, b - 0.04, 0.016), col, [f.nx, 0, f.nz]);
      }
    }
    if (s.timbered && lod > 0) timberFrame(m, f, W, s);
    else if (lod > 1) {
      // Plain cottages: dressed quoin stones up the corners.
      m.setMat(MAT.plaster);
      for (const sgn of [-1, 1]) for (let y = y0; y < y1 - 0.2; y += 0.42) {
        const ww = 0.2 + 0.1 * rnd(seed, Math.round(y * 9) + (sgn > 0 ? 7 : 0));
        slabF(m, f, sgn > 0 ? W / 2 - ww : -W / 2, sgn > 0 ? W / 2 : -W / 2 + ww, y, Math.min(y + 0.3, y1), 0.0, 0.028, jit('#b8ae9a', seed, Math.round(y * 9) + sgn, 0.1), undefined, false);
      }
    }
  }
  m.setMat(MAT.timber);
}

/** Posts, sill, mid rail, top plate, studs and diagonal braces over plaster, avoiding openings. */
function timberFrame(m: Mesher, f: Frame, W: number, s: WallSpec): void {
  const { y0, y1, seed } = s, col = (k: number) => jit(s.trim, seed, k, 0.1), t = 0.07;
  m.setMat(MAT.timber);
  const hasRoom = (u0: number, u1: number, a: number, b: number) => freeSpans(s.open, u0, u1, a, b).some(([x, y]) => y - x > (b - a) - 1e-6);
  // Posts at the corners; sill and plate along the wall.
  for (const sgn of [-1, 1]) slabF(m, f, sgn > 0 ? W / 2 - 0.16 : -W / 2, sgn > 0 ? W / 2 : -W / 2 + 0.16, y0, y1, 0, t + 0.01, col(1), undefined, true);
  for (const [a, b] of freeSpans(s.open, -W / 2, W / 2, y0, y0 + 0.16)) slabF(m, f, -W / 2, W / 2, a, b, 0, t, col(2), undefined, false);
  slabF(m, f, -W / 2, W / 2, y1 - 0.17, y1, 0, t + 0.012, col(3), undefined, false);
  const mid = y0 + (y1 - y0) * 0.52;
  if (s.lod > 0) for (const [a, b] of freeSpans(s.open, -W / 2, W / 2, mid - 0.07, mid + 0.07)) slabF(m, f, -W / 2, W / 2, a, b, 0, t, col(4), undefined, false);
  // Studs: every ~1.3 m where there is no opening.
  const panels = Math.max(1, Math.round(W / 1.3));
  for (let i = 1; i < panels; i++) {
    const u = -W / 2 + (i / panels) * W;
    for (const [a, b] of freeSpans(s.open, u - 0.05, u + 0.05, y0 + 0.16, y1 - 0.17)) slabF(m, f, u - 0.05, u + 0.05, a, b, 0, t - 0.005, col(10 + i), undefined, false);
  }
  // Diagonal braces in the end panels (and a cross in the middle of long walls), only where the panel is clear.
  if (s.lod > 1) {
    const pw = Math.min(1.1, W / panels);
    const brace = (ua: number, ub: number, ya: number, yb: number, k: number) => {
      if (!hasRoom(Math.min(ua, ub) - 0.05, Math.max(ua, ub) + 0.05, Math.min(ya, yb), Math.max(ya, yb))) return;
      beam(m, fp(f, ua, ya, t * 0.6), fp(f, ub, yb, t * 0.6), 0.06, 0.11, col(30 + k), false);
    };
    brace(-W / 2 + 0.16, -W / 2 + pw, y0 + 0.16, mid - 0.07, 1);
    brace(W / 2 - 0.16, W / 2 - pw, y0 + 0.16, mid - 0.07, 2);
    brace(-W / 2 + 0.16, -W / 2 + pw, y1 - 0.17, mid + 0.07, 3);
    brace(W / 2 - 0.16, W / 2 - pw, y1 - 0.17, mid + 0.07, 4);
  }
}

/** The triangle above a wall under a gable roof: boards with slanted tops, or plaster with king post and braces. */
export function gableWall(m: Mesher, f: Frame, W: number, yb: number, rise: number, s: WallSpec, attic: { win: Mesher; u: number; yc: number } | null = null): void {
  const { seed } = s, topAt = (u: number) => yb + rise * (1 - Math.abs(u) / (W / 2));
  const base: P3[] = [fp(f, -W / 2, yb, 0.0), fp(f, W / 2, yb, 0.0), fp(f, 0, yb + rise, 0.0)];
  const out: P3 = [f.nx, 0, f.nz];
  const plaster = s.style === 'plaster';
  m.setMat(plaster ? MAT.plaster : MAT.timber);
  tn(m, base[0], base[1], base[2], plaster ? jit(s.color, seed, 90, 0.04) : shade(s.color, 0.5), out);
  if (!plaster) {
    const pitch = s.style === 'batten' ? 0.36 : 0.27;
    let u = -W / 2, i = 0;
    while (u < W / 2 - 0.02) {
      const bw = pitch * (0.85 + rnd(seed, 200 + i) * 0.3), ub = Math.min(u + bw, W / 2), gap = 0.012;
      const t0 = topAt(u + gap) - 0.012, t1 = topAt(ub - gap) - 0.012, col = mixc(jit(s.color, seed + 'g', i, 0.12), 0x8d8a82, 0.12 + 0.2 * s.wear);
      const lift = 0.025 + rnd(seed, 210 + i) * 0.015;
      if (Math.min(t0, t1) > yb + 0.02 || Math.max(t0, t1) > yb + 0.05) m.quad(fp(f, u + gap, yb, lift), fp(f, ub - gap, yb, lift), fp(f, ub - gap, Math.max(yb + 0.01, t1), lift), fp(f, u + gap, Math.max(yb + 0.01, t0), lift), col);
      u += bw; i++;
    }
  } else if (s.timbered && s.lod > 0) {
    const tt = 0.07, col = (k: number) => jit(s.trim, seed, 300 + k, 0.1);
    m.setMat(MAT.timber);
    beam(m, fp(f, -W / 2 + 0.03, yb, tt / 2), fp(f, 0, yb + rise - 0.03, tt / 2), 0.08, 0.15, col(1), false);
    beam(m, fp(f, W / 2 - 0.03, yb, tt / 2), fp(f, 0, yb + rise - 0.03, tt / 2), 0.08, 0.15, col(2), false);
    slabF(m, f, -0.06, 0.06, yb, yb + rise - 0.1, 0, tt, col(3), undefined, false);
    if (s.lod > 1) {
      const cy = yb + rise * 0.42, hw = (W / 2) * (1 - 0.42) - 0.1;
      slabF(m, f, -hw, hw, cy - 0.06, cy + 0.06, 0, tt, col(4), undefined, false);
      beam(m, fp(f, -hw, cy, tt * 0.6), fp(f, -0.06, cy + rise * 0.28, tt * 0.6), 0.06, 0.1, col(5), false);
      beam(m, fp(f, hw, cy, tt * 0.6), fp(f, 0.06, cy + rise * 0.28, tt * 0.6), 0.06, 0.1, col(6), false);
    }
  }
  if (attic && s.lod > 0) {
    m.setMat(MAT.timber);
    const ww = 0.5, wh = 0.55;
    fq(attic.win, f, attic.u - ww / 2, attic.yc - wh / 2, attic.u + ww / 2, attic.yc + wh / 2, 0.035, 0xffffff);
    slabF(m, f, attic.u - ww / 2 - 0.07, attic.u + ww / 2 + 0.07, attic.yc - wh / 2 - 0.08, attic.yc - wh / 2, 0, 0.12, s.trim);
    slabF(m, f, attic.u - ww / 2 - 0.07, attic.u - ww / 2, attic.yc - wh / 2, attic.yc + wh / 2, 0, 0.07, s.trim, undefined, false);
    slabF(m, f, attic.u + ww / 2, attic.u + ww / 2 + 0.07, attic.yc - wh / 2, attic.yc + wh / 2, 0, 0.07, s.trim, undefined, false);
    slabF(m, f, attic.u - ww / 2 - 0.07, attic.u + ww / 2 + 0.07, attic.yc + wh / 2, attic.yc + wh / 2 + 0.07, 0, 0.07, s.trim, undefined, false);
    fq(m, f, attic.u - 0.012, attic.yc - wh / 2, attic.u + 0.012, attic.yc + wh / 2, 0.045, s.trim);
  }
  m.setMat(MAT.timber);
}

export interface WindowSpec { u: number; yc: number; ww: number; wh: number; shutters: boolean; box: boolean; key: string }

/** A framed, shuttered window: oiled-cloth / glass pane that glows at night (into `win`), sill, lintel, shutters with hinges, flower box. */
export function windowAt(m: Mesher, win: Mesher, f: Frame, w: WindowSpec, trim: string, shutter: string, lod: Lod): void {
  const { u, yc, ww, wh } = w, y0 = yc - wh / 2, y1 = yc + wh / 2, t = 0.065;
  m.setMat(MAT.timber);
  fq(win, f, u - ww / 2, y0, u + ww / 2, y1, 0.03, 0xffffff);
  const col = jit(trim, w.key, 1, 0.1);
  slabF(m, f, u - ww / 2 - t, u + ww / 2 + t, y0 - 0.09, y0, 0, 0.16, shade(col, 1.12));                         // sill
  slabF(m, f, u - ww / 2 - t, u - ww / 2, y0, y1, 0, 0.07, col, undefined, false);                                   // jambs
  slabF(m, f, u + ww / 2, u + ww / 2 + t, y0, y1, 0, 0.07, col, undefined, false);
  slabF(m, f, u - ww / 2 - t - 0.03, u + ww / 2 + t + 0.03, y1, y1 + 0.09, 0, 0.09, col, undefined, false);          // lintel
  if (lod > 0) {
    // Muntins: a cross over the pane (two panes high for tall windows).
    fq(m, f, u - 0.012, y0, u + 0.012, y1, 0.04, col);
    fq(m, f, u - ww / 2, yc - 0.012, u + ww / 2, yc + 0.012, 0.04, col);
  }
  if (w.shutters && lod > 0) {
    const sw = ww / 2 - 0.01;
    for (const sgn of [-1, 1]) {
      const ua = sgn < 0 ? u - ww / 2 - t - sw : u + ww / 2 + t, ub = ua + sw, sy0 = y0 - 0.04, sy1 = y1 + 0.04;
      const n = lod > 1 ? 3 : 1;
      for (let k = 0; k < n; k++) fq(m, f, ua + (k * sw) / n + 0.006, sy0, ua + ((k + 1) * sw) / n - 0.006, sy1, 0.05, jit(shutter, w.key + (sgn > 0 ? 'r' : 'l'), k, 0.14));
      if (lod > 1) {
        for (const yy of [sy0 + 0.12, sy1 - 0.16]) slabF(m, f, ua, ub, yy, yy + 0.07, 0.05, 0.065, shade(shutter, 0.62), undefined, false);
        for (const yy of [sy0 + 0.15, sy1 - 0.13]) { const p = fp(f, sgn < 0 ? ua : ub, yy, 0.06); m.box(p[0], p[1], p[2], 0.04, 0.04, 0.03, 0x2a2a2c); }
      }
    }
  }
  if (w.box && lod > 1) {
    const bx = jit('#6a4a30', w.key, 5, 0.1);
    slabF(m, f, u - ww / 2 - 0.05, u + ww / 2 + 0.05, y0 - 0.34, y0 - 0.1, 0.1, 0.26, bx);
    for (let k = 0; k < 4; k++) {
      const uu = u - ww / 2 + 0.07 + (k / 3) * (ww - 0.14), p0 = fp(f, uu, y0 - 0.1, 0.18);
      m.cone(p0[0], p0[1], p0[2], 0.075, 0.16, 5, jit('#4f8a3c', w.key, 20 + k, 0.15));
      if (rnd(w.key, 30 + k) < 0.7) { const p = fp(f, uu, y0 + 0.04, 0.18); m.box(p[0], p[1], p[2], 0.05, 0.05, 0.05, pickOf(['#d94f3a', '#e8c43a', '#c46ad0', '#f0ece0'], rnd(w.key, 40 + k))); }
    }
  }
}

export interface DoorSpec { u: number; width: number; height: number; double: boolean; barred: boolean; hood: boolean; key: string }

/** A panelled plank door in a heavy frame: ledges, a Z-brace, iron strap hinges, handle and ring, and stone steps. */
export function doorAt(m: Mesher, f: Frame, dr: DoorSpec, trim: string, wood: string, lod: Lod, step = 0, stepKind: 'stone' | 'plank' = 'stone'): void {
  const { u, width: dw, height: dh } = dr, hw = dw / 2, t = 0.1;
  m.setMat(MAT.timber);
  const frameCol = jit(trim, dr.key, 1, 0.08), iron = 0x2e2e30;
  const y0 = step;   // threshold height above the plinth origin
  slabF(m, f, u - hw - t, u - hw, y0, y0 + dh + 0.1, 0, 0.12, frameCol, undefined, false);
  slabF(m, f, u + hw, u + hw + t, y0, y0 + dh + 0.1, 0, 0.12, frameCol, undefined, false);
  slabF(m, f, u - hw - t - 0.05, u + hw + t + 0.05, y0 + dh, y0 + dh + 0.14, 0, 0.14, shade(frameCol, 0.85));
  // Leaf: vertical planks with a little variation in depth.
  const leaves = dr.double ? 2 : 1, lw = dw / leaves;
  for (let L = 0; L < leaves; L++) {
    const ua = u - hw + L * lw, nb = Math.max(3, Math.round(lw / 0.22));
    for (let k = 0; k < nb; k++) fq(m, f, ua + (k / nb) * lw + 0.005, y0, ua + ((k + 1) / nb) * lw - 0.005, y0 + dh, 0.04 + rnd(dr.key, L * 9 + k) * 0.012, jit(wood, dr.key + 'd', L * 9 + k, 0.14));
    if (lod > 1) {
      for (const yy of [y0 + 0.22, y0 + dh - 0.3]) slabF(m, f, ua + 0.02, ua + lw - 0.02, yy, yy + 0.13, 0.04, 0.065, shade(wood, 0.62), undefined, false);
      beam(m, fp(f, ua + 0.05, y0 + 0.28, 0.07), fp(f, ua + lw - 0.05, y0 + dh - 0.24, 0.07), 0.035, 0.1, shade(wood, 0.58), false);
      // Iron strap hinges from the outer edge, and the handle ring on the meeting stile.
      for (const yy of [y0 + 0.3, y0 + dh - 0.37]) {
        const edge = (dr.double && L === 1) ? ua + lw : ua, dir = (dr.double && L === 1) ? -1 : 1;
        slabF(m, f, Math.min(edge, edge + dir * lw * 0.55), Math.max(edge, edge + dir * lw * 0.55), yy, yy + 0.07, 0.065, 0.085, iron, undefined, false);
        for (const du of [0.04, lw * 0.5]) { const pp = fp(f, edge + dir * du, yy + 0.035, 0.095); m.box(pp[0], pp[1], pp[2], 0.045, 0.045, 0.03, 0x1c1c1e); }
      }
      const hu = dr.double ? u + (L === 0 ? 0.1 : -0.1) : u + hw - 0.17, hp = fp(f, hu, y0 + dh * 0.48, 0.09);
      m.box(hp[0], hp[1], hp[2], 0.05, 0.05, 0.05, iron);
      slabF(m, f, hu - 0.04, hu + 0.04, y0 + dh * 0.48 - 0.12, y0 + dh * 0.48 - 0.1, 0.085, 0.1, iron, undefined, false);
    }
  }
  if (dr.barred && lod > 0) {
    // Heavy cross bar in iron brackets and long iron straps across both leaves.
    const by = y0 + dh * 0.47;
    beam(m, fp(f, u - hw - 0.12, by, 0.14), fp(f, u + hw + 0.12, by, 0.14), 0.09, 0.14, shade(wood, 0.78));
    for (const sgn of [-1, 1]) slabF(m, f, sgn * (hw - 0.12) - 0.07, sgn * (hw - 0.12) + 0.07, by - 0.12, by + 0.12, 0.05, 0.19, iron, undefined, false);
    if (lod > 1) for (const yy of [y0 + 0.4, y0 + dh - 0.45]) slabF(m, f, u - hw + 0.03, u + hw - 0.03, yy, yy + 0.09, 0.062, 0.078, iron, undefined, false);
  }
  if (dr.hood && lod > 1) {
    // A small pent hood over the door on two brackets.
    for (const sgn of [-1, 1]) beam(m, fp(f, u + sgn * (hw + 0.1), y0 + dh + 0.05, 0.05), fp(f, u + sgn * (hw + 0.1), y0 + dh + 0.55, 0.75), 0.05, 0.06, frameCol);
    qn(m, fp(f, u - hw - 0.3, y0 + dh + 0.58, 0.85), fp(f, u + hw + 0.3, y0 + dh + 0.58, 0.85), fp(f, u + hw + 0.3, y0 + dh + 0.95, 0.0), fp(f, u - hw - 0.3, y0 + dh + 0.95, 0.0), shade(wood, 0.9), [0, 1, 0]);
  }
  // Steps up to the door (a low flagstone when the floor is level with the plinth).
  if (lod > 0) {
    const sc = stepKind === 'stone' ? 0x8d887e : 0x7a5c3c, nSteps = step > 0 ? Math.max(1, Math.ceil(step / 0.19)) : 1;
    m.setMat(stepKind === 'stone' ? MAT.plaster : MAT.timber);
    for (let k = 0; k < nSteps; k++) {
      const hgt = step > 0 ? step * (1 - k / nSteps) : 0.14, depth = 0.42 * (k + 1) + 0.04;
      const p = fp(f, u, 0, depth / 2);
      const alongX = Math.abs(f.nx) < 0.5;
      m.box(p[0], 0, p[2], alongX ? dw + 0.5 : depth, Math.max(0.06, hgt), alongX ? depth : dw + 0.5, jit(sc, dr.key, 50 + k, 0.1), shade(sc, 1.1));
    }
  }
  m.setMat(MAT.timber);
}

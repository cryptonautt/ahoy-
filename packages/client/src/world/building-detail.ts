// The detailed recipes for the village's houses and sheds: house, tavern, longhouse, storehouse (the merchants' sheds), boat shed,
// hut, well, market stall and the pier. Pure Mesher recipes in building-local coordinates (+X across the front, +Z toward the
// door, +Y up, origin at the floor centre); settlements.ts calls them. Footprints come from the shared Building (w, d, h, yaw, kind):
// only the roof overhang, porch, steps and a few add-ons stand outside it. Everything is deterministic from the building id.
//
// Detail levels: 0 = a plain box with a gabled roof; 1 = walls dressed in their style, stone plinth, roof courses, doors, windows,
// chimney; 2 = everything: frame braces, shutters, barn hardware, add-ons, props, rafter tails.
import type { Building } from '@ahoy/shared';
import type { Mesher } from './mesher';
import type { BuildOut, Detail } from './settlements';
import {
  MAT, barrel, beam, bench, crate, firewood, fp, fq, frameBack, frameFront, frameLeft, frameRight, gableRoof, gardenBed, hayBale,
  jit, leaningTool, mixc, netRack, pickOf, qn, rnd, sack, shade, slabF, slopeRows, stoneCourses, tn, waterButt, type Frame, type Lod, type P3, type RoofStyle,
} from './building-parts';
import { doorAt, gableWall, wallFace, windowAt, type Opening, type WallSpec, type WindowSpec } from './building-walls';
import { ROOF_WOOD, THATCH_COLS, TILE_COLS, buildingVariant, type Addon, type BuildingVariant, type Slot } from './building-variants';

const STONE_DARK = 0x4a463e;
const key = (b: { id: string }, s: string) => `${b.id}.${s}`;

/** Stone or coral-rock plinth with visible courses on all four sides (floor level at y = 0.45). */
function plinth(m: Mesher, b: Building, lod: Lod): void {
  const pw = b.w + 0.12, pd = b.d + 0.12, coral = rnd(b.id, 61) < 0.35;
  m.setMat(MAT.plaster);
  m.box(0, 0, 0, pw, 0.45, pd, STONE_DARK, mixc(STONE_DARK, 0xa89c86, 0.35));
  if (lod > 0) {
    stoneCourses(m, frameFront(pw, pd), pw, 0.0, 0.45, key(b, 'sf'), coral, lod);
    stoneCourses(m, frameBack(pw, pd), pw, 0.0, 0.45, key(b, 'sb'), coral, lod);
    stoneCourses(m, frameRight(pw, pd), pd, 0.0, 0.45, key(b, 'sr'), coral, lod);
    stoneCourses(m, frameLeft(pw, pd), pd, 0.0, 0.45, key(b, 'sl'), coral, lod);
  }
  m.setMat(MAT.timber);
}

/** A hanging lantern on an iron bracket; its glass goes into the window mesher so it glows at night. */
function lanternAt(o: BuildOut, f: Frame, u: number, y: number, reach: number, lod: Lod): void {
  const m = o.solid;
  beam(m, fp(f, u, y + 0.1, 0.02), fp(f, u, y + 0.1, reach), 0.035, 0.045, 0x2a2a2c);
  if (lod > 1) beam(m, fp(f, u, y - 0.25, 0.02), fp(f, u, y + 0.1, reach * 0.8), 0.03, 0.035, 0x2a2a2c);
  const p = fp(f, u, y - 0.2, reach);
  beam(m, [p[0], y + 0.1, p[2]], [p[0], y - 0.04, p[2]], 0.012, 0.012, 0x2a2a2c, false);
  o.windows.box(p[0], p[1] - 0.04, p[2], 0.14, 0.2, 0.14, 0xffffff);
  m.box(p[0], p[1] + 0.16, p[2], 0.2, 0.04, 0.2, 0x2a2a2c);
  m.cone(p[0], p[1] + 0.2, p[2], 0.12, 0.08, 4, 0x2a2a2c);
  m.box(p[0], p[1] - 0.06 - 0.04, p[2], 0.17, 0.03, 0.17, 0x2a2a2c);
}

function chimneyAt(m: Mesher, cx: number, cz: number, y0: number, top: number, big: boolean, lod: Lod, seed: string): void {
  const s = big ? 0.95 : 0.72;
  m.setMat(MAT.plaster);
  const col = jit('#8d887e', seed, 1, 0.1);
  m.box(cx, y0, cz, s, top - y0, s, col, shade(col, 0.8));
  for (let k = 0; k < 4; k++) {
    const yy = top - 1.2 + k * 0.28; if (yy < y0) continue;
    m.box(cx, yy, cz, s + 0.04, 0.05, s + 0.04, shade(col, 0.72 + 0.08 * (k % 2)));
  }
  m.box(cx, top - 0.02, cz, s + 0.26, 0.11, s + 0.26, shade(col, 0.7), 0x2a2622);
  if (lod > 1) { m.cyl(cx - s * 0.2, top + 0.09, cz, 0.12, 0.1, 0.22, 6, 0x6e3a2a, true); m.cyl(cx + s * 0.2, top + 0.09, cz, 0.12, 0.1, 0.22, 6, 0x6e3a2a, true); }
  m.setMat(MAT.timber);
}

/** A gabled dormer on one roof slope: front wall with a glowing window, two cheeks, a little shingled roof. */
function dormer(o: BuildOut, f: Frame, u: number, y0: number, n0: number, y1: number, trim: string, wall: string, roofCol: string, seed: string): void {
  const m = o.solid, dy = y1 - y0, s = 0.3, nf = n0 * (1 - s), yb = y0 + dy * s, hh = 0.85, hw = 0.46;
  const nb = n0 * (1 - s - hh / dy);
  if (nb < 0.15) return;
  const out: P3 = [f.nx, 0, f.nz];
  m.setMat(MAT.plaster);
  fq(m, f, u - hw, yb - 0.02, u + hw, yb + hh, nf, wall);
  for (const sg of [-1, 1]) tn(m, fp(f, u + sg * hw, yb - 0.02, nf), fp(f, u + sg * hw, yb + hh, nf), fp(f, u + sg * hw, yb + hh, nb), shade(wall, 0.85), [sg * -f.uz, 0, sg * f.ux]);
  m.setMat(MAT.timber);
  const wy = yb + hh * 0.5;
  fq(o.windows, f, u - 0.24, wy - 0.26, u + 0.24, wy + 0.26, nf + 0.03, 0xffffff);
  slabF(m, f, u - 0.31, u + 0.31, wy - 0.34, wy - 0.26, nf, nf + 0.12, trim);
  slabF(m, f, u - 0.31, u - 0.24, wy - 0.26, wy + 0.26, nf, nf + 0.06, trim, undefined, false);
  slabF(m, f, u + 0.24, u + 0.31, wy - 0.26, wy + 0.26, nf, nf + 0.06, trim, undefined, false);
  slabF(m, f, u - 0.31, u + 0.31, wy + 0.26, wy + 0.33, nf, nf + 0.06, trim, undefined, false);
  // Roof: two slopes meeting at a ridge along n, plus the front gable triangle.
  const rr = yb + hh + 0.4, ex = 0.12;
  tn(m, fp(f, u - hw, yb + hh, nf + ex), fp(f, u + hw, yb + hh, nf + ex), fp(f, u, rr, nf + ex), shade(wall, 0.95), out);
  m.setMat(MAT.shingle);
  for (const sg of [-1, 1]) qn(m, fp(f, u + sg * (hw + ex), yb + hh - 0.04, nf + ex + 0.06), fp(f, u + sg * (hw + ex), yb + hh - 0.04, nb), fp(f, u, rr + 0.04, nb), fp(f, u, rr + 0.04, nf + ex + 0.06), jit(roofCol, seed, sg + 3, 0.1), [sg * f.ux, 1, sg * f.uz]);
  m.setMat(MAT.timber);
}

interface Layout { front: WindowSpec[]; back: WindowSpec[]; right: WindowSpec[]; left: WindowSpec[]; doorU: number; dw: number; dh: number }

function windowsOf(b: Building, v: BuildingVariant, y0: number, doorU: number, dw: number): Layout {
  const store = b.kind === 'storehouse', tavern = b.kind === 'tavern', long = b.kind === 'longhouse';
  const w = b.w, dp = b.d, h = b.h;
  const mk = (u: number, yc: number, ww: number, wh: number, k: string, shut = true): WindowSpec => ({ u, yc, ww, wh, shutters: shut, box: rnd(b.id, k.length * 7 + Math.round(u * 5)) < 0.3, key: key(b, k) });
  const lay: Layout = { front: [], back: [], right: [], left: [], doorU, dw, dh: 0 };
  const yc = Math.min(y0 + 1.0, h - 0.95);
  if (store) {
    // Plank sheds keep the walls tight: one small high vent window on each long side and none on the door side.
    for (const arr of [lay.right, lay.left]) arr.push(mk(0, Math.min(h - 0.7, y0 + 1.55), 0.5, 0.42, 'v', false));
    return lay;
  }
  const count = long ? Math.max(3, Math.floor(w / 3.2)) : w > 9 ? 3 : 2;
  const span = long ? w * 0.82 : w * (count === 2 ? 0.56 : 0.6);
  for (let i = 0; i < count; i++) {
    const u = count === 1 ? 0 : -span / 2 + (i / (count - 1)) * span;
    if (Math.abs(u - doorU) < dw / 2 + 0.85) continue;
    lay.front.push(mk(u, yc, 0.7, 0.8, `f${i}`));
    if (tavern && h >= 3.2) lay.front.push(mk(u, Math.min(h - 0.62, y0 + 2.1), 0.62, 0.7, `u${i}`));
  }
  if (tavern && h >= 3.2) lay.front.push(mk(doorU, Math.min(h - 0.62, y0 + 2.55), 0.62, 0.55, 'ud', true));
  const sideN = dp > 6 ? 2 : 1;
  for (let i = 0; i < sideN; i++) {
    const u = sideN === 1 ? 0 : (i ? 1 : -1) * dp * 0.2;
    lay.right.push(mk(u, yc, 0.62, 0.72, `r${i}`)); lay.left.push(mk(u, yc, 0.62, 0.72, `l${i}`));
    if (tavern && h >= 3.2) { lay.right.push(mk(u, Math.min(h - 0.62, y0 + 2.1), 0.55, 0.62, `ru${i}`)); lay.left.push(mk(u, Math.min(h - 0.62, y0 + 2.1), 0.55, 0.62, `lu${i}`)); }
  }
  if (rnd(b.id, 66) < 0.6) lay.back.push(mk((rnd(b.id, 67) - 0.5) * w * 0.4, yc, 0.62, 0.72, 'b0'));
  void v;
  return lay;
}

const openingOf = (w: WindowSpec): Opening => ({ u0: w.u - w.ww / 2, u1: w.u + w.ww / 2, y0: w.yc - w.wh / 2, y1: w.yc + w.wh / 2 });

/** House, tavern, longhouse and storehouse (merchants' shed): the main timber building. */
export function timberBuilding(b: Building, o: BuildOut, d: Detail): void {
  const m = o.solid, v = buildingVariant(b), id = b.id, lod = d as Lod;
  const store = b.kind === 'storehouse', tavern = b.kind === 'tavern', long = b.kind === 'longhouse', ridgeX = long;
  const w = b.w, dp = b.d, h = b.h;
  const roofStyle: RoofStyle = b.roof === 'tile' ? 'tile' : b.roof === 'thatch' ? 'thatch' : 'plank';
  const cols = roofStyle === 'tile' ? TILE_COLS : roofStyle === 'thatch' ? THATCH_COLS : ROOF_WOOD;
  const roofBase = pickOf(cols, rnd(id, 2)), roofCols = [roofBase, shade(roofBase, 0.88), shade(roofBase, 1.08)];
  const wood = pickOf(ROOF_WOOD, rnd(id, 70));
  const plasterWall = v.wall === 'plaster';
  const lift = store ? 0.42 : 0, y0 = store ? lift : 0.45;
  const rise = (ridgeX ? Math.max(1.3, dp * 0.38) : Math.max(1.2, w * 0.34)) * v.pitch * (roofStyle === 'thatch' ? 1.12 : 1);

  if (d === 0) {
    // Silhouette only.
    m.box(0, 0, 0, w, h, dp, v.wallColor, v.wallColor);
    m.gable(0, h, 0, w, dp, rise, 0.4, roofBase, v.wallColor, ridgeX);
    m.box(v.doorU * w, 0.1, dp / 2 + 0.03, 1.0, 1.9, 0.08, 0x4a3220);
    return;
  }

  // Walls: a base box (dark where boards leave gaps), then the dressed faces.
  const wallBase = plasterWall ? jit(v.wallColor, id, 1, 0.05) : v.wall === 'clapboard' ? shade(v.wallColor, 0.7) : shade(v.wallColor, 0.42);
  m.setMat(plasterWall ? MAT.plaster : MAT.timber);
  m.box(0, store ? lift : 0.2, 0, w, h - (store ? lift : 0.2), dp, wallBase, wallBase);
  m.setMat(MAT.timber);

  if (store) {
    // Raised floor on stone piers with a dark crawl space behind them.
    m.box(0, 0, 0, w - 0.5, lift, dp - 0.5, 0x15110d);
    m.setMat(MAT.plaster);
    const px = [-w / 2 + 0.3, 0, w / 2 - 0.3], pz = [-dp / 2 + 0.3, dp / 2 - 0.3];
    for (const x of px) for (const z of pz) { const c = jit('#8d887e', id, Math.round(x * 3 + z * 7), 0.12); m.box(x, 0, z, 0.5, lift - 0.05, 0.5, c, shade(c, 1.1)); m.box(x, lift - 0.05, z, 0.62, 0.05, 0.62, shade(c, 0.85), shade(c, 1.15)); }
    m.setMat(MAT.timber);
  } else plinth(m, b, lod);

  // Layout of openings.
  const dw = store ? 2.0 : tavern ? 1.5 : 1.0, dh = Math.min(store ? 2.35 : 1.95, h - y0 - 0.35);
  const doorU = tavern || store ? 0 : v.doorU * w;
  const lay = windowsOf(b, v, y0, doorU, dw);
  const doorOpen: Opening = { u0: doorU - dw / 2 - 0.12, u1: doorU + dw / 2 + 0.12, y0, y1: y0 + dh + 0.15 };
  const spec = (wid: number, k: string, open: Opening[]): WallSpec => ({ style: v.wall, color: v.wallColor, trim: v.trim, seed: key(b, k), y0, y1: h, lod, open, timbered: v.timbered, wear: v.wear });
  const walls: [Frame, number, string, Opening[], WindowSpec[]][] = [
    [frameFront(w, dp), w, 'wf', [doorOpen, ...lay.front.map(openingOf)], lay.front],
    [frameBack(w, dp), w, 'wb', lay.back.map(openingOf), lay.back],
    [frameRight(w, dp), dp, 'wr', lay.right.map(openingOf), lay.right],
    [frameLeft(w, dp), dp, 'wl', lay.left.map(openingOf), lay.left],
  ];
  for (const [f, W, k, open, wins] of walls) {
    wallFace(m, f, W, spec(W, k, open));
    if (lod > 0) for (const ws of wins) windowAt(m, o.windows, f, ws, v.trim, v.shutter, lod);
  }
  // Corner posts on plank and clapboard walls.
  if (!plasterWall && lod > 1) for (const sx of [-1, 1]) for (const sz of [-1, 1]) m.box(sx * (w / 2 + 0.005), y0, sz * (dp / 2 + 0.005), 0.12, h - y0, 0.12, jit(v.trim, id, 5 + sx + sz * 2, 0.1));

  // Door.
  const ff = frameFront(w, dp);
  doorAt(m, ff, { u: doorU, width: dw, height: dh, double: tavern || store, barred: store, hood: !store && !tavern && rnd(id, 71) < 0.4, key: key(b, 'door') }, v.trim, store ? '#6a4a30' : '#5a3d28', lod, store ? lift : 0.45, store ? 'plank' : 'stone');

  // Roof and gable walls.
  const ov = roofStyle === 'thatch' ? 0.55 : 0.42, gov = roofStyle === 'thatch' ? 0.3 : 0.22;
  const gFrames: [Frame, number][] = ridgeX ? [[frameRight(w, dp), dp], [frameLeft(w, dp), dp]] : [[frameFront(w, dp), w], [frameBack(w, dp), w]];
  gFrames.forEach(([f, W], i) => {
    const attic = !ridgeX && i === 0 && lod > 1 && rise > 1.5 && !store && roofStyle !== 'thatch' && !v.dormer && rnd(id, 72) < 0.6 ? { win: o.windows, u: 0, yc: h + rise * 0.3 } : null;
    gableWall(m, f, W, h, rise, spec(W, i ? 'gb' : 'ga', []), attic);
  });
  const info = gableRoof(m, { w, d: dp, h, rise, ov, gov, ridgeX, style: roofStyle, colors: roofCols, seed: key(b, 'roof'), wood: roofStyle === 'thatch' ? '#6a4f2e' : `#${wood.slice(1)}`, lod, crossed: v.crossedSpars });

  if (lod > 1 && v.dormer && roofStyle !== 'thatch') dormer(o, info.fa, (rnd(id, 73) - 0.5) * info.L * 0.35, info.y0, info.n0, info.y1, v.trim, v.wallColor, roofBase, key(b, 'dormer'));

  // Chimney (and smoke) where the building keeps a fire.
  if (v.chimney) {
    const cx = ridgeX ? w * 0.28 : w * 0.22, cz = ridgeX ? -dp * 0.1 : -dp * 0.18, top = info.ridgeY + 0.85;
    chimneyAt(m, cx, cz, h - 0.4, top, tavern || long, lod, key(b, 'chim'));
    const p = m.to(cx, top + 0.5, cz);
    o.smokes.push({ x: p[0], y: p[1], z: p[2] });
  }

  if (tavern) tavernExtras(b, o, v, lod);
  if (store) storeExtras(b, o, v, lod, info.ridgeY, lift);
  else if (lod > 1 && (long || rnd(id, 77) < 0.5)) lanternAt(o, ff, doorU + dw / 2 + 0.55, 2.0 + y0 - 0.45, 0.4, lod);
  if (lod > 1) addons(b, o, v, info.y0, roofStyle, ov, y0);
}

/** Tavern: a deep porch with railings, bench and tiled lean-to roof, the mug signboard on its bracket, hanging lamps. */
function tavernExtras(b: Building, o: BuildOut, v: BuildingVariant, lod: Lod): void {
  const m = o.solid, id = b.id, w = b.w, dp = b.d, f = frameFront(w, dp), pw = w * 0.7, pd = 2.8, wood = '#6a4a30', plank = '#8a6a46';
  // Deck planks over a low sill beam.
  m.box(0, 0, dp / 2 + pd / 2, pw, 0.28, pd, shade(plank, 0.5), shade(plank, 0.9));
  if (lod > 0) {
    m.setMat(MAT.timber);
    for (let u = -pw / 2; u < pw / 2 - 0.03; u += 0.3) qn(m, fp(f, u + 0.012, 0.285, 0.45), fp(f, u + 0.288, 0.285, 0.45), fp(f, u + 0.288, 0.285, pd), fp(f, u + 0.012, 0.285, pd), jit(plank, key(b, 'deck'), Math.round(u * 10), 0.14), [0, 1, 0]);
    m.box(0, 0, dp / 2 + pd - 0.02, pw + 0.2, 0.3, 0.1, '#8d887e');
  }
  const roofY0 = 2.5, roofY1 = 3.15, py = [-pw / 2 + 0.12, pw / 2 - 0.12];
  for (const u of py) {
    beam(m, fp(f, u, 0.28, pd - 0.15), fp(f, u, roofY0 + 0.05, pd - 0.15), 0.18, 0.18, shade(wood, 1.05));
    if (lod > 1) {
      beam(m, fp(f, u, roofY0 - 0.5, pd - 0.15), fp(f, u + (u < 0 ? 0.5 : -0.5), roofY0 + 0.02, pd - 0.15), 0.07, 0.07, wood);
    }
  }
  beam(m, fp(f, -pw / 2 - 0.1, roofY0 + 0.05, pd - 0.15), fp(f, pw / 2 + 0.1, roofY0 + 0.05, pd - 0.15), 0.16, 0.2, shade(wood, 0.9));
  slopeRows(m, f, -pw / 2 - 0.3, pw / 2 + 0.3, roofY0 - 0.05, pd + 0.2, roofY1, 0.0, { style: 'tile', colors: [pickOf(TILE_COLS, rnd(id, 5)), shade(pickOf(TILE_COLS, rnd(id, 5)), 0.9)], seed: key(b, 'porch'), dark: shade(wood, 0.5), lod });
  // Railings: front rail with a gap for the steps, sides full; balusters.
  if (lod > 1) {
    const railY = 0.28 + 0.9, gap = 0.9;
    const rail = (ua: number, ub: number, n: number) => { beam(m, fp(f, ua, railY, n), fp(f, ub, railY, n), 0.06, 0.08, wood); beam(m, fp(f, ua, 0.55, n), fp(f, ub, 0.55, n), 0.05, 0.06, wood); for (let u = ua + 0.12; u < ub - 0.05; u += 0.28) beam(m, fp(f, u, 0.28, n), fp(f, u, railY, n), 0.045, 0.045, shade(wood, 1.1), false); };
    rail(-pw / 2 + 0.12, -gap / 2, pd - 0.15); rail(gap / 2, pw / 2 - 0.12, pd - 0.15);
    for (const sg of [-1, 1]) { const u = sg * (pw / 2 - 0.12); beam(m, fp(f, u, railY, 0.4), fp(f, u, railY, pd - 0.15), 0.06, 0.08, wood); beam(m, fp(f, u, 0.55, 0.4), fp(f, u, 0.55, pd - 0.15), 0.05, 0.06, wood); for (let n = 0.6; n < pd - 0.3; n += 0.3) beam(m, fp(f, u, 0.28, n), fp(f, u, railY, n), 0.045, 0.045, shade(wood, 1.1), false); }
    // Steps through the gap.
    for (let k = 0; k < 2; k++) m.box(0, 0, dp / 2 + pd + 0.2 + k * 0.0 - 0.0 + 0.0, gap + 0.3 - k * 0.1, 0.14 * (2 - k), 0.35, '#8d887e');
    bench(m, -pw * 0.28, dp / 2 + 0.55, 1.5, true, key(b, 'bench'));
    barrel(m, pw * 0.34, 0.28, dp / 2 + 0.6, key(b, 'pb'), lod, 0.3, 0.7);
    lanternAt(o, f, -pw / 2 + 0.12, roofY0 - 0.15, 0, lod);
  }
  // Mug signboard on a wall bracket at the right-hand corner, facing the street (readable from the front).
  const sx = w / 2, sz = dp / 2 - 0.45, ax = sx + 1.1;
  beam(m, [sx, 2.8, sz], [ax, 2.8, sz], 0.1, 0.1, wood);
  beam(m, [sx, 2.1, sz], [sx + 0.95, 2.74, sz], 0.07, 0.07, wood);
  const bx = sx + 0.85;
  for (const dx of [-0.32, 0.32]) beam(m, [bx + dx, 2.8, sz], [bx + dx, 2.55, sz], 0.02, 0.02, 0x2a2a2c, false);
  const bg = '#7a2f24';
  m.box(bx, 1.82, sz, 0.95, 0.72, 0.07, bg, shade(bg, 1.2));
  for (const sg of [-1, 1]) {
    const z = sz + sg * 0.04, zi = z + sg * 0.005;
    const mug = '#e8dcc0', foam = '#fbf6ea';
    m.box(bx - 0.03, 1.94, zi + sg * 0.02, 0.3, 0.34, 0.04, mug);
    m.box(bx - 0.03, 2.28 - 0.0, zi + sg * 0.02, 0.32, 0.07, 0.045, foam);
    m.box(bx + 0.2, 2.04, zi + sg * 0.02, 0.1, 0.18, 0.04, mug);
    m.box(bx - 0.03, 1.9, zi + sg * 0.045, 0.16, 0.06, 0.01, '#caa56a');
    // Painted border.
    for (const [bw, bh, ox, oy] of [[0.95, 0.04, 0, 0.34], [0.95, 0.04, 0, -0.34], [0.04, 0.72, 0.455, 0], [0.04, 0.72, -0.455, 0]] as const) m.box(bx + ox, 1.82 + 0.36 + oy - 0.02, zi + sg * 0.01, bw, bh, 0.012, '#d4a72c');
  }
  void v;
}

/** Storehouse: a loading hatch and hoist beam with rope and pulley at the front gable, and a lamp by the door. */
function storeExtras(b: Building, o: BuildOut, v: BuildingVariant, lod: Lod, ridgeY: number, lift: number): void {
  const m = o.solid, id = b.id, w = b.w, dp = b.d, h = b.h, f = frameFront(w, dp);
  const wood = '#5a3d28', iron = 0x2e2e30, hy = h + (ridgeY - h) * 0.28;
  lanternAt(o, f, 1.45, lift + 2.0, 0.42, lod);
  if (lod < 1) return;
  // Loading hatch in the gable: frame, two leaves, one open a crack.
  slabF(m, f, -0.5, 0.5, hy - 0.05, hy + 0.9, 0, 0.1, shade(wood, 0.8));
  fq(m, f, -0.43, hy, 0, hy + 0.83, 0.07, jit('#6a4a30', id, 1, 0.12));
  fq(m, f, 0.01, hy, 0.43, hy + 0.83, 0.07, jit('#6a4a30', id, 2, 0.12));
  fq(o.windows, f, -0.43, hy, 0.43, hy + 0.83, 0.04, 0x000000);
  if (lod > 1) { for (const yy of [hy + 0.15, hy + 0.62]) slabF(m, f, -0.43, 0.43, yy, yy + 0.07, 0.07, 0.09, iron, undefined, false); }
  // Hoist: a beam out over the hatch, braced, with a pulley block, rope and hook.
  const by = hy + 1.15, out = 1.35;
  beam(m, fp(f, 0, by, -0.1), fp(f, 0, by, out), 0.14, 0.16, wood);
  beam(m, fp(f, 0, by - 0.8, 0.02), fp(f, 0, by - 0.02, out * 0.78), 0.09, 0.1, shade(wood, 0.9));
  if (lod > 1) {
    const p = fp(f, 0, by - 0.14, out - 0.08);
    m.box(p[0], p[1] - 0.06, p[2], 0.1, 0.2, 0.2, iron);
    beam(m, [p[0], p[1], p[2]], [p[0], 2.2, p[2] + 0.0], 0.025, 0.025, 0x8a7a55, false);
    m.box(p[0], 2.08, p[2], 0.08, 0.14, 0.04, iron);
    // A sack in a sling, hanging a little way down.
    sack(m, p[0], 1.55, p[2], key(b, 'hoistsack'));
    beam(m, [p[0], 2.2, p[2]], [p[0], 1.98, p[2]], 0.025, 0.025, 0x8a7a55, false);
  }
  void v;
}

/** Add-ons from the variant's kit: each stands in its slot, beside the walls, never further out than ADDON_REACH. */
function addons(b: Building, o: BuildOut, v: BuildingVariant, eaveY: number, roofStyle: RoofStyle, ov: number, floor: number): void {
  const m = o.solid, id = b.id, w = b.w, dp = b.d, lod: Lod = 2;
  const lowTo = b.kind === 'storehouse' ? floor : 0;
  for (const [slot, addon] of Object.entries(v.addons) as [Slot, Addon][]) {
    const side = slot === 'sideL' ? -1 : slot === 'sideR' ? 1 : 0;
    const k = key(b, `a.${slot}`);
    const sx = side * (w / 2), pz = slot === 'frontL' || slot === 'frontR' ? dp / 2 : slot === 'back' ? -dp / 2 : 0;
    const fx = slot === 'frontL' ? -w / 2 + 0.8 : slot === 'frontR' ? w / 2 - 0.8 : (rnd(id, 90) - 0.5) * w * 0.3;
    // A point `dist` out from the wall and `off` along it.
    const P = (dist: number, off: number): [number, number] => side !== 0 ? [sx + side * dist, off] : [fx + off, pz + (slot === 'back' ? -dist : dist)];
    const y = lowTo;
    switch (addon) {
      case 'firewood': {
        if (slot === 'back') { const [x, z] = P(0.45, 0.4); barrel(m, x, y, z, k, lod); break; }
        const [x, z] = side ? P(0.5, -dp * 0.12) : P(0.4, 0);
        firewood(m, x, z, side ? 4 : 3, 3, side ? 1.2 : 0.6, k, lod); break;
      }
      case 'waterButt': {
        const [x, z] = side ? [side * (w / 2 + ov), dp / 2 - 0.8] as [number, number] : P(0.4, 0);
        waterButt(m, x, z, k, lod);
        if (side && roofStyle !== 'thatch') {
          // Gutter along this eave and a downpipe into the butt.
          const gx = side * (w / 2 + ov - 0.03), gy = eaveY - 0.1;
          beam(m, [gx, gy, -dp / 2 - 0.2], [gx, gy, dp / 2 + 0.2], 0.1, 0.08, 0x4a4a46);
          beam(m, [gx, gy, z], [gx, 0.85, z], 0.06, 0.06, 0x4a4a46, false);
        }
        break;
      }
      case 'bench': { const [x, z] = side ? P(0.32, 0) : P(0.35, 0); bench(m, x, z, 1.4, !side, k); break; }
      case 'nets': if (side) { const [x, z] = P(0.6, 0); netRack(m, x, z, Math.min(1.3, dp * 0.28), side as 1 | -1, k, lod); } break;
      case 'garden': if (side) { const [x0] = P(0.35, 0), [x1] = P(1.95, 0); gardenBed(m, Math.min(x0, x1), Math.max(x0, x1), -0.7, 0.9, k, lod); } break;
      case 'tools': { const [x, z] = side ? P(0.04, dp * 0.24) : P(0.04, 0); if (side) leaningTool(m, x, z, side as 1 | -1, k); else { const z2 = pz + (slot === 'back' ? -0.04 : 0.04); leaningTool(m, fx, z2, 1, k); } break; }
      case 'barrels': { const [x, z] = P(0.5, -0.45), [x2, z2] = P(0.55, 0.4); barrel(m, x, y, z, k, lod); barrel(m, x2, y, z2, k + 'b', lod); if (rnd(k, 3) < 0.5) barrel(m, (x + x2) / 2 + side * 0.25, y, (z + z2) / 2 + (side ? 0 : 0.3), k + 'c', lod, 0.32, 0.7); break; }
      case 'hay': { const [x, z] = P(0.55, 0); hayBale(m, x, y, z, k); hayBale(m, x + 0.05, y + 0.46, z + 0.05, k + 'b'); break; }
      case 'sacks': { const [x, z] = P(0.45, 0); sack(m, x, y, z, k); sack(m, x + (side ? 0 : 0.45), y, z + (side ? 0.45 : 0), k + 'b'); sack(m, x + (side ? 0.0 : 0.2), y + 0.3, z + (side ? 0.2 : 0), k + 'c'); break; }
      case 'crates': { const [x, z] = P(0.5, 0), [x2, z2] = P(0.5, 0.9); crate(m, x, y, z, 0.8, k, lod); crate(m, x2, y, z2, 0.7, k + 'b', lod); crate(m, x + 0.05, y + 0.8, z + 0.1, 0.55, k + 'c', lod); break; }
      case 'leanTo': leanTo(b, o, slot, v, key(b, 'lean'), eaveY); break;
      default: break;
    }
  }
}

/** A lean-to shed against a wall: two posts, a low plank front, a sloped plank roof meeting the wall, and goods inside. */
function leanTo(b: Building, o: BuildOut, slot: Slot, v: BuildingVariant, seed: string, eaveY: number): void {
  const m = o.solid, w = b.w, dp = b.d;
  const f = slot === 'sideL' ? frameLeft(w, dp) : slot === 'sideR' ? frameRight(w, dp) : frameBack(w, dp);
  const W = slot === 'back' ? w : dp, half = Math.min(W * 0.32, 2.4), reach = 1.7, hi = Math.min(eaveY - 0.15, 2.4), lo = 1.75, wood = '#6a4a30';
  const ua = -half, ub = half;
  for (const u of [ua, ub]) beam(m, fp(f, u, 0, reach - 0.1), fp(f, u, lo + 0.05, reach - 0.1), 0.13, 0.13, wood);
  beam(m, fp(f, ua - 0.1, lo, reach - 0.1), fp(f, ub + 0.1, lo, reach - 0.1), 0.1, 0.12, shade(wood, 0.9));
  slopeRows(m, f, ua - 0.2, ub + 0.2, lo - 0.05, reach + 0.1, hi, 0.05, { style: 'plank', colors: [shade('#7a5c3e', 0.9), '#6e5236', '#82684a'], seed, dark: shade(wood, 0.5), lod: 2 });
  // Side cheeks and a half-height plank front.
  for (const u of [ua, ub]) tn(m, fp(f, u, lo - 0.05, reach), fp(f, u, hi, 0.0), fp(f, u, lo - 0.05, 0.0), shade(wood, 0.7), [Math.sign(u) * -f.uz, 0, Math.sign(u) * f.ux]);
  for (let u = ua + 0.1; u < ub - 0.1; u += 0.22) fq(m, f, u, 0.05, u + 0.2, 0.7 + rnd(seed, Math.round(u * 9)) * 0.1, reach - 0.1, jit('#7a5a3c', seed, Math.round(u * 9), 0.15));
  // Goods under the roof.
  const [gx, gz] = slot === 'back' ? [fp(f, 0, 0, 0.9)[0], fp(f, 0, 0, 0.9)[2]] : [fp(f, 0, 0, 0.9)[0], fp(f, 0, 0, 0.9)[2]];
  if (rnd(seed, 1) < 0.5) { barrel(m, gx, 0, gz, seed, 2); sack(m, gx + (slot === 'back' ? 0.7 : 0), 0, gz + (slot === 'back' ? 0 : 0.7), seed); } else { crate(m, gx, 0, gz, 0.8, seed, 2); hayBale(m, gx + 0.2, 0.8, gz, seed); }
  void v;
}

// ───────── Smaller kinds ─────────

/** A round wattle-and-daub hut: stone ring, upright stave walls with daub patches, shuttered window, framed door, layered thatch cone. */
export function detailedHut(b: Building, o: BuildOut, d: Detail): void {
  const m = o.solid, id = b.id, r = b.w / 2, lod = d as Lod, seg = d > 0 ? 12 : 6, h = b.h * 0.72;
  const wall = jit(pickOf(['#d9c8a4', '#cdb48a', '#b9a07a', '#c9b08d'], rnd(id, 1)), id, 2, 0.05), thatch = pickOf(THATCH_COLS, rnd(id, 2));
  if (d === 0) { m.cyl(0, 0, 0, r, r, h, seg, wall); m.cone(0, h, 0, r + 0.5, 1.5, seg, thatch); m.box(0, 0, r - 0.02, 0.8, 1.6, 0.08, 0x4a3220); return; }
  m.setMat(MAT.plaster);
  m.cyl(0, 0, 0, r + 0.12, r + 0.08, 0.3, seg, STONE_DARK);
  for (let i = 0; i < seg; i++) {
    const a = ((i + 0.5) / seg) * Math.PI * 2;
    m.box(Math.cos(a) * (r + 0.07), 0, Math.sin(a) * (r + 0.07), 0.46, 0.28, 0.3, jit('#8d887e', id, i, 0.12));
  }
  // Walls: tapered stave segments, alternate segments plastered, with a ring of woven withy bands.
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2, daub = i % 3 !== 1;
    m.setMat(daub ? MAT.plaster : MAT.timber);
    const col = daub ? jit(wall, id + 'w', i, 0.08) : jit('#7a5c3c', id + 'w', i, 0.12);
    const p = (a: number, y: number): P3 => [Math.cos(a) * r, y, Math.sin(a) * r];
    m.quad(p(a1, 0.3), p(a0, 0.3), p(a0, h), p(a1, h), col);
    if (lod > 1 && !daub) for (const yy of [0.7, 1.15, 1.6]) if (yy < h - 0.1) { const q = (a: number): P3 => [Math.cos(a) * (r + 0.02), yy, Math.sin(a) * (r + 0.02)]; m.quad(q(a1), q(a0), [q(a0)[0], yy + 0.06, q(a0)[2]], [q(a1)[0], yy + 0.06, q(a1)[2]], shade(col, 0.6)); }
  }
  m.setMat(MAT.timber);
  const dc = 0x4a3220;
  // Door in a plank frame.
  m.box(0, 0.3, r + 0.04, 0.98, 1.65, 0.1, shade(dc, 1.1)); m.box(0, 0.3, r + 0.05, 0.8, 1.6, 0.1, jit('#5a3d28', id, 4, 0.1));
  m.box(0, 1.92, r + 0.04, 1.2, 0.1, 0.16, dc);
  if (lod > 1) { m.box(0.28, 1.0, r + 0.12, 0.05, 0.05, 0.05, 0x1c1c1e); for (const yy of [0.55, 1.5]) m.box(-0.1, yy, r + 0.12, 0.6, 0.06, 0.03, 0x2e2e30); }
  // A small shuttered window beside the door.
  const wa = Math.PI / 2 + 0.95, wx = Math.cos(wa) * (r + 0.02), wz = Math.sin(wa) * (r + 0.02);
  o.windows.box(wx, 1.15, wz, 0.34, 0.34, 0.06, 0xffffff);
  m.box(wx, 1.0, wz, 0.5, 0.05, 0.1, dc); m.box(wx, 1.5, wz, 0.5, 0.05, 0.1, dc);
  // Thatch: stacked rings of bundles, ragged at the lower edge, topped with a bound crown.
  const tiers = lod > 1 ? 5 : 3, rr0 = r + 0.55, roofH = 1.55 + (r > 1.7 ? 0.2 : 0);
  m.setMat(MAT.thatch);
  for (let t = 0; t < tiers; t++) {
    const k0 = t / tiers, k1 = (t + 1) / tiers, ra = rr0 * (1 - k0 * 0.93), rb = rr0 * (1 - k1 * 0.93) + 0.05, ya = h + roofH * k0 - 0.05, yb = h + roofH * k1;
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2, kk = `${id}.t${t}.${i}`;
      const drop = 0.05 + rnd(kk, 1) * 0.12, col = jit(thatch, kk, 2, 0.14);
      const A = (a: number, rad: number, y: number): P3 => [Math.cos(a) * rad, y, Math.sin(a) * rad];
      m.quad(A(a1, ra + 0.06, ya - drop), A(a0, ra + 0.06, ya - drop), A(a0, rb, yb), A(a1, rb, yb), col);
      if (lod > 1) m.quad(A(a1, ra + 0.06, ya - drop), A(a0, ra + 0.06, ya - drop), A(a0, ra - 0.04, ya - drop - 0.07), A(a1, ra - 0.04, ya - drop - 0.07), shade(col, 0.55));
    }
  }
  m.cone(0, h + roofH - 0.05, 0, 0.32, 0.45, 6, shade(thatch, 0.9));
  m.setMat(MAT.timber);
  if (lod > 1) { beam(m, [0, h + roofH + 0.3, 0], [0.0, h + roofH + 0.85, 0], 0.07, 0.07, 0x4a3220); beam(m, [-0.3, h + roofH + 0.6, 0], [0.3, h + roofH + 0.7, 0], 0.05, 0.05, 0x4a3220); }
}

/** Boat shed: plank-and-batten walls, a big double door with iron straps, a mono-pitch shingle roof, a skiff drawn up beside it. */
export function detailedBoatShed(b: Building, o: BuildOut, d: Detail): void {
  const m = o.solid, id = b.id, w = b.w, dp = b.d, h = b.h, lod = d as Lod;
  const col = '#8a6a46', rise = 1.0, ov = 0.35;
  if (d === 0) { m.box(0, 0, 0, w, h, dp, col); m.lean(0, h, 0, w, dp, rise, ov, 0x6a4a30); m.box(0, 0, dp / 2 + 0.03, w * 0.55, h - 0.35, 0.08, 0x4a3220); return; }
  m.setMat(MAT.timber);
  m.box(0, 0.2, 0, w, h - 0.2, dp, shade(col, 0.42));
  m.setMat(MAT.plaster); m.box(0, 0, 0, w + 0.12, 0.3, dp + 0.12, STONE_DARK); m.setMat(MAT.timber);
  const y0 = 0.3, dw = w * 0.55, dh = Math.min(h - 0.45, 2.6);
  const spec = (k: string, open: Opening[]): WallSpec => ({ style: 'batten', color: col, trim: '#46382c', seed: key(b, k), y0, y1: h, lod, open, timbered: false, wear: rnd(id, 13) });
  wallFace(m, frameFront(w, dp), w, spec('f', [{ u0: -dw / 2 - 0.1, u1: dw / 2 + 0.1, y0, y1: y0 + dh + 0.1 }]));
  wallFace(m, frameBack(w, dp), w, spec('b', []));
  wallFace(m, frameRight(w, dp), dp, spec('r', []));
  wallFace(m, frameLeft(w, dp), dp, spec('l', []));
  doorAt(m, frameFront(w, dp), { u: 0, width: dw, height: dh, double: true, barred: true, hood: false, key: key(b, 'door') }, '#46382c', '#5a3d28', lod, 0.0, 'plank');
  // Mono-pitch roof rising toward the back, with side infill.
  const fr: Frame = { ox: 0, oz: 0, ux: 1, uz: 0, nx: 0, nz: 1 };
  slopeRows(m, fr, -w / 2 - ov, w / 2 + ov, h - 0.1, dp / 2 + ov, h + rise, -dp / 2 - ov * 0.5, { style: 'plank', colors: ['#6e5236', '#5e4630', '#7a5c3e'], seed: key(b, 'roof'), dark: 0x2e2218, lod });
  for (const sx of [-1, 1]) tn(m, [sx * w / 2, h, dp / 2], [sx * w / 2, h, -dp / 2], [sx * w / 2, h + rise * 0.86, -dp / 2], shade(col, 0.7), [sx, 0, 0]);
  if (lod > 1) {
    beam(m, [-w / 2 - ov, h + rise + 0.0, -dp / 2 - ov * 0.5], [w / 2 + ov, h + rise + 0.0, -dp / 2 - ov * 0.5], 0.05, 0.2, '#4a3220');
    // The skiff drawn up beside it: planked hull on chocks with an oar.
    m.box(w / 2 + 1.0, 0.0, 0.4, 1.3, 0.16, 3.4, '#4a3a2c');
    m.box(w / 2 + 1.0, 0.16, 0.4, 1.2, 0.36, 3.3, '#7a4a2a', '#2a1c12');
    for (const sg of [-1, 1]) beam(m, [w / 2 + 1.0 + sg * 0.62, 0.52, -1.1], [w / 2 + 1.0 + sg * 0.62, 0.52, 1.9], 0.05, 0.05, '#d8c7a0');
    m.box(w / 2 + 1.0, 0.45, 0.2, 1.0, 0.05, 0.4, '#8a6a46');
    beam(m, [w / 2 + 0.6, 0.0, 2.1], [w / 2 + 0.2, 1.7, dp / 2 - 0.1], 0.05, 0.05, '#8a6a46');
    lanternAt(o, frameFront(w, dp), dw / 2 + 0.55, 2.0, 0.4, lod);
    barrel(m, -w / 2 + 0.55, 0, dp / 2 + 0.6, key(b, 'bb'), lod);
    netRack(m, -w / 2 - 0.55, 0, 1.2, -1, key(b, 'bn'), lod);
  }
}

/** Village well: stone ring with courses, a plank roof on two posts, crank, rope and bucket. */
export function detailedWell(b: Building, o: BuildOut, d: Detail): void {
  const m = o.solid, id = b.id, lod = d as Lod, seg = d > 0 ? 12 : 6;
  m.setMat(MAT.plaster);
  m.cyl(0, 0, 0, 1.15, 1.05, 1.0, seg, STONE_DARK, true);
  if (d > 0) {
    for (let row = 0; row < 4; row++) for (let i = 0; i < 10; i++) {
      const a = ((i + (row % 2) * 0.5) / 10) * Math.PI * 2, rr = 1.1 - row * 0.02;
      m.box(Math.cos(a) * rr, row * 0.25, Math.sin(a) * rr, 0.5, 0.23, 0.3, jit(pickOf(['#8d887e', '#7c776d', '#9a9486'], rnd(id, row * 10 + i)), id, row * 10 + i, 0.1));
    }
    m.cyl(0, 0.97, 0, 1.2, 1.2, 0.07, seg, '#a39c8c', true);
  }
  m.cyl(0, 0.9, 0, 0.8, 0.8, 0.02, seg, '#2f5f7a', true);
  m.setMat(MAT.timber);
  const wood = '#6a4a30';
  for (const sx of [-1, 1]) m.box(sx * 0.95, 0.97, 0, 0.14, 1.4, 0.14, wood);
  const rise = 0.7;
  m.gable(0, 2.3, 0, 2.2, 1.5, rise, 0.15, pickOf(TILE_COLS, rnd(id, 1)), wood);
  if (d > 0) {
    beam(m, [-0.95, 1.7, 0], [0.95, 1.7, 0], 0.09, 0.09, shade(wood, 1.1));
    beam(m, [0.95, 1.7, 0], [1.25, 1.7, 0.0], 0.05, 0.05, 0x2e2e30);
    beam(m, [1.25, 1.7, 0.0], [1.25, 1.45, 0.18], 0.04, 0.04, 0x2e2e30, false);
    beam(m, [0, 1.7, 0], [0, 1.0, 0], 0.03, 0.03, 0x8a7a55, false);
    m.cyl(0, 0.86, 0, 0.15, 0.12, 0.2, 6, '#7a5230', true);
    if (lod > 1) { m.cyl(0, 0.9, 0, 0.14, 0.14, 0.03, 6, 0x2e2e30); for (const sx of [-1, 1]) beam(m, [sx * 0.95, 1.55, 0.0], [sx * 0.5, 2.28, 0.0], 0.06, 0.06, wood); }
  }
}

/** Market stall: awning stripes on a plank frame with a hanging lamp, crates and baskets of wares. */
export function stallExtras(b: Building, o: BuildOut, d: Detail): void {
  if (d < 1) return;
  const m = o.solid, id = b.id, lod = d as Lod;
  const f = frameFront(b.w, b.d);
  const [c1, c2] = [['#c0392b', '#f0e6d2'], ['#2e6da4', '#f0e6d2'], ['#d4a72c', '#f0e6d2'], ['#3f8a4c', '#f0e6d2']][Math.min(3, Math.floor(rnd(id, 0) * 4))];
  const stripes = 6, zf = b.d / 2 + 0.35;
  for (let i = 0; i < stripes; i++) {
    const xa = -b.w / 2 - 0.15 + (i / stripes) * (b.w + 0.3), xb = -b.w / 2 - 0.15 + ((i + 1) / stripes) * (b.w + 0.3);
    // Scalloped valance hanging from the awning edge.
    m.quad([xa, b.h - 0.45, zf + 0.01], [xb, b.h - 0.45, zf + 0.01], [(xa + xb) / 2 + 0.0, b.h - 0.72, zf + 0.03], [(xa + xb) / 2 - 0.0, b.h - 0.72, zf + 0.03], i % 2 ? c2 : c1);
  }
  if (lod > 1) {
    barrel(m, b.w / 2 + 0.55, 0, b.d / 2 - 0.2, key(b, 'sb'), lod, 0.3, 0.7);
    crate(m, -b.w / 2 - 0.5, 0, b.d / 2 - 0.1, 0.7, key(b, 'sc'), lod);
    sack(m, -b.w / 2 - 0.5, 0.7, b.d / 2 - 0.1, key(b, 'ss'));
    lanternAt(o, f, 0, b.h - 0.55, 0.0, lod);
    for (let i = 0; i < 4; i++) { const px = -b.w / 2 + 0.7 + i * ((b.w - 1.4) / 3); m.cyl(px, 0.9, b.d / 2 - 0.45, 0.17, 0.14, 0.08, 6, jit('#8a6a46', id, i, 0.1)); }
  }
}

/** Pier: individual deck planks with staggered joints, cross beams, mooring bollards with rope, a lamp post, stacked cargo and a ladder. */
export function dockExtras(b: Building, o: BuildOut, d: Detail): void {
  if (d < 1) return;
  const m = o.solid, id = b.id, y = b.y, lod = d as Lod, wood = '#8a6a46';
  m.setMat(MAT.timber);
  // Deck boards laid along the pier in two staggered lengths.
  const bw = 0.28, n = Math.floor(b.w / bw);
  for (let i = 0; i < n; i++) {
    const x = -b.w / 2 + (i + 0.5) * bw;
    const joint = -b.d / 2 + b.d * (0.3 + 0.4 * rnd(id, i));
    for (const [za, zb] of [[-b.d / 2, joint], [joint, b.d / 2]] as const) {
      qn(m, [x - bw / 2 + 0.01, y + 0.012, za + 0.01], [x + bw / 2 - 0.01, y + 0.012, za + 0.01], [x + bw / 2 - 0.01, y + 0.012, zb - 0.01], [x - bw / 2 + 0.01, y + 0.012, zb - 0.01], jit(wood, id, i * 3 + (za < joint ? 0 : 1), 0.16), [0, 1, 0]);
    }
  }
  // Heavy cross beams under the deck, ends showing.
  for (let z = -b.d / 2 + 0.8; z < b.d / 2; z += 2.4) beam(m, [-b.w / 2 - 0.12, y - 0.34, z], [b.w / 2 + 0.12, y - 0.34, z], 0.2, 0.2, shade(wood, 0.6));
  if (lod > 1) {
    // Bollards with a coil of rope, and a lamp post at the sea end.
    for (const sx of [-1, 1]) {
      const bz = b.d / 2 - 0.5 - (sx > 0 ? 0 : 2.4), bx = sx * (b.w / 2 - 0.3);
      m.cyl(bx, y, bz, 0.13, 0.11, 0.38, 6, 0x4a3a2c, true); m.cyl(bx, y + 0.3, bz, 0.17, 0.17, 0.07, 6, 0x5a4a3a, true);
      m.cyl(bx, y + 0.02, bz, 0.2, 0.2, 0.06, 7, '#b8a27a');
    }
    const lx = b.w / 2 - 0.25, lz = b.d / 2 - 0.3;
    beam(m, [lx, y, lz], [lx, y + 2.3, lz], 0.1, 0.1, '#4a3220');
    beam(m, [lx, y + 2.25, lz], [lx - 0.45, y + 2.25, lz], 0.06, 0.06, '#4a3220');
    o.windows.box(lx - 0.45, y + 2.0, lz, 0.16, 0.24, 0.16, 0xffffff);
    m.cone(lx - 0.45, y + 2.24, lz, 0.14, 0.1, 4, 0x2a2a2c);
    // Cargo at the land end.
    crate(m, -b.w / 2 + 0.6, y, -b.d / 2 + 1.2, 0.8, key(b, 'c1'), lod); crate(m, -b.w / 2 + 0.6, y + 0.8, -b.d / 2 + 1.2, 0.6, key(b, 'c2'), lod);
    barrel(m, b.w / 2 - 0.6, y, -b.d / 2 + 1.3, key(b, 'b1'), lod); sack(m, b.w / 2 - 0.5, y, -b.d / 2 + 2.1, key(b, 's1'));
    // A ladder down the side to the boats.
    for (const dx of [-0.2, 0.2]) beam(m, [-b.w / 2 + dx - 0.15, y, b.d * 0.1], [-b.w / 2 + dx - 0.15, y - 1.4, b.d * 0.1], 0.06, 0.06, '#6a4a30', false);
    for (let k = 0; k < 4; k++) beam(m, [-b.w / 2 - 0.35, y - 0.25 - k * 0.3, b.d * 0.1], [-b.w / 2 + 0.05, y - 0.25 - k * 0.3, b.d * 0.1], 0.05, 0.05, '#8a6a46', false);
  }
}

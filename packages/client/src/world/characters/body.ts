// Procedural pirate bodies: Appearance (skin, hair, hat, beard, coat, accent, eyepatch, build) × role × allegiance ×
// quality → one rigid-skinned, vertex-colored geometry. Geometries are cached by that key and reference-counted, so a
// crew of identical NPC looks shares one buffer and nothing is rebuilt while a figure fades out and back in.
import * as THREE from 'three';
import {
  ACCENT_COLORS, BEARD_STYLES, COAT_STYLES, HAIR_COLORS, HAT_STYLES, SKIN_TONES,
  decodeAppearance, hashSeed, outfitPalette,
  type Appearance, type CharacterRole, type FactionId,
} from '@ahoy/shared';
import type { Quality } from '../../state/store';
import { PALETTE } from '../palette';
import { B, BUILD_DIMS, LEN, Y, type BuildDims } from './rig';
import { MeshBuilder, col, mix, shade } from './builder';
import { buildReferenceBody } from './reference-body';
import { REFERENCE_IDS, type ReferenceId } from './reference-cast';
import { surfaceColor } from './materials';

export type Owner = FactionId | 'npc' | 'merchant';

/** Resolved style of one figure (shared by the body builder and the animator). */
export interface FigureStyle {
  a: Appearance;
  role: CharacterRole;
  dims: BuildDims;
  pegLeg: boolean;
  /** Stable per-look variety bits. */
  variant: number;
}

export function resolveStyle(look: number, role: CharacterRole): FigureStyle {
  const a = decodeAppearance(look);
  const variant = hashSeed(`look:${look}:${role}`);
  return {
    a, role,
    dims: BUILD_DIMS[a.build] ?? BUILD_DIMS[1],
    // Old salts only: NPC sailors and smugglers occasionally stump about on a peg (never a player's own choice).
    pegLeg: (role === 'npc_sailor' || role === 'smuggler') && variant % 11 === 0,
    variant,
  };
}

// ───────── Colors ─────────

const LINEN = '#e6dcc8';
const WHITE_LINEN = '#fbf7ee';
const LEATHER = '#3a2618';
const BOOT = '#2a1e16';
const BOOT_CUFF = '#4d3627';
const FELT = '#2b221c';
const EYE = '#1a1210';
const METAL = '#5d6066';
const DARK = '#222127';

interface Paints {
  skin: THREE.Color; skinShade: THREE.Color; hair: THREE.Color; brow: THREE.Color; accent: THREE.Color;
  primary: THREE.Color; secondary: THREE.Color; trim: THREE.Color; shirt: THREE.Color; pants: THREE.Color;
  boot: THREE.Color; bootCuff: THREE.Color; leather: THREE.Color; gold: THREE.Color; eye: THREE.Color; felt: THREE.Color;
}

function paints(s: FigureStyle, owner: Owner): Paints {
  const role = s.role;
  const pal = outfitPalette(role === 'merchant' ? 'merchant' : owner);
  let primary = col(pal.primary), secondary = col(pal.secondary), trim = col(pal.trim);
  if (role === 'smuggler') {
    primary = mix(primary, '#24232b', 0.72);
    secondary = col('#1b1a1f');
    trim = mix(trim, '#6a6a70', 0.55);
  }
  if (role === 'npc_sailor' && s.a.coat === 1) primary = mix(primary, '#b9a98a', 0.3); // sun-faded tunic
  const skin = col(SKIN_TONES[s.a.skin] ?? SKIN_TONES[1]);
  const hair = col(HAIR_COLORS[s.a.hair] ?? HAIR_COLORS[1]);
  const coat = COAT_STYLES[s.a.coat] ?? 'shirt';
  const shirt = coat === 'shirt' ? (role === 'merchant' ? col(WHITE_LINEN) : primary.clone()) : col(role === 'merchant' ? WHITE_LINEN : LINEN);
  return {
    skin: surfaceColor(skin, 'skin'), skinShade: surfaceColor(shade(skin, 0.86), 'skin'), hair: surfaceColor(hair, 'hair'), brow: surfaceColor(shade(hair, 0.8), 'hair'), accent: col(ACCENT_COLORS[s.a.accent] ?? ACCENT_COLORS[0]),
    primary, secondary, trim, shirt, pants: secondary,
    boot: surfaceColor(col(BOOT), 'leather'), bootCuff: surfaceColor(col(BOOT_CUFF), 'leather'), leather: surfaceColor(col(LEATHER), 'leather'), gold: surfaceColor(col(PALETTE.gold), 'metal'), eye: col(EYE),
    felt: role === 'smuggler' ? col('#1c1b20') : col(FELT),
  };
}

// ───────── Body ─────────

interface Detail { hi: boolean; med: boolean; seg: number }

function buildBody(look: number, role: CharacterRole, owner: Owner, quality: Quality): THREE.BufferGeometry {
  const s = resolveStyle(look, role);
  const d = s.dims;
  const P = paints(s, owner);
  const q: Detail = { hi: quality === 'high', med: quality !== 'low', seg: quality === 'low' ? 6 : 8 };
  const m = new MeshBuilder();
  const coat = COAT_STYLES[s.a.coat] ?? 'shirt';
  const hat = HAT_STYLES[s.a.hat] ?? 'none';
  const beard = BEARD_STYLES[s.a.beard] ?? 'none';

  // Garment colours per region.
  const isCoat = coat === 'longcoat';
  const torsoCol = coat === 'shirt' ? P.shirt : P.primary;
  const sleeveCol = isCoat ? P.primary : P.shirt;
  const rolled = role === 'npc_sailor' || (role === 'crew' && coat === 'shirt' && (s.variant & 4) !== 0);
  const tunic = role === 'npc_sailor' && coat === 'vest';
  const striped = role === 'npc_sailor' && coat === 'shirt';

  // ── Legs ──
  for (const side of [1, -1] as const) {
    const x = side * d.hw;
    const th = side > 0 ? B.thL : B.thR, sh = side > 0 ? B.shL : B.shR, ft = side > 0 ? B.ftL : B.ftR;
    m.paint(P.pants, th).taper(Y.knee - 0.02, Y.hipJoint + 0.06, d.leg * 1.9, d.leg * 1.95, d.leg * 2.15, d.leg * 2.2, x, 0);
    const peg = s.pegLeg && side < 0;
    if (peg) {
      m.paint(col(PALETTE.woodLight), sh).cyl(0.05, 0.03, Y.knee - 0.03, 6, x, (Y.knee + 0.03) / 2, 0);
      m.paint(col(PALETTE.woodDark), sh).cyl(0.075, 0.07, 0.07, 6, x, Y.knee - 0.02, 0);
      continue;
    }
    if (role === 'npc_sailor') {
      // Loose trousers to mid-shin, simple shoes.
      m.paint(P.pants, sh).taper(Y.ankle + 0.08, Y.knee + 0.02, d.leg * 2.0, d.leg * 2.0, d.leg * 1.95, d.leg * 1.95, x, 0);
      m.paint(P.skinShade, sh).taper(Y.ankle, Y.ankle + 0.09, d.leg * 1.3, d.leg * 1.3, d.leg * 1.4, d.leg * 1.4, x, 0);
    } else {
      m.paint(P.boot, sh).taper(Y.ankle, Y.knee + 0.01, d.leg * 1.75, d.leg * 1.8, d.leg * 1.95, d.leg * 2.0, x, 0);
      if (q.med) m.paint(P.bootCuff, sh).taper(Y.knee - 0.07, Y.knee + 0.03, d.leg * 2.15, d.leg * 2.2, d.leg * 2.25, d.leg * 2.3, x, 0);
    }
    const footCol = role === 'npc_sailor' ? P.leather : P.boot;
    m.paint(footCol, ft).box(d.leg * 1.85, Y.ankle + 0.02, 0.3, x, (Y.ankle + 0.02) / 2, 0.055);
    if (q.hi) m.paint(shade(footCol, 0.6), ft).box(d.leg * 1.95, 0.025, 0.31, x, 0.0125, 0.055);
  }

  // ── Coat skirts (follow the thighs) ──
  if (isCoat) {
    for (const side of [1, -1] as const) {
      const th = side > 0 ? B.skL : B.skR;
      const xTop = side * (d.ww + 0.035) / 2, xBot = side * (d.ww + 0.09) / 2 + side * 0.02;
      m.paint(P.primary, th).taper(Y.knee - 0.06, Y.hips + 0.06, d.ww + 0.1, d.wd * 2 + 0.14, d.ww + 0.03, d.wd * 2 + 0.05, xBot, -0.01, xTop, 0);
      if (q.med) m.paint(P.trim, th).taper(Y.knee - 0.065, Y.knee - 0.02, d.ww + 0.11, d.wd * 2 + 0.15, d.ww + 0.105, d.wd * 2 + 0.145, xBot, -0.01, xBot, -0.01);
    }
  }

  // ── Pelvis & torso ──
  m.paint(tunic ? P.primary : P.pants, B.hips).taper(Y.hips - 0.12, Y.hips + 0.08, (d.hw + d.leg) * 2 + 0.01, d.leg * 2 + 0.06, d.ww * 2, d.wd * 2);
  if (tunic) m.paint(P.primary, B.hips).taper(Y.hips - 0.2, Y.hips - 0.1, (d.hw + d.leg) * 2 + 0.06, d.leg * 2 + 0.12, (d.hw + d.leg) * 2 + 0.03, d.leg * 2 + 0.08);
  const yb0 = Y.hips + 0.03, yb1 = Y.hips + 0.17, yb2 = Y.chest - 0.04;
  const torsoBands = striped ? (q.hi ? 7 : q.med ? 5 : 3) : 1;
  const stripeB = col('#efe8da');
  const chestTop = Y.neck;
  // Torso profile: waist → belly → chest → shoulders (two bones: spine, chest).
  const prof: [number, number, number][] = [
    // [y, halfW, halfD]
    [yb0, d.ww, d.wd],
    [yb1, d.ww + d.belly, d.wd + d.belly * 1.4],
    [yb2 + 0.04, d.tw * 0.93, d.td + d.belly * 0.5],
  ];
  const chestProf: [number, number, number][] = [
    [yb2, d.tw * 0.93, d.td + d.belly * 0.5],
    [Y.shoulder - 0.06, d.tw, d.td],
    [chestTop, d.tw - 0.07, d.td * 0.8],
  ];
  const band = (bone: number, pts: [number, number, number][]) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const [y0, w0, d0] = pts[i], [y1, w1, d1] = pts[i + 1];
      const n = torsoBands;
      for (let k = 0; k < n; k++) {
        const t0 = k / n, t1 = (k + 1) / n;
        const c = striped && k % 2 === 1 ? stripeB : torsoCol;
        m.paint(c, bone).taper(y0 + (y1 - y0) * t0, y0 + (y1 - y0) * t1, 2 * (w0 + (w1 - w0) * t0), 2 * (d0 + (d1 - d0) * t0), 2 * (w0 + (w1 - w0) * t1), 2 * (d0 + (d1 - d0) * t1));
      }
    }
  };
  band(B.spine, prof);
  band(B.chest, chestProf);
  const front = d.td + 0.004;
  // Shoulder caps.
  for (const side of [1, -1] as const) m.paint(sleeveCol, B.chest).box(d.arm * 2 + 0.03, 0.13, d.arm * 2 + 0.03, side * d.sh, Y.shoulder + 0.0, 0);

  if (isCoat) {
    m.paint(P.shirt, B.chest).box(0.1, 0.16, 0.02, 0, Y.neck - 0.09, front - 0.002);
    for (const side of [1, -1] as const) {
      m.paint(P.trim, B.chest).box(0.055, 0.36, 0.02, side * 0.085, Y.chest + 0.11, front + 0.004, 0, 0, side * 0.12);
      if (q.hi) for (let i = 0; i < 3; i++) m.paint(P.gold, B.chest).box(0.03, 0.03, 0.02, side * 0.15, Y.chest - 0.02 + i * 0.09, front + 0.008);
    }
    // Collar at the back of the neck.
    if (q.med) m.paint(P.primary, B.chest).box(d.tw * 1.3, 0.09, 0.07, 0, Y.neck + 0.01, -d.td * 0.65);
  } else if (coat === 'vest' && !tunic) {
    m.paint(P.shirt, B.chest).box(0.11, Y.neck - Y.chest - 0.02, 0.02, 0, (Y.neck + Y.chest) / 2 - 0.02, front);
    m.paint(P.shirt, B.spine).box(0.09, yb2 - yb0, 0.02, 0, (yb2 + yb0) / 2 + 0.01, d.wd + d.belly * 1.4 + 0.004);
    if (q.hi) for (let i = 0; i < 3; i++) m.paint(role === 'merchant' ? P.gold : P.trim, B.spine).box(0.025, 0.025, 0.02, 0.07, yb0 + 0.06 + i * 0.07, d.wd + d.belly * 1.4 + 0.01);
  } else {
    // Open shirt collar.
    m.paint(P.skin, B.chest).box(0.09, 0.1, 0.02, 0, Y.neck - 0.07, front - 0.003, 0, 0, Math.PI / 4);
  }

  // ── Waist: sash / belt / rope ──
  const waistW = (d.ww + d.belly * 0.4) * 2 + 0.025, waistD = (d.wd + d.belly * 0.6) * 2 + 0.025;
  const ropeBelt = role === 'npc_sailor' && (s.variant & 1) === 0;
  if (role === 'captain') {
    m.paint(P.accent, B.spine).taper(yb0 - 0.03, yb0 + 0.06, waistW + 0.01, waistD + 0.01, waistW, waistD);
    m.paint(P.leather, B.hips).taper(Y.hips - 0.035, Y.hips + 0.03, waistW + 0.02, waistD + 0.02, waistW + 0.015, waistD + 0.015);
    m.paint(P.gold, B.hips).box(0.08, 0.07, 0.025, 0, Y.hips, waistD / 2 + 0.01);
  } else if (ropeBelt || tunic) {
    m.paint(col('#b49a6a'), B.hips).taper(Y.hips - 0.03, Y.hips + 0.02, waistW + 0.01, waistD + 0.01, waistW, waistD);
    if (q.med) m.paint(col('#b49a6a'), B.hips).box(0.03, 0.14, 0.03, d.ww * 0.5, Y.hips - 0.09, waistD / 2 + 0.01, 0, 0, 0.2);
  } else {
    m.paint(P.accent, B.hips).taper(Y.hips - 0.03, Y.hips + 0.07, waistW + 0.015, waistD + 0.015, waistW, waistD);
    m.paint(P.accent, B.hips).box(0.08, 0.2, 0.03, d.ww * 0.75, Y.hips - 0.11, d.wd * 0.7, 0, 0.5, 0.18);
  }

  // ── Role extras ──
  if (role === 'captain') {
    // Baldric across the chest, cutlass on the left hip, pistol tucked at the right.
    if (q.med) m.paint(P.leather, B.chest).between(-d.sh + 0.05, Y.shoulder + 0.03, front + 0.012, d.tw * 0.85, Y.chest - 0.05, front + 0.012, 0.06, 0.02);
    const sx = d.ww + 0.045;
    m.paint(col('#241812'), B.hips).between(sx, Y.hips - 0.02, 0.08, sx + 0.03, Y.hips - 0.55, -0.22, 0.05, 0.075);
    m.paint(P.gold, B.hips).between(sx + 0.028, Y.hips - 0.5, -0.19, sx + 0.031, Y.hips - 0.57, -0.235, 0.06, 0.085);
    m.paint(P.gold, B.hips).box(0.035, 0.11, 0.1, sx, Y.hips + 0.005, 0.1, -0.5, 0, 0);
    m.paint(P.leather, B.hips).between(sx, Y.hips + 0.02, 0.12, sx - 0.005, Y.hips + 0.13, 0.21, 0.04, 0.04);
    if (q.hi) m.paint(P.gold, B.hips).ball(0.03, 0, sx - 0.005, Y.hips + 0.14, 0.22);
    const px = -d.ww * 0.55, pz = waistD / 2 + 0.02;
    m.paint(col(METAL), B.hips).box(0.035, 0.17, 0.035, px, Y.hips - 0.04, pz);
    m.paint(col(PALETTE.woodDark), B.hips).box(0.045, 0.11, 0.05, px, Y.hips + 0.07, pz + 0.03, -0.7, 0, 0);
  }
  if (role === 'merchant') {
    // White apron with a gold-trimmed bib.
    m.paint(col(WHITE_LINEN), B.chest).box(d.tw * 1.05, 0.22, 0.02, 0, Y.chest + 0.02, front + 0.006);
    m.paint(col(WHITE_LINEN), B.spine).box(d.ww * 1.7, yb2 - yb0, 0.02, 0, (yb2 + yb0) / 2, d.wd + d.belly * 1.4 + 0.012);
    m.paint(col(WHITE_LINEN), B.hips).taper(Y.knee + 0.04, Y.hips + 0.02, d.ww * 2.1, 0.02, d.ww * 1.8, 0.02, 0, waistD / 2 + 0.03, 0, waistD / 2 + 0.01);
    m.paint(P.gold, B.hips).box(d.ww * 1.85, 0.035, 0.025, 0, Y.hips + 0.02, waistD / 2 + 0.03);
    if (q.med) m.paint(P.gold, B.chest).box(d.tw * 1.07, 0.03, 0.025, 0, Y.chest + 0.13, front + 0.01);
  }
  if (role === 'smuggler' && !(hat === 'none')) {
    // Dark cowl about the neck.
    m.paint(shade(P.primary, 0.9), B.chest).cyl(d.tw * 0.62, d.tw * 0.95, 0.13, q.seg, 0, Y.neck - 0.01, -0.01);
  }

  // ── Arms ──
  const handW = 0.115 + (d.arm - 0.078) * 0.8;
  for (const side of [1, -1] as const) {
    const x = side * d.sh;
    const ua = side > 0 ? B.uaL : B.uaR, fa = side > 0 ? B.faL : B.faR, hd = side > 0 ? B.hdL : B.hdR;
    const elbow = Y.shoulder - LEN.upperArm, wrist = elbow - LEN.foreArm;
    m.paint(sleeveCol, ua).taper(elbow - 0.02, Y.shoulder + 0.02, d.arm * 1.9, d.arm * 1.9, d.arm * 2.05, d.arm * 2.05, x, 0);
    if (rolled) {
      m.paint(P.skin, fa).taper(wrist, elbow, d.arm * 1.5, d.arm * 1.5, d.arm * 1.75, d.arm * 1.75, x, 0);
      m.paint(sleeveCol, fa).taper(elbow - 0.075, elbow + 0.01, d.arm * 2.15, d.arm * 2.15, d.arm * 2.05, d.arm * 2.05, x, 0);
    } else {
      m.paint(sleeveCol, fa).taper(wrist + 0.01, elbow + 0.01, d.arm * 1.65, d.arm * 1.65, d.arm * 1.85, d.arm * 1.85, x, 0);
      if (isCoat && q.med) m.paint(P.trim, fa).taper(wrist + 0.01, wrist + 0.09, d.arm * 2.1, d.arm * 2.1, d.arm * 2.0, d.arm * 2.0, x, 0);
      else if (q.med) m.paint(P.shirt, fa).taper(wrist - 0.005, wrist + 0.04, d.arm * 1.85, d.arm * 1.85, d.arm * 1.75, d.arm * 1.75, x, 0);
    }
    // Chunky hands (slightly oversized for readability).
    m.paint(P.skin, hd).box(handW * 0.85, 0.15, handW, x, wrist - 0.07, 0.005);
    if (q.hi) m.paint(P.skin, hd).box(0.04, 0.075, 0.045, x - side * 0.02, wrist - 0.045, handW / 2 + 0.01, 0.3, 0, 0);
  }

  // ── Neck & head ──
  m.paint(P.skin, B.chest).cyl(0.072, 0.085, 0.13, q.seg, 0, Y.neck + 0.0, 0.0);
  buildHead(m, s, P, q, hat, beard);

  return m.build(true);
}

function buildHead(m: MeshBuilder, s: FigureStyle, P: Paints, q: Detail, hat: string, beard: string): void {
  const H = B.head;
  const y0 = Y.neck + 0.02;          // jaw bottom
  const hH = 0.36;                   // main block height
  const zs = 0.94;                   // head depth scale
  const seg = q.seg;
  const rBot = 0.165, rTop = 0.19;
  const yC = y0 + hH / 2;
  m.paint(P.skin, H).cyl(rTop, rBot, hH, seg, 0, yC, 0, { sz: zs });
  m.paint(P.skin, H).cyl(0.115, rTop, 0.08, seg, 0, y0 + hH + 0.04, 0, { sz: zs });
  const faceZ = (y: number) => (rBot + (rTop - rBot) * ((y - y0) / hH)) * Math.cos(Math.PI / seg) * zs;

  // Face: eyes (small dark shapes), brows, nose, mouth, ears.
  const eyeY = y0 + 0.235;
  const eyeZ = faceZ(eyeY) + 0.004;
  for (const side of [1, -1] as const) {
    const patched = s.a.eyepatch === 1 && side > 0;
    if (!patched) m.paint(P.eye, H).box(0.045, 0.06, 0.03, side * 0.068, eyeY, eyeZ);
    m.paint(P.brow, H).box(0.085, 0.026, 0.035, side * 0.07, eyeY + 0.055, eyeZ + 0.004, 0, 0, side * 0.14);
    if (q.hi) m.paint(P.skinShade, H).box(0.035, 0.085, 0.065, side * (rBot + 0.012), y0 + 0.2, -0.01);
  }
  const noseY = y0 + 0.175;
  m.paint(P.skinShade, H).box(0.06, 0.09, 0.07, 0, noseY, faceZ(noseY) + 0.022, -0.12, 0, 0);
  if (q.med && (beard === 'none' || beard === 'stubble')) m.paint(col('#6a2c24'), H).box(0.085, 0.018, 0.02, 0, y0 + 0.095, faceZ(y0 + 0.095) + 0.012);

  if (s.a.eyepatch === 1) {
    m.paint(col('#121214'), H).box(0.075, 0.072, 0.03, 0.068, eyeY, eyeZ + 0.006);
    if (q.med) m.paint(col('#121214'), H).cyl(rTop + 0.006, rTop + 0.006, 0.022, seg, 0, eyeY + 0.03, 0, { open: true, rz: -0.38, sz: zs });
  }

  // Beard.
  const hairShade = mix(P.skin, P.hair, 0.5);
  if (beard === 'stubble') {
    m.paint(hairShade, H).cyl(rBot + 0.012, rBot + 0.006, 0.12, seg, 0, y0 + 0.055, 0, { open: true, start: -Math.PI * 0.62, len: Math.PI * 1.24, sz: zs });
  } else if (beard === 'full' || beard === 'braided') {
    const full = beard === 'full';
    m.paint(P.hair, H).taper(y0 - (full ? 0.1 : 0.04), y0 + 0.13, full ? 0.2 : 0.15, 0.12, rBot * 2 + 0.03, 0.2, 0, 0.09, 0, 0.06);
    for (const side of [1, -1] as const) {
      m.paint(P.hair, H).box(0.05, 0.13, 0.12, side * (rBot + 0.01), y0 + 0.13, 0.0);
      m.paint(P.hair, H).box(0.09, 0.04, 0.05, side * 0.045, y0 + 0.125, faceZ(y0 + 0.125) + 0.02, 0, 0, side * -0.28);
    }
    if (!full) {
      for (const side of [1, -1] as const) {
        const n = q.med ? 3 : 1;
        for (let i = 0; i < n; i++) m.paint(P.hair, H).box(0.045, 0.06 * (3 / n), 0.045, side * 0.04, y0 - 0.07 - i * 0.06 * (3 / n), 0.14 - i * 0.008);
        m.paint(P.accent, H).box(0.055, 0.025, 0.055, side * 0.04, y0 - 0.06 - n * 0.06 * (3 / n), 0.13);
      }
    }
  }

  // Hair (always some at the back / sides; the full top only when hatless).
  const top = y0 + hH + 0.08;
  m.paint(P.hair, H).box(0.34, hat === 'bandana' ? 0.22 : 0.26, 0.07, 0, y0 + 0.27, -faceZ(y0 + 0.27) - 0.02);
  for (const side of [1, -1] as const) m.paint(P.hair, H).box(0.04, 0.16, 0.17, side * (rTop - 0.005), y0 + 0.28, -0.04);
  if (hat === 'none' && s.role !== 'smuggler') {
    m.paint(P.hair, H).cyl(0.14, rTop + 0.015, 0.1, seg, 0, top - 0.035, 0, { sz: zs + 0.02 });
    if (q.med) m.paint(P.hair, H).box(0.13, 0.05, 0.08, 0.05, top - 0.03, faceZ(top - 0.05) - 0.02, 0.4, 0.2, -0.2);
  }
  if (q.med && (s.variant & 2) && hat !== 'bandana') {
    // Tarred queue (ponytail) with an accent tie.
    m.paint(P.hair, H).box(0.06, 0.2, 0.06, 0, y0 + 0.08, -0.2, 0.25, 0, 0);
    m.paint(P.accent, H).box(0.07, 0.035, 0.07, 0, y0 + 0.17, -0.19, 0.25, 0, 0);
  }

  // Hats.
  const isCaptain = s.role === 'captain';
  switch (hat) {
    case 'tricorn': {
      m.paint(P.felt, H).cyl(0.17, rTop + 0.015, 0.16, seg, 0, top + 0.03, 0, { sz: zs + 0.02 });
      m.paint(P.felt, H).cyl(0.47, 0.34, 0.12, 3, 0, top - 0.04, 0.0, { flatFront: false });
      if (q.med) m.paint(P.trim, H).cyl(0.452, 0.452, 0.03, 3, 0, top - 0.005, 0.0, { flatFront: false });
      if (isCaptain && q.med) {
        // Plume sweeping back from the left side.
        const plume = s.a.accent === 0 ? col('#f4efe2') : P.accent;
        m.paint(plume, H).between(0.12, top + 0.04, 0.05, 0.2, top + 0.18, -0.2, 0.06, 0.03);
        m.paint(plume, H).between(0.2, top + 0.18, -0.2, 0.22, top + 0.1, -0.38, 0.05, 0.025);
      }
      break;
    }
    case 'bicorne': {
      m.paint(P.felt, H).cyl(0.26, 0.26, 0.14, seg + 2, 0, top - 0.06, 0, { rx: -Math.PI / 2, sx: 1.65, start: -Math.PI / 2, len: Math.PI, flatFront: false });
      m.paint(P.trim, H).box(0.86, 0.035, 0.15, 0, top - 0.045, 0);
      m.paint(P.accent, H).cyl(0.055, 0.055, 0.02, 6, 0.17, top + 0.06, 0.075, { rx: Math.PI / 2 });
      if (isCaptain && q.hi) m.paint(P.gold, H).box(0.03, 0.03, 0.03, 0.17, top + 0.06, 0.09);
      break;
    }
    case 'bandana': {
      const c = s.role === 'smuggler' ? shade(P.primary, 0.85) : P.accent;
      m.paint(c, H).cyl(rTop + 0.018, rTop + 0.012, 0.16, seg, 0, top - 0.08, 0, { sz: zs + 0.03 });
      m.paint(c, H).cyl(0.1, rTop + 0.018, 0.07, seg, 0, top + 0.035, 0, { sz: zs + 0.03 });
      m.paint(c, H).box(0.08, 0.07, 0.06, 0, top - 0.09, -0.21);
      if (q.med) for (const side of [1, -1] as const) m.paint(c, H).box(0.055, 0.17, 0.025, side * 0.04, top - 0.2, -0.22, 0.25, 0, side * 0.3);
      break;
    }
    case 'cap': {
      const merchant = s.role === 'merchant';
      const c = merchant ? col('#efe7d6') : col('#2e3443');
      m.paint(c, H).cyl(0.18, rTop + 0.018, 0.13, seg, 0, top - 0.015, 0, { sz: zs + 0.03 });
      m.paint(c, H).cyl(0.12, 0.18, 0.04, seg, 0, top + 0.07, 0, { sz: zs + 0.03 });
      m.paint(shade(c, 0.7), H).box(0.27, 0.025, 0.13, 0, top - 0.06, faceZ(top - 0.06) + 0.06, 0.18, 0, 0);
      if (q.med) m.paint(merchant ? P.gold : shade(c, 0.6), H).cyl(rTop + 0.022, rTop + 0.022, 0.035, seg, 0, top - 0.06, 0, { sz: zs + 0.03 });
      break;
    }
    default: {
      if (s.role === 'smuggler') {
        // Hood instead of a hat.
        const c = shade(P.primary, 0.92);
        m.paint(c, H).cyl(rTop + 0.035, rTop + 0.05, 0.33, seg, 0, y0 + 0.24, -0.01, { open: true, start: Math.PI * 0.32, len: Math.PI * 2 - Math.PI * 0.64, flatFront: false, sz: zs + 0.05 });
        m.paint(c, H).cyl(0.13, rTop + 0.035, 0.1, seg, 0, top + 0.0, -0.01, { sz: zs + 0.05 });
        m.paint(c, B.chest).cyl(s.dims.tw * 0.62, s.dims.tw * 0.98, 0.14, seg, 0, Y.neck - 0.01, -0.01);
      }
    }
  }
}

// ───────── Cache (ref-counted, with a small retain pool for recently released looks) ─────────

interface CacheEntry { geo: THREE.BufferGeometry; refs: number; released: number; pinned?: boolean }
const cache = new Map<string, CacheEntry>();
const RETAIN = 48;
let releaseClock = 0;

export function bodyKey(look: number, role: CharacterRole, owner: Owner, quality: Quality): string {
  return `${look}|${role}|${role === 'merchant' ? 'merchant' : owner}|${quality}`;
}

/** True if acquireBody() with these arguments would reuse a cached geometry (no build this frame). */
export function bodyCached(look: number, role: CharacterRole, owner: Owner, quality: Quality, referenceId?: ReferenceId): boolean {
  return cache.has(referenceId ? `ref:${referenceId}|${quality}` : bodyKey(look, role, owner, quality));
}

export function acquireBody(look: number, role: CharacterRole, owner: Owner, quality: Quality, referenceId?: ReferenceId): { key: string; geo: THREE.BufferGeometry } {
  const key = referenceId ? `ref:${referenceId}|${quality}` : bodyKey(look, role, owner, quality);
  let e = cache.get(key);
  if (!e) { e = { geo: referenceId ? buildReferenceBody(referenceId, quality) : buildBody(look, role, owner, quality), refs: 0, released: 0 }; cache.set(key, e); }
  e.refs++;
  return { key, geo: e.geo };
}

export function releaseBody(key: string): void {
  const e = cache.get(key);
  if (!e) return;
  e.refs = Math.max(0, e.refs - 1);
  if (e.refs > 0) return;
  e.released = ++releaseClock;
  // Evict the oldest unreferenced geometries beyond the retain pool.
  const idle = [...cache.entries()].filter(([, v]) => v.refs === 0 && !v.pinned).sort((a, b) => a[1].released - b[1].released);
  for (let i = 0; i < idle.length - RETAIN; i++) { idle[i][1].geo.dispose(); cache.delete(idle[i][0]); }
}

const warmQueue: { id: ReferenceId; quality: Quality }[] = [];
let warmScheduled = false;

function scheduleIdle(fn: () => void): void {
  const ric = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  if (typeof ric === 'function') ric(fn, { timeout: 1500 });
  else setTimeout(fn, 16);
}

function warmNext(): void {
  warmScheduled = false;
  const job = warmQueue.shift();
  if (!job) return;
  const key = `ref:${job.id}|${job.quality}`;
  let e = cache.get(key);
  if (!e) { e = { geo: buildReferenceBody(job.id, job.quality), refs: 0, released: 0 }; cache.set(key, e); }
  e.pinned = true;
  if (warmQueue.length) { warmScheduled = true; scheduleIdle(warmNext); }
}

/**
 * Pre-build the reference-model geometries for `quality` during idle time (one per idle callback, setTimeout fallback),
 * so the first figure of each model doesn't hitch the frame. Warmed geometries are pinned in the cache (never evicted).
 */
export function warmReferenceBodies(quality: Quality, ids: readonly ReferenceId[] = REFERENCE_IDS): void {
  for (const id of ids) {
    const key = `ref:${id}|${quality}`;
    if (cache.get(key)?.pinned || warmQueue.some((j) => j.id === id && j.quality === quality)) continue;
    warmQueue.push({ id, quality });
  }
  if (warmQueue.length && !warmScheduled) { warmScheduled = true; scheduleIdle(warmNext); }
}

/** Debug/perf: number of cached body geometries. */
export function bodyCacheSize(): number { return cache.size; }

// Procedural poses (K2). Each pose writes a PoseState: hips placement, spine/chest/head angles, and for every limb
// either FK angles or an IK target (wrist / ankle, in character-root space) with a pole hint for the elbow / knee.
// Conventions: root space = feet at y = 0 on deck, facing +Z, character's left = +X.
//   tread / swim — root y = 0 is the water surface (the figure hangs below it).
//   climb        — the figure faces the hull, whose face is ~0.3 m ahead (+Z); feet at y = 0.
// Positive x-rotation of spine/head = lean / look forward-down; negative x-rotation of an upper arm = raise forward.
import * as THREE from 'three';
import type { CharacterRole } from '@ahoy/shared';
import type { Pose } from './index';
import { LEN, Y, type BuildDims } from './rig';
import type { PropId } from './props';

export interface ArmSpec { ik: boolean; target: THREE.Vector3; pole: THREE.Vector3; upper: THREE.Euler; elbow: number; hand: THREE.Euler }
export interface LegSpec { ik: boolean; target: THREE.Vector3; pole: THREE.Vector3; thigh: THREE.Euler; knee: number; /** Foot pitch vs flat (+ = toes down); null = follow shin. */ pitch: number | null }

const arm = (): ArmSpec => ({ ik: false, target: new THREE.Vector3(), pole: new THREE.Vector3(), upper: new THREE.Euler(), elbow: 0, hand: new THREE.Euler() });
const leg = (): LegSpec => ({ ik: true, target: new THREE.Vector3(), pole: new THREE.Vector3(0, 0, 1), thigh: new THREE.Euler(), knee: 0, pitch: 0 });

export class PoseState {
  hipsPos = new THREE.Vector3();
  hips = new THREE.Euler();
  spine = new THREE.Euler();
  chest = new THREE.Euler();
  head = new THREE.Euler();
  armL = arm(); armR = arm();
  legL = leg(); legR = leg();
  /** [limb, side] pairs (side +1 = character's left, +X), preallocated so per-frame loops don't allocate. */
  readonly arms: readonly (readonly [ArmSpec, 1 | -1])[] = [[this.armL, 1], [this.armR, -1]];
  readonly legs: readonly (readonly [LegSpec, 1 | -1])[] = [[this.legL, 1], [this.legR, -1]];
  /** Prop in the right hand (placed at its grip, oriented by propDir/propUp in root space). */
  propR: PropId | null = null;
  propDir = new THREE.Vector3(0, 0, 1);
  propUp = new THREE.Vector3(0, 1, 0);
  /** Prop in the left hand (ledger, off-hand blade). */
  propL: PropId | null = null;
  propLDir = new THREE.Vector3(0, 0, 1);
  propLUp = new THREE.Vector3(0, 1, 0);
  /** Fishing line: 0 = hidden, else its end point in root space. */
  line = 0;
  lineEnd = new THREE.Vector3();
}

export interface PoseCtx {
  d: BuildDims; T: number; variant: number; role: CharacterRole;
  /** Reference-cast character id (docs/character-references), when the figure is one: drives signature stances & gear. */
  ref?: string;
}

// ───────── helpers ─────────
const ss = (x: number) => { const c = Math.max(0, Math.min(1, x)); return c * c * (3 - 2 * c); };
const win = (u: number, a: number, b: number) => ss((u - a) / (b - a));
const frac = (x: number) => x - Math.floor(x);
const TAU = Math.PI * 2;

/** Interpolate keyframes [u, ...values] (u ascending in 0..1, looping) with smoothstep easing. */
function keys(u: number, k: readonly (readonly number[])[], out: number[]): number[] {
  const n = k.length;
  let i = n - 1;
  for (let j = 0; j < n; j++) if (k[j][0] <= u) i = j;
  const a = k[i], b = k[(i + 1) % n];
  const ua = a[0], ub = i + 1 < n ? b[0] : 1 + k[0][0];
  const t = ss((u - ua) / Math.max(1e-4, ub - ua));
  for (let v = 1; v < a.length; v++) out[v - 1] = a[v] + (b[v] - a[v]) * t;
  return out;
}
const KV: number[] = new Array(16).fill(0);

function stand(P: PoseState, d: BuildDims): void {
  P.hipsPos.set(0, Y.hips - 0.01, 0);
  P.hips.set(0, 0, 0); P.spine.set(0, 0, 0); P.chest.set(0, 0, 0); P.head.set(0, 0, 0);
  for (const [a, s] of P.arms) {
    a.ik = false; a.upper.set(0.04, 0, s * 0.1); a.elbow = -0.18; a.hand.set(0, 0, 0);
    a.pole.set(s * 0.6, -0.6, -0.6);
  }
  for (const [l, s] of P.legs) {
    l.ik = true; l.target.set(s * (d.hw + 0.015), Y.ankle, 0); l.pole.set(s * 0.15, 0, 1); l.pitch = 0;
  }
  P.propR = null; P.propL = null; P.line = 0;
}

function handsOnHips(P: PoseState, d: BuildDims): void {
  for (const [a, s] of P.arms) {
    a.ik = true; a.target.set(s * (d.ww + 0.11), Y.hips + 0.1, 0.0); a.pole.set(s, -0.15, -0.45); a.hand.set(0, 0, s * 0.35);
  }
}

/** Point a prop: dir from pitch angle in the sagittal plane (0 = forward +Z, π/2 = up), up perpendicular. */
function pitchDir(P: PoseState, a: number, x = 0): void {
  P.propDir.set(x, Math.sin(a), Math.cos(a)).normalize();
  P.propUp.set(0, Math.cos(a), -Math.sin(a));
}

// ───────── poses ─────────

function idle(P: PoseState, c: PoseCtx): void {
  const { d, T } = c;
  stand(P, d);
  const w = Math.sin(T * 0.45), br = Math.sin(T * 1.7);
  P.hipsPos.x = 0.03 * w;
  P.hipsPos.y = Y.hips - 0.015 - 0.012 * Math.abs(w);
  P.hips.z = -0.035 * w; P.spine.z = 0.05 * w;
  P.chest.x = -0.02 * br;
  P.head.set(0.04 * Math.sin(T * 0.31) - 0.01 * br, 0.45 * Math.sin(T * 0.23) * Math.sin(T * 0.11 + 1), -0.03 * w);
  P.legL.target.set(d.hw + 0.03, Y.ankle, 0.04);
  P.legR.target.set(-d.hw - 0.03, Y.ankle, -0.03);
  if (c.ref && referenceIdle(P, c)) return;
  const v = c.role === 'captain' ? 1 + (c.variant % 2) : c.variant % 3;
  if (v === 1) handsOnHips(P, d);
  else if (v === 2) {
    for (const [a, s] of P.arms) {
      a.ik = true; a.target.set(s * 0.07, Y.hips + 0.12, -(d.wd + 0.11)); a.pole.set(s, -0.4, -0.25);
    }
  } else {
    P.armL.upper.set(0.05 + 0.03 * br, 0, 0.12 + 0.02 * br);
    P.armR.upper.set(0.05 + 0.03 * br, 0, -0.12 - 0.02 * br);
  }
}

/** Hold a blade / weapon low and ready in one hand (side +1 = left). */
function holdLow(P: PoseState, side: 1 | -1, id: PropId, spread: number, T: number): void {
  const a = side > 0 ? P.armL : P.armR;
  a.ik = false; a.upper.set(-0.12 + 0.02 * Math.sin(T * 1.3), 0, side * spread); a.elbow = -0.55; a.hand.set(0, 0, 0);
  if (side > 0) { P.propL = id; P.propLDir.set(0.3, -0.45, 0.84).normalize(); P.propLUp.set(0, 0.88, 0.47); }
  else { P.propR = id; P.propDir.set(-0.3, -0.45, 0.84).normalize(); P.propUp.set(0, 0.88, 0.47); }
}

/**
 * Signature idle stances from the reference sheets (docs/character-references/*.png). Returns false when the reference
 * has no special stance (falls back to the generic idle variants).
 */
function referenceIdle(P: PoseState, c: PoseCtx): boolean {
  const { d, T } = c;
  const br = Math.sin(T * 1.7);
  switch (c.ref) {
    case 'player-captain': // hand on hip, saber held point-down
      P.armL.ik = true; P.armL.target.set(d.ww + 0.11, Y.hips + 0.1, 0); P.armL.pole.set(1, -0.15, -0.45); P.armL.hand.set(0, 0, 0.35);
      P.armR.upper.set(-0.05 + 0.02 * br, 0, -0.16); P.armR.elbow = -0.3;
      P.propR = 'cutlass'; P.propDir.set(-0.05, -0.88, 0.47).normalize(); P.propUp.set(0, 0.47, 0.88);
      return true;
    case 'tide-reaver-boarder': // twin cutlasses, wide stance
      P.legL.target.x += 0.06; P.legR.target.x -= 0.06; P.hipsPos.y -= 0.03;
      holdLow(P, 1, 'cutlass', 0.3, T); holdLow(P, -1, 'cutlass', 0.3, T);
      return true;
    case 'stormcaller-saboteur': // twin daggers, low and coiled
      P.hipsPos.y -= 0.06; P.spine.x = 0.12; P.head.x -= 0.1;
      holdLow(P, 1, 'dagger', 0.22, T); holdLow(P, -1, 'dagger', 0.22, T);
      return true;
    case 'saltborn-marauder': // leaning on the harpoon
      P.armR.ik = true; P.armR.target.set(-d.sh - 0.08, 1.12 + 0.01 * br, 0.14); P.armR.pole.set(-1, -0.7, -0.3);
      P.propR = 'harpoon'; P.propDir.set(-0.02, 1, 0.05).normalize(); P.propUp.set(0, 0, 1);
      P.spine.z = -0.04; P.head.x += 0.06;
      return true;
    case 'shipwright-repair-master': { // arms crossed over the apron
      const z = d.td + 0.13;
      P.armL.ik = true; P.armL.target.set(-0.12, Y.chest - 0.02 + 0.006 * br, z); P.armL.pole.set(1, -0.7, 0.1); P.armL.hand.set(0, 0, -0.9);
      P.armR.ik = true; P.armR.target.set(0.12, Y.chest + 0.03 + 0.006 * br, z + 0.04); P.armR.pole.set(-1, -0.7, 0.1); P.armR.hand.set(0, 0, 0.9);
      return true;
    }
    case 'merchant-captain': { // the friendly open-handed welcome
      const g = Math.sin(T * 0.6);
      P.armL.ik = true; P.armL.target.set(d.ww + 0.11, Y.hips + 0.1, 0.02); P.armL.pole.set(1, -0.15, -0.45); P.armL.hand.set(0, 0, 0.35);
      P.armR.ik = true; P.armR.target.set(-0.48 - 0.04 * g, 1.28 + 0.05 * g, 0.28); P.armR.pole.set(-1, -0.8, -0.3); P.armR.hand.set(-0.5, 0, -0.6);
      P.head.x -= 0.08;
      return true;
    }
    case 'harbor-quartermaster': // checking the manifest on her clipboard
      P.armL.ik = true; P.armL.target.set(0.1, 1.14, 0.3); P.armL.pole.set(1, -0.8, -0.2);
      P.armR.ik = true; P.armR.target.set(-0.04 + 0.04 * Math.sin(T * 2.1), 1.2, 0.33); P.armR.pole.set(-1, -0.8, -0.2);
      P.propL = 'ledger'; P.propLDir.set(0, 0.5, 0.8).normalize(); P.propLUp.set(0, 0.8, -0.5).normalize();
      P.head.x += 0.18;
      return true;
    case 'fisher-deckhand': // hand on the rope coil over her shoulder
      P.armL.ik = true; P.armL.target.set(0.2, 1.5, 0.1); P.armL.pole.set(1, -0.6, 0.2); P.armL.hand.set(-0.4, 0, 0);
      return true;
    case 'tavern-guide': // tankard raised, other hand open
      P.armR.ik = true; P.armR.target.set(-0.16, 1.24 + 0.02 * br, 0.3); P.armR.pole.set(-1, -0.8, -0.2);
      P.propR = 'tankard'; P.propDir.set(0, 0, 1); P.propUp.set(0, 1, 0);
      P.armL.ik = true; P.armL.target.set(0.44, 1.2 + 0.03 * Math.sin(T * 0.7), 0.26); P.armL.pole.set(1, -0.8, -0.3); P.armL.hand.set(-0.5, 0, 0.6);
      return true;
  }
  return false;
}

/** Helm grip: wheel centre & radius in character space (the figure stands behind it, facing +Z). */
export const HELM_WHEEL = { center: new THREE.Vector3(0, 1.25, 0.6), radius: 0.44 };

function helm(P: PoseState, c: PoseCtx): void {
  const { d, T } = c;
  stand(P, d);
  const turn = 0.42 * Math.sin(T * 0.5) + 0.12 * Math.sin(T * 1.37);
  P.legL.target.set(d.hw + 0.1, Y.ankle, 0.08);
  P.legR.target.set(-d.hw - 0.1, Y.ankle, -0.06);
  P.hipsPos.set(-0.03 * turn, Y.hips - 0.03, 0);
  P.spine.set(0.05, 0.14 * turn, 0.03 * turn);
  P.chest.set(0.04, 0.06 * turn, 0);
  P.head.set(-0.06, 0.12 * turn + 0.3 * Math.sin(T * 0.21), 0);
  const C = HELM_WHEEL.center, r = HELM_WHEEL.radius;
  for (const [a, s] of P.arms) {
    const phi = (s > 0 ? 0.62 : Math.PI - 0.62) + turn;
    a.ik = true;
    a.target.set(C.x + Math.cos(phi) * r, C.y + Math.sin(phi) * r, C.z - 0.07);
    a.pole.set(s * 0.9, -1, -0.2);
    a.hand.set(-0.3, 0, 0);
  }
}

function cannons(P: PoseState, c: PoseCtx): void {
  const { d, T } = c;
  stand(P, d);
  const u = frac(T / 6.5);
  // [u, hipsY, hipsZ, spineX, Lx, Ly, Lz, Rx, Ry, Rz, headX, headY]
  const k = keys(u, [
    [0.0, 0.66, 0.0, 0.8, 0.13, 0.62, 0.52, -0.13, 0.62, 0.52, 0.2, 0],
    [0.11, 0.74, 0.0, 0.55, 0.12, 0.78, 0.6, -0.12, 0.78, 0.6, 0.0, 0],
    [0.2, 0.74, 0.04, 0.5, 0.12, 0.76, 0.7, -0.12, 0.76, 0.7, 0.0, 0],
    [0.28, 0.84, 0.0, 0.25, 0.12, 0.98, 0.5, -0.12, 0.92, 0.12, 0.0, 0],
    [0.62, 0.84, 0.0, 0.25, 0.12, 0.98, 0.5, -0.12, 0.92, 0.12, 0.0, 0],
    [0.7, 0.76, 0.02, 0.5, 0.22, 0.74, 0.5, -0.22, 0.74, 0.5, -0.15, 0],
    [0.78, 0.76, 0.02, 0.5, 0.22, 0.74, 0.5, -0.22, 0.74, 0.5, -0.15, 0],
    [0.82, 0.86, -0.1, -0.08, 0.26, 1.2, 0.26, -0.3, 0.95, -0.12, -0.05, 0.55],
    [0.9, 0.86, -0.08, 0.0, 0.2, 1.05, 0.2, -0.25, 0.9, -0.05, 0.0, 0.3],
  ], KV);
  let thrust = 0;
  if (u > 0.3 && u < 0.6) thrust = 0.24 * (0.5 - 0.5 * Math.cos(((u - 0.3) / 0.3) * TAU * 2));
  P.hipsPos.set(0, k[0], k[1] + thrust * 0.25);
  P.hips.x = k[2] * 0.3; P.spine.x = k[2] * 0.7;
  P.head.set(k[9] - k[2] * 0.5, k[10], 0);
  P.armL.ik = P.armR.ik = true;
  P.armL.target.set(k[3], k[4], k[5] + thrust); P.armL.pole.set(0.8, -1, -0.3);
  P.armR.target.set(k[6], k[7], k[8] + thrust); P.armR.pole.set(-0.8, -1, -0.3);
  P.legL.target.set(d.hw + 0.12, Y.ankle, 0.16);
  P.legR.target.set(-d.hw - 0.12, Y.ankle, -0.14);
  P.legL.pole.set(0.35, 0, 1); P.legR.pole.set(-0.35, 0, 1);
  if (u < 0.205) P.propR = 'ball';
  else if (u > 0.27 && u < 0.64) {
    P.propR = 'rammer';
    P.propDir.subVectors(P.armL.target, P.armR.target).normalize();
    P.propUp.set(0, 1, 0);
  }
}

function repair(P: PoseState, c: PoseCtx): void {
  const { d, T } = c;
  stand(P, d);
  P.hipsPos.set(0, 0.57, 0.0);
  P.hips.x = 0.12; P.spine.x = 0.3;
  P.head.set(0.15, 0, 0);
  // Kneel on the right knee: thigh near vertical so the knee rests on the deck (joint ≈ leg thickness above y = 0),
  // shin rising back to a raised ankle, toes tucked under with the toe tips on the deck.
  P.legL.target.set(d.hw + 0.04, Y.ankle, 0.34); P.legL.pole.set(0.2, 0.2, 1);
  P.legR.target.set(-d.hw - 0.02, 0.22, -0.33); P.legR.pole.set(-0.1, -0.6, 1); P.legR.pitch = 0.9;
  const s = frac(T * 1.25);
  const strikeU = 0.62;
  // Raise slowly, strike fast, rebound.
  const up = s < strikeU ? ss(s / 0.45) : 1 - ss((s - strikeU) / 0.08);
  const hamA = 0.85 + up * 1.55;
  P.armR.ik = true;
  P.armR.target.set(-0.13 - up * 0.2, 0.72 + up * 0.55, 0.5 - up * 0.38);
  P.armR.pole.set(-1, -0.6, -0.2);
  P.armL.ik = true;
  P.armL.target.set(0.06, 0.78 + 0.02 * Math.sin(T * 0.7), 0.56);
  P.armL.pole.set(1, -0.8, -0.3);
  P.armL.hand.set(-0.6, 0, 0);
  P.propR = 'hammer';
  pitchDir(P, hamA, 0.1);
}

function bail(P: PoseState, c: PoseCtx): void {
  const { d, T } = c;
  stand(P, d);
  const u = frac(T / 3.3);
  // [u, hipsY, spineX, Rx, Ry, Rz, Lx, Ly, Lz, tilt]
  const k = keys(u, [
    [0.0, 0.7, 0.95, -0.12, 0.56, 0.48, 0.12, 0.4, 0.56, 0.9],
    [0.16, 0.7, 0.95, -0.12, 0.56, 0.48, 0.12, 0.4, 0.56, 0.0],
    [0.4, 0.92, 0.12, -0.14, 1.12, 0.32, 0.12, 0.92, 0.4, 0.0],
    [0.55, 0.95, -0.06, -0.08, 1.55, 0.5, 0.12, 1.32, 0.56, 2.1],
    [0.68, 0.95, -0.06, -0.08, 1.55, 0.5, 0.12, 1.32, 0.56, 2.1],
    [0.86, 0.8, 0.5, -0.12, 0.9, 0.5, 0.18, 0.9, 0.4, 1.2],
  ], KV);
  P.hipsPos.set(0, k[0], -0.04);
  P.hips.x = k[1] * 0.3; P.spine.x = k[1] * 0.7;
  P.head.set(-k[1] * 0.45, 0.12 * Math.sin(T * 0.4), 0);
  P.legL.target.set(d.hw + 0.12, Y.ankle, 0.14); P.legR.target.set(-d.hw - 0.12, Y.ankle, -0.1);
  P.legL.pole.set(0.35, 0, 1); P.legR.pole.set(-0.35, 0, 1);
  P.armR.ik = true; P.armR.target.set(k[2], k[3], k[4]); P.armR.pole.set(-1, -0.7, -0.3);
  P.armL.ik = true; P.armL.target.set(k[5], k[6], k[7]); P.armL.pole.set(1, -0.7, -0.3);
  const tilt = k[8];
  P.propR = 'bucket';
  P.propUp.set(0, Math.cos(tilt), Math.sin(tilt));
  P.propDir.set(0, -Math.sin(tilt), Math.cos(tilt));
}

function fishing(P: PoseState, c: PoseCtx): void {
  const { d, T } = c;
  stand(P, d);
  const u = frac(T / 11);
  P.legL.target.set(d.hw + 0.05, Y.ankle, 0.12); P.legR.target.set(-d.hw - 0.05, Y.ankle, -0.08);
  let pitch: number, ry: number, rz: number, lineLen: number;
  if (u < 0.12) {
    // Cast: swing back over the shoulder, then whip forward.
    const back = win(u, 0.0, 0.06), fwd = win(u, 0.065, 0.11);
    pitch = 0.55 + back * 1.35 - fwd * 1.55;
    ry = 1.05 + back * 0.3 - fwd * 0.2; rz = 0.3 - back * 0.15 + fwd * 0.1;
    lineLen = fwd;
  } else if (u < 0.72) {
    const bite = Math.max(0, Math.sin(T * 0.9) * Math.sin(T * 2.3)) ** 6;
    pitch = 0.38 + 0.02 * Math.sin(T * 1.9) - 0.12 * bite;
    ry = 1.05; rz = 0.32;
    lineLen = 1;
  } else {
    const r = win(u, 0.72, 1.0);
    pitch = 0.38 + r * 0.55;
    ry = 1.05 + 0.05 * r; rz = 0.3;
    lineLen = 1 - r * 0.85;
  }
  P.hipsPos.set(0, Y.hips - 0.02, 0);
  P.spine.set(0.04, 0.12, 0); P.head.set(0.12, 0.05, 0);
  P.armR.ik = true; P.armR.target.set(-0.13, ry, rz); P.armR.pole.set(-1, -0.6, -0.3);
  P.propR = 'rod';
  pitchDir(P, pitch, 0.08);
  // Left hand: forward on the rod while waiting, cranking the reel while reeling.
  P.armL.ik = true; P.armL.pole.set(1, -0.7, -0.3);
  if (u >= 0.72) {
    const a = T * 9;
    P.armL.target.set(-0.06 + Math.cos(a) * 0.05, ry - 0.12 + Math.sin(a) * 0.05, rz + 0.08);
  } else {
    P.armL.target.copy(P.armR.target).addScaledVector(P.propDir, 0.4);
    P.armL.target.x += 0.02;
  }
  if (lineLen > 0.02) {
    P.line = 1;
    const dist = 1.5 + 3.5 * lineLen;
    P.lineEnd.set(0.4 + 0.2 * Math.sin(T * 0.3), -1.6, rz + dist);
  }
}

function trade(P: PoseState, c: PoseCtx): void {
  const { d, T } = c;
  stand(P, d);
  const w = Math.sin(T * 0.5);
  P.hipsPos.x = 0.02 * w; P.hips.z = -0.02 * w; P.spine.z = 0.03 * w;
  P.head.set(0.06 * Math.sin(T * 2.3) * Math.max(0, Math.sin(T * 0.6)), 0.18 * Math.sin(T * 0.7), 0.05 * Math.sin(T * 0.45));
  const g = (ph: number, out: THREE.Vector3, s: number) => {
    const a = T * 1.6 + ph;
    out.set(s * (0.3 + 0.1 * Math.sin(a)), 1.2 + 0.14 * Math.sin(a * 0.5 + 1) ** 2, 0.36 + 0.08 * Math.cos(a));
  };
  P.armR.ik = true; g(0, P.armR.target, -1); P.armR.pole.set(-1, -0.8, -0.4); P.armR.hand.set(-0.4, 0, -0.5);
  if (c.role === 'merchant') {
    P.armL.ik = true; P.armL.target.set(0.12, 1.13, 0.3); P.armL.pole.set(1, -0.8, -0.2);
    P.propL = 'ledger';
    P.propLDir.set(0, 0.5, 0.8).normalize();
    P.propLUp.set(0, 0.8, -0.5).normalize();
  } else {
    P.armL.ik = true; g(2.2, P.armL.target, 1); P.armL.pole.set(1, -0.8, -0.4); P.armL.hand.set(-0.4, 0, 0.5);
  }
}

function wave(P: PoseState, c: PoseCtx): void {
  const { d, T } = c;
  stand(P, d);
  P.legL.target.set(d.hw + 0.04, Y.ankle, 0.03); P.legR.target.set(-d.hw - 0.03, Y.ankle, -0.02);
  P.hipsPos.x = -0.03; P.hips.z = 0.03; P.spine.z = -0.07;
  P.head.set(-0.05, 0.1 * Math.sin(T * 0.8), 0.08);
  const sw = Math.sin(T * 8.5);
  P.armR.ik = true; P.armR.target.set(-0.5 - 0.13 * sw, 1.96, 0.1); P.armR.pole.set(-1, -0.45, 0.1);
  P.armR.hand.set(0, 0, -0.35 * sw);
  P.armL.ik = true; P.armL.target.set(d.ww + 0.11, Y.hips + 0.1, 0); P.armL.pole.set(1, -0.15, -0.45); P.armL.hand.set(0, 0, 0.35);
}

function tread(P: PoseState, c: PoseCtx): void {
  const { d, T } = c;
  stand(P, d);
  P.hipsPos.set(0, -0.44 + 0.05 * Math.sin(T * 2.2), 0);
  P.hips.x = 0.1; P.spine.x = 0.04;
  P.head.set(-0.12, 0.55 * Math.sin(T * 0.4), 0);
  const sc = Math.sin(T * 3.2);
  for (const [a, s] of P.arms) {
    a.ik = true; a.target.set(s * (0.52 + 0.05 * sc), -0.02, 0.16 + s * 0.13 * sc); a.pole.set(s * 0.4, -1, -0.5);
    a.hand.set(0, 0, s * 0.3 * sc);
  }
  for (const [l, s] of P.legs) {
    const ph = s > 0 ? 0 : Math.PI;
    const a = T * 2.6 + ph;
    l.target.set(s * (d.hw + 0.12), -0.44 - 0.62 + 0.07 * Math.sin(a), 0.05 + 0.16 * Math.cos(a));
    l.pole.set(s * 0.5, 0, 1); l.pitch = null;
  }
}

function swim(P: PoseState, c: PoseCtx): void {
  const { d, T } = c;
  stand(P, d);
  const a = T * 4.2;
  P.hipsPos.set(0, -0.12, -0.5);
  P.hips.set(1.36, 0.32 * Math.sin(a), 0);
  P.spine.set(0.06, 0, 0);
  const breathe = Math.max(0, Math.sin(a * 0.5)) ** 4;
  P.head.set(-1.0 + 0.2 * breathe, 0.9 * breathe, 0);
  for (const [am, s] of P.arms) {
    const ph = s > 0 ? 0 : Math.PI;
    am.ik = false;
    const phi = Math.PI + a + ph;
    const m = ((phi % TAU) + TAU) % TAU;
    am.upper.set(phi, 0, s * 0.18);
    am.elbow = m < Math.PI ? -1.1 * Math.sin(m) : -0.15;
  }
  for (const [l, s] of P.legs) {
    const ph = s > 0 ? 0 : Math.PI;
    l.ik = false;
    const k = Math.sin(T * 8 + ph);
    l.thigh.set(0.32 * k, 0, s * 0.06);
    l.knee = 0.25 + 0.2 * Math.max(0, -k);
    l.pitch = null;
  }
}

function climb(P: PoseState, c: PoseCtx): void {
  const { d, T } = c;
  stand(P, d);
  const cy = T * 2.6, s = Math.sin(cy);
  P.hipsPos.set(0, Y.hips - 0.12 + 0.05 * Math.abs(s), -0.1);
  P.hips.x = -0.05; P.spine.x = 0.16;
  P.head.set(-0.4, 0.15 * s, 0);
  P.armL.ik = true; P.armL.target.set(d.sh - 0.07, 1.9 + 0.24 * s, 0.24); P.armL.pole.set(0.6, -1, -0.5);
  P.armR.ik = true; P.armR.target.set(-(d.sh - 0.07), 1.9 - 0.24 * s, 0.24); P.armR.pole.set(-0.6, -1, -0.5);
  P.armL.hand.set(-0.6, 0, 0); P.armR.hand.set(-0.6, 0, 0);
  P.legL.target.set(d.hw + 0.02, 0.32 - 0.2 * s, 0.18); P.legL.pole.set(0.2, 0.4, 1); P.legL.pitch = -0.5;
  P.legR.target.set(-d.hw - 0.02, 0.32 + 0.2 * s, 0.18); P.legR.pole.set(-0.2, 0.4, 1); P.legR.pitch = -0.5;
}

function board(P: PoseState, c: PoseCtx): void {
  const { d, T } = c;
  stand(P, d);
  P.hipsPos.set(0.03 * Math.sin(T * 1.1), 0.8 + 0.022 * Math.sin(T * 2.6), -0.03);
  P.hips.x = 0.08; P.spine.x = 0.2; P.chest.x = 0.04;
  P.head.set(-0.22, 0.6 * Math.sin(T * 0.6), 0);
  P.legL.target.set(d.hw + 0.13, Y.ankle, 0.15); P.legL.pole.set(0.35, 0, 1);
  P.legR.target.set(-d.hw - 0.13, Y.ankle, -0.14); P.legR.pole.set(-0.35, 0, 1);
  const bob = 0.03 * Math.sin(T * 2.6);
  P.armR.ik = true; P.armR.target.set(-0.24, 1.12 + bob, 0.36); P.armR.pole.set(-1, -0.6, -0.4);
  P.armL.ik = true; P.armL.target.set(0.22, 1.2 + bob, 0.3); P.armL.pole.set(1, -0.6, -0.4);
  P.propR = 'cutlass';
  P.propDir.set(0.12, 0.62, 0.78).normalize();
  P.propUp.set(0, 0.78, -0.62);
  if (c.ref === 'tide-reaver-boarder' || c.ref === 'stormcaller-saboteur') {
    // Twin blades (reference gear): mirror the guard hand.
    const id: PropId = c.ref === 'tide-reaver-boarder' ? 'cutlass' : 'dagger';
    P.propR = id; P.propL = id;
    P.propLDir.set(-0.12, 0.62, 0.78).normalize();
    P.propLUp.set(0, 0.78, -0.62);
  } else if (c.ref === 'saltborn-marauder') {
    // Harpoon levelled two-handed.
    P.propR = 'harpoon';
    P.armR.target.set(-0.16, 1.0 + bob, 0.12);
    P.propDir.set(0.08, 0.22, 0.97).normalize(); P.propUp.set(0, 0.97, -0.22);
    P.armL.target.copy(P.armR.target).addScaledVector(P.propDir, 0.5);
  }
}

function work(P: PoseState, c: PoseCtx): void {
  const { d, T } = c;
  stand(P, d);
  P.hipsPos.set(0, 0.56, -0.12);
  P.hips.x = 0.3; P.spine.x = 0.6;
  P.head.set(-0.35, 0.1 * Math.sin(T * 0.5), 0);
  P.legL.target.set(d.hw + 0.1, Y.ankle, 0.12); P.legL.pole.set(0.45, 0, 1);
  P.legR.target.set(-d.hw - 0.1, Y.ankle, 0.08); P.legR.pole.set(-0.45, 0, 1);
  const s = frac(T * 1.6);
  const up = s < 0.6 ? ss(s / 0.5) : 1 - ss((s - 0.6) / 0.09);
  P.armR.ik = true; P.armR.target.set(-0.13, 0.44 + up * 0.36, 0.52 - up * 0.2); P.armR.pole.set(-1, -0.6, -0.2);
  P.armL.ik = true; P.armL.target.set(0.11, 0.42, 0.54); P.armL.pole.set(1, -0.6, -0.2);
  P.propR = 'hammer';
  pitchDir(P, 0.35 + up * 1.4, 0.05);
}

/** Walk cycle (period in seconds at rate 1, stride half-amplitude in meters). Root motion is the caller's job. */
export const WALK = { period: 1.1, amp: 0.25 };

function walk(P: PoseState, c: PoseCtx): void {
  const { d, T } = c;
  stand(P, d);
  const ph = (T / WALK.period) * TAU;
  const s = Math.sin(ph), s2 = Math.cos(2 * ph);
  P.hipsPos.set(0.02 * s, Y.hips - 0.045 + 0.022 * s2, 0.02);
  P.hips.set(0.04, 0.09 * s, -0.025 * s);
  P.spine.set(0.03, -0.12 * s, 0.02 * s);
  P.chest.x = 0.02;
  P.head.set(-0.02, 0.06 * s + 0.15 * Math.sin(T * 0.37), 0);
  for (const [l, side] of P.legs) {
    const p = side > 0 ? ph : ph + Math.PI;
    const z = WALK.amp * Math.sin(p);
    const lift = Math.max(0, Math.cos(p));
    l.target.set(side * (d.hw + 0.01), Y.ankle + 0.13 * lift * lift, z + 0.03);
    l.pole.set(side * 0.1, 0, 1);
    l.pitch = -0.25 * lift * Math.sin(p);
  }
  for (const [a, side] of P.arms) {
    const p = side > 0 ? ph : ph + Math.PI;
    a.ik = false;
    a.upper.set(0.38 * Math.sin(p), 0, side * 0.1);
    a.elbow = -0.3 + 0.22 * Math.sin(p);
  }
}

export const POSES: Record<Pose, (P: PoseState, c: PoseCtx) => void> = {
  walk,
  idle, helm, cannons, repair, bail, fishing, trade, wave, tread, swim, climb, board, work,
};

/** Arm & leg segment lengths for the IK solver. */
export const LIMBS = { upper: LEN.upperArm, fore: LEN.foreArm, thigh: LEN.thigh, shin: LEN.shin };

// The Saltwick boss's twelve clips (the model is a six-armed, snake-tailed warlord: see gorilla-boss-rig.mjs), authored as pose specs and baked
// into glTF rotation tracks (Node only; nothing is rendered here).
//
// A pose spec is { rot, aim, blade, hips, root } (see the rig lib): bones are turned about the model axes, or AIMED at a direction (arms and claws
// are posed by where they point; the left side is written and the right side is the mirror image: x is flipped). Clips are keyframe timelines of
// pose specs (each key has an ease curve into it: anticipation, snap, overshoot, settle) or functions of the phase for the loops, with procedural
// overlays on top (the tail's travelling wave, breathing, the loincloth lagging the hips). Everything is deterministic.
//
// Mass: he is huge (about 6 m, a 9 m tail, claws 2 m long) so everything is slow to start, quick through the strike, and settles late: attacks wind
// up with the torso going the other way first, land with overshoot, and the tail and loincloth keep moving after the body stops.
import * as THREE from 'three';
import { BLADE_AXIS, JOINTS, NAMES, REST_DIR, TAIL_JOINTS_S, emptyPose, indexOf, lerpPose, solve } from './gorilla-boss-rig.mjs';

export const FPS = 30;
const TAU = Math.PI * 2;
const sm = (x) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// ───────── timing facts the world and the client share ─────────
/** Clip table: duration (s), loop, and the moments (s) the game reads: grab = the claws close, impact = the strike lands, beats = chest drums. */
export const CLIPS = {
  buried: { duration: 3.0, fps: 15, loop: true },
  emerge: { duration: 6.0, fps: 30, loop: false },
  idle: { duration: 4.0, fps: 20, loop: true },
  walk: { duration: 1.4, fps: 30, loop: true, cycleM: 4.2 },
  run: { duration: 0.8, fps: 30, loop: true, cycleM: 5.6 },
  grab: { duration: 1.4, fps: 30, loop: false, grab: 0.62 },
  slam: { duration: 1.6, fps: 30, loop: false, impact: 0.9 },
  swipe: { duration: 1.2, fps: 30, loop: false, impact: 0.5 },
  chest_pound: { duration: 2.4, fps: 30, loop: false, beats: [1.0, 1.3, 1.6, 1.9], roar: 0.45 },
  leap: { duration: 1.6, fps: 30, loop: false, takeoff: 0.5, impact: 1.1 },
  hurt: { duration: 0.5, fps: 30, loop: false },
  death: { duration: 3.0, fps: 30, loop: false, impact: 1.9 },
};
/** How deep (m) the root is sunk while he is buried, and the rise curve of the emerge: rise(t) in 0..1 (0 = buried, 1 = standing), shake in 0..1. */
export const SINK_DEPTH = 3.0;
const RISE_KEYS = [[0, 0], [0.7, 0.0], [1.5, 0.07], [2.1, 0.07], [3.0, 0.26], [3.5, 0.26], [4.4, 0.58], [4.9, 0.58], [5.5, 0.9], [6.0, 1.0]];
/** Shake amplitude (0..1) of the ground and the body during the emerge: peaks while he rises fast, smaller swells at the breath and while he shakes the dirt off. */
export function emergeShake(t) {
  if (t < 0 || t > 6.3) return 0;
  const dRise = (riseAt(t + 0.05) - riseAt(t - 0.05)) / 0.1;
  const swell = 0.25 * sm((t - 3.4) / 0.2) * (1 - sm((t - 5.2) / 0.3)) + 0.3 * Math.exp(-(((t - 1.95) / 0.22) ** 2)) + 0.12 * sm((t - 0.2) / 0.5) * (1 - sm((t - 1.0) / 0.3));
  return Math.min(1, dRise * 1.6 + swell);
}
/** Moments (s) the world adds a burst of dirt and a camera kick to: where he lunges up, and the last one is the roar. */
export const EMERGE_BEATS = [[0.95, 0.35], [2.3, 0.55], [3.8, 0.75], [5.2, 0.9], [5.95, 1.0]];
export function riseAt(t) {
  if (t <= 0) return 0; if (t >= RISE_KEYS[RISE_KEYS.length - 1][0]) return 1;
  for (let i = 1; i < RISE_KEYS.length; i++) if (t <= RISE_KEYS[i][0]) { const [t0, v0] = RISE_KEYS[i - 1], [t1, v1] = RISE_KEYS[i]; return v0 + (v1 - v0) * sm((t - t0) / (t1 - t0)); }
  return 1;
}

// ───────── pose building ─────────
const unit = (x, y, z) => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
/** Mutable pose builder; left-side calls with sg = 1 and the mirror image with sg = -1 (x flipped, turns about Y and Z negated). */
class P {
  constructor() { this.s = emptyPose(); }
  r(bone, rx = 0, ry = 0, rz = 0) { const o = this.s.rot[bone] ?? (this.s.rot[bone] = [0, 0, 0]); o[0] += rx; o[1] += ry; o[2] += rz; return this; }
  a(bone, x, y, z) { this.s.aim[bone] = unit(x, y, z); return this; }
  hips(x, y, z) { this.s.hips = [x, y, z]; return this; }
  root(x, y, z) { this.s.root = [x, y, z]; return this; }
  blade(bone, deg) { this.s.blade[bone] = deg; return this; }
  /** Both sides: fn(side letter, sg). */
  lr(fn) { fn('L', 1); fn('R', -1); return this; }
  // torso: lean (pitch forward), twist (turn left), bend (roll right), spread over the three spine bones
  torso(lean = 0, twist = 0, bend = 0) {
    this.r('spine1', lean * 0.3, twist * 0.25, bend * 0.3); this.r('spine2', lean * 0.35, twist * 0.35, bend * 0.35); this.r('spine3', lean * 0.35, twist * 0.4, bend * 0.35); return this;
  }
  look(pitch = 0, yaw = 0, roll = 0, jaw = 0) { this.r('neck', pitch * 0.45, yaw * 0.4, roll * 0.4); this.r('head', pitch * 0.55, yaw * 0.6, roll * 0.6); if (jaw) this.r('jaw', jaw, 0, 0); return this; }
  /** Humanoid arm pointing: upper / fore directions for the left arm (mirrored for the right); fingers curl in degrees. */
  arm(s, sg, u, f, curl = 0) { this.a(`upperarm_${s}`, u[0] * sg, u[1], u[2]); this.a(`forearm_${s}`, f[0] * sg, f[1], f[2]); if (curl) this.r(`fingers_${s}`, curl, 0, 0); return this; }
  /** Claw arm: k = 'lo' | 'hi'; dirs are for the left side. open = blade angle (degrees, positive = open). */
  pinc(s, sg, k, u, f, c, open = 0) {
    if (u) this.a(`pinc_${k}_upper_${s}`, u[0] * sg, u[1], u[2]);
    if (f) this.a(`pinc_${k}_fore_${s}`, f[0] * sg, f[1], f[2]);
    if (c) this.a(`pinc_${k}_claw_${s}`, c[0] * sg, c[1], c[2]);
    if (open) this.blade(`pinc_${k}_jaw_${s}`, open);
    return this;
  }
  /** Aim the first tail bones (dirs for tail1, tail2, ...) and put the next one back on its rest direction, so the rest of the tail keeps its shape. */
  tailAim(...dirs) {
    dirs.forEach((d, i) => this.a(`tail${i + 1}`, d[0], d[1], d[2]));
    const nx = `tail${dirs.length + 1}`; this.s.aim[nx] = REST_DIR[indexOf(nx)].toArray();
    return this;
  }
  /** Travelling wave along the tail (heading swing, radians): wave(s,t) = amp(s) sin(2 pi (s / lam - phase)). */
  wave(amp, lam, phase, fade = 1.5) {
    let prev = 0;
    TAIL_JOINTS_S.forEach((s, i) => {
      const mid = s + ((TAIL_JOINTS_S[i + 1] ?? s + 1.0) - s) / 2;
      const a = amp * clamp(mid / fade, 0, 1) * (1 - 0.35 * clamp((mid - 5) / 4, 0, 1));
      const psi = a * Math.sin(TAU * (mid / lam - phase));
      this.r(`tail${i + 1}`, 0, (psi - prev) / (Math.PI / 180), 0);
      prev = psi;
    });
    return this;
  }
  /** Loincloth flaps swinging: fore-aft pitch and side roll (radians-ish degrees) with a lag. */
  cloth(pitch, roll) {
    this.r('cloth_F', -pitch, 0, 0).r('cloth_B', pitch, 0, 0).r('cloth_L', 0, 0, -roll * 0.0 + pitch * 0.0).r('cloth_R', 0, 0, 0);
    this.r('cloth_L', 0, 0, roll).r('cloth_R', 0, 0, roll); return this;
  }
}
const mix = (a, b, u) => lerpPose(a, b, u);

// ───────── the standing pose and building blocks ─────────
/** The standing "ready" pose: slightly hunched, head up, blades forward, claws half spread. */
function stand() {
  const p = new P();
  p.torso(7, 0, 0).look(-6, 0, 0);
  p.lr((s, sg) => {
    p.arm(s, sg, [0.48, -0.85, 0.20], [0.20, -0.48, 0.85], 25);
    p.r(`clavicle_${s}`, 0, 0, -3 * sg);
    p.pinc(s, sg, 'lo', [0.86, -0.08, -0.5], [0.98, -0.1, -0.12], [0.24, -0.5, 0.83], 6);
    p.pinc(s, sg, 'hi', [0.7, 0.45, -0.55], [0.9, 0.3, -0.3], [0.2, -0.65, 0.73], 6);
  });
  p.r('shell', -2, 0, 0);
  return p;
}
/** Overlay: breathing heave and the loincloth lag, `ph` in turns. Adds to p. */
function breathe(p, ph, amp = 1) {
  const b = Math.sin(TAU * ph);
  p.r('spine2', 1.0 * b * amp, 0, 0).r('spine3', 1.6 * b * amp, 0, 0).r('neck', -0.8 * b * amp, 0, 0);
  p.lr((s, sg) => { p.r(`clavicle_${s}`, 0, 0, 1.6 * b * amp * sg); });
  p.r('shell', 1.0 * b * amp, 0, 0);
  return p;
}

// ───────── loops ─────────
function idlePose(t) {
  const d = CLIPS.idle.duration, ph = t / d, p = stand();
  breathe(p, ph, 1);
  // the head scans slowly: left, back past centre, right, back
  p.look(2 * Math.sin(TAU * ph * 2), 12 * Math.sin(TAU * ph) + 4 * Math.sin(TAU * ph * 3 + 1), 2 * Math.sin(TAU * ph + 0.6), 4 + 3 * Math.max(0, Math.sin(TAU * ph * 2 - 1)));
  p.torso(0, 3 * Math.sin(TAU * ph + 0.5), 1.2 * Math.sin(TAU * ph));
  p.hips(0.05 * Math.sin(TAU * ph), -0.02 * Math.sin(TAU * ph * 2), 0);
  p.lr((s, sg) => {
    const k = TAU * ph + (sg > 0 ? 0 : 1.7);
    p.r(`fingers_${s}`, 14 * Math.max(0, Math.sin(2 * k)), 0, 0);                  // fists flex
    p.r(`hand_${s}`, 3 * Math.sin(k), 0, 0);
    p.r(`pinc_lo_upper_${s}`, 0, 4 * Math.sin(k + 0.5) * sg, 0).r(`pinc_hi_upper_${s}`, 0, -4 * Math.sin(k) * sg, 0);
    p.blade(`pinc_lo_jaw_${s}`, 6 + 9 * Math.max(0, Math.sin(2 * k + 1)));            // claws work
    p.blade(`pinc_hi_jaw_${s}`, 6 + 7 * Math.max(0, Math.sin(2 * k + 2.6)));
  });
  p.wave(0.20, 4.0, ph * 2, 1.2);
  p.cloth(1.5 * Math.sin(TAU * ph * 2), 2 * Math.sin(TAU * ph));
  return p.s;
}
function walkPose(t, run) {
  const c = run ? CLIPS.run : CLIPS.walk, ph = (t / c.duration) % 1, k = TAU * ph, lam = c.cycleM;
  const p = stand();
  if (!run) {
    p.torso(9 + 2 * Math.sin(2 * k), 5 * Math.sin(k), 2 * Math.sin(k + 0.5)).look(-8 + 2 * Math.sin(2 * k), -5 * Math.sin(k), 0, 3);
    p.hips(0.14 * Math.sin(k), 0.03 * Math.sin(2 * k), 0);
  } else {
    p.torso(27 + 3 * Math.sin(2 * k), 9 * Math.sin(k), 3 * Math.sin(k + 0.5)).look(-22 + 3 * Math.sin(2 * k), -7 * Math.sin(k), 0, 8);
    p.hips(0.2 * Math.sin(k), 0.05 * Math.sin(2 * k) - 0.1, 0.25);
  }
  p.lr((s, sg) => {
    const q = k + (sg > 0 ? 0 : Math.PI);   // the sides alternate
    if (!run) {
      p.arm(s, sg, [0.5, -0.8, 0.28 + 0.2 * Math.sin(q)], [0.2, -0.45, 0.85 + 0.1 * Math.sin(q)], 40);
      p.pinc(s, sg, 'lo', [0.82, -0.08, -0.55 + 0.35 * Math.sin(q)], [0.98, -0.1, -0.1 + 0.15 * Math.sin(q)], [0.24, -0.5, 0.83], 6 + 8 * Math.max(0, Math.sin(q + 1)));
      p.pinc(s, sg, 'hi', [0.7, 0.45, -0.55 - 0.3 * Math.sin(q)], [0.9, 0.3, -0.3 - 0.2 * Math.sin(q)], [0.2, -0.65, 0.73], 6 + 8 * Math.max(0, Math.sin(q + 3)));
    } else {
      // charging: the humanoid arms trail back with the blades swept behind, the claws are laid back along the flanks and open
      p.arm(s, sg, [0.55, -0.5, -0.5 + 0.25 * Math.sin(q)], [0.4, -0.2, 0.3 + 0.35 * Math.sin(q)], 60);
      p.pinc(s, sg, 'lo', [0.6, 0.0, -0.8], [0.7, -0.1, -0.7 + 0.2 * Math.sin(q)], [0.3, -0.35, 0.9], 25 + 15 * Math.sin(q));
      p.pinc(s, sg, 'hi', [0.55, 0.55, -0.62], [0.75, 0.2, -0.65 - 0.2 * Math.sin(q)], [0.3, -0.5, 0.8], 25 + 15 * Math.sin(q + 2));
    }
  });
  // slither: the heading wave runs tailwards at exactly the speed the body moves forward (lam metres per cycle), so every point of the tail that
  // touches the floor stays where it is while the body passes: no sliding
  p.wave(run ? 0.62 : 0.72, lam, ph, 0.9);
  p.cloth(run ? 6 * Math.sin(2 * k) - 6 : 3 * Math.sin(2 * k), 4 * Math.sin(k));
  return p.s;
}

// ───────── keyframed clips ─────────
const EASE = { smooth: sm, in: (u) => u * u * u, out: (u) => 1 - (1 - u) ** 3, snap: (u) => 1 - (1 - u) ** 4, hold: () => 0, lin: (u) => u, back: (u) => { const c = 1.9; return 1 + (c + 1) * (u - 1) ** 3 + c * (u - 1) ** 2; } };
/** keys: [[t, pose, ease into the key]] sorted by t; holds the first before and the last after. */
function timeline(keys, t) {
  if (t <= keys[0][0]) return mix(keys[0][1], keys[0][1], 0);
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i][0]) {
      const [t0, a] = keys[i - 1], [t1, b, e] = keys[i];
      return mix(a, b, (EASE[e ?? 'smooth'])((t - t0) / (t1 - t0)));
    }
  }
  return mix(keys[keys.length - 1][1], keys[keys.length - 1][1], 0);
}
const rp = (fn) => { const p = stand(); fn(p); return p.s; };

/** Torso / head / hips as ABSOLUTE numbers on top of the standing pose (the standing pose already leans 7 degrees and looks 6 up). */
function body(p, lean, head, hipsY, hipsZ = 0, jaw = 0) {
  p.torso(lean - 7, 0, 0).look(head + 6, 0, 0, jaw); p.hips(0, hipsY, hipsZ); return p;
}
const ARMS_DOWN = (p, curl = 70) => p.lr((s, sg) => p.arm(s, sg, [0.55, -0.7, 0.45], [0.35, -0.6, 0.72], curl));
/** The buried crouch: hunched forward over the ground, head down, the four claws splayed and dug in, the blades tucked under him. */
function buriedBase(lean = 62, hipsY = -0.5) {
  const p = stand();
  body(p, lean, 30, hipsY, 0.2);
  ARMS_DOWN(p);
  p.lr((s, sg) => {
    p.pinc(s, sg, 'lo', [0.95, -0.12, -0.32], [0.98, -0.2, 0.15], [0.5, -0.85, 0.15], 10);
    p.pinc(s, sg, 'hi', [0.88, 0.0, -0.46], [0.95, -0.3, 0.1], [0.5, -0.85, 0.15], 10);
  });
  p.r('shell', 12, 0, 0);
  p.tailAim([0, -0.25, -1], [0, -0.05, -1], [0, 0, -1]);   // the tail is pulled in behind him: the first bones lie flat
  return p;
}
function buriedPose(t) {
  const p = buriedBase(); const ph = t / CLIPS.buried.duration, b = Math.sin(TAU * ph);
  p.r('spine3', 1.4 * b, 0, 0).r('spine2', 0.8 * b, 0, 0).r('neck', 0.8 * b, 0, 0);
  p.lr((s, sg) => { p.r(`clavicle_${s}`, 0, 0, 1.4 * b * sg); });
  p.hips(0.03 * Math.sin(TAU * ph * 2), -0.5 + 0.015 * b, 0.2);
  p.wave(0.1, 4, ph, 1.2);
  p.root(0, -SINK_DEPTH, 0);
  return p.s;
}

function emergePose(t) {
  // phases follow RISE_KEYS: [0, 0.7] still, [0.7, 1.5] first push (the back arches, the fists and claws drive down), [1.5, 2.1] the first huge
  // breath, [2.1, 3.0] one shoulder then the other, [3.0, 3.5] pause, [3.5, 4.4] up to a crouch, [4.4, 4.9] shaking the dirt off, [4.9, 5.5]
  // rears up, [5.5, 6.0] chest forward in a roar (the pose chest_pound starts from)
  const buried = buriedBase();
  const push1 = (() => { const p = buriedBase(56, -0.4); p.look(-26, 0, 0); p.r('spine3', -8, 0, 0);
    p.lr((s, sg) => { p.pinc(s, sg, 'lo', [0.9, -0.3, 0.1], [0.8, -0.6, 0.2], [0.35, -0.9, 0.3], 22); p.pinc(s, sg, 'hi', [0.85, -0.1, 0.0], [0.8, -0.5, 0.3], [0.35, -0.9, 0.3], 22); p.arm(s, sg, [0.45, -0.75, 0.5], [0.2, -0.9, 0.4], 90); });
    return p; })();
  const breath = (() => { const p = buriedBase(54, -0.35); p.look(-12, 0, 0, 12); p.r('spine3', -12, 0, 0).r('spine2', -4, 0, 0); p.lr((s, sg) => { p.r(`clavicle_${s}`, 0, 0, 9 * sg); }); p.r('shell', -6, 0, 0); return p; })();
  const lean = (side) => { const p = buriedBase(50, -0.3); p.torso(0, 9 * side, 6 * side).look(-12, -12 * side, 0, 4);
    // the arm on the side he leans away from reaches forward to plant, the other takes the weight
    p.lr((s, sg) => { const far = sg === side; p.arm(s, sg, far ? [0.35, -0.55, 0.75] : [0.55, -0.8, 0.25], far ? [0.15, -0.8, 0.55] : [0.35, -0.6, 0.72], 85); p.pinc(s, sg, 'lo', far ? [0.8, -0.05, 0.05] : [0.95, -0.12, -0.32], far ? [0.9, -0.3, 0.3] : [0.98, -0.2, 0.15], [0.45, -0.85, 0.3], 14); });
    return p; };
  const crouch = (() => { const p = stand(); body(p, 38, -2, -0.3, 0.1, 4);
    p.lr((s, sg) => { p.arm(s, sg, [0.45, -0.85, 0.3], [0.2, -0.55, 0.8], 60); p.pinc(s, sg, 'lo', [0.95, -0.12, -0.3], [0.98, -0.2, 0.1], [0.4, -0.8, 0.45], 14); p.pinc(s, sg, 'hi', [0.88, 0.1, -0.46], [0.95, -0.2, 0.0], [0.4, -0.8, 0.4], 14); });
    p.tailAim([0, -0.2, -1], [0, -0.06, -1]); return p; })();
  const shake = (a) => { const p = stand(); body(p, 26 + a, -2, -0.1, 0.05, 4); p.lr((s, sg) => { p.arm(s, sg, [0.55, -0.8, 0.2], [0.3, -0.6, 0.7], 80); p.pinc(s, sg, 'lo', [0.9, 0.05, -0.4], [0.98, 0.0, 0.1], [0.4, -0.7, 0.5], 18); p.pinc(s, sg, 'hi', [0.8, 0.4, -0.45], [0.95, 0.1, 0.0], [0.4, -0.75, 0.5], 18); }); return p; };
  const rear = (() => { const p = stand(); body(p, -8, -14, 0.0, -0.1, 14);
    p.lr((s, sg) => { p.arm(s, sg, [0.85, -0.3, 0.25], [0.75, 0.3, 0.55], 20); p.pinc(s, sg, 'lo', [0.7, 0.55, -0.4], [0.6, 0.75, -0.2], [0.2, 0.4, 0.9], 38); p.pinc(s, sg, 'hi', [0.55, 0.85, -0.2], [0.45, 0.85, 0.2], [0.1, 0.5, 0.85], 38); });
    return p; })();
  const roar = ROAR_POSE();
  const keys = [
    [0.0, buried], [0.7, buried, 'smooth'], [1.1, push1, 'smooth'], [1.5, push1, 'smooth'],
    [1.8, breath, 'smooth'], [2.1, breath, 'smooth'],
    [2.55, lean(1), 'smooth'], [3.0, lean(-1), 'smooth'], [3.5, lean(-1), 'smooth'],
    [4.0, crouch, 'smooth'], [4.4, crouch, 'smooth'], [4.65, shake(3), 'smooth'], [4.9, shake(-3), 'smooth'],
    [5.5, rear, 'smooth'], [6.0, roar, 'back'],
  ];
  const base = timeline(keys.map(([kt, kp, ke]) => [kt, kp.s ?? kp, ke]), t);
  // overlays: shuddering while the dirt falls (strength follows the rise speed), the claws working, the tail uncoiling
  const amp = emergeShake(t);
  const p = new P(); p.s = base;
  p.r('spine3', 2.0 * amp * Math.sin(t * 38), 0, 1.5 * amp * Math.sin(t * 31)).r('head', 1.5 * amp * Math.sin(t * 43), 1.2 * amp * Math.sin(t * 35), 0);
  p.lr((s, sg) => { p.r(`clavicle_${s}`, 0, 0, 2.5 * amp * Math.sin(t * 29 + sg)); p.r(`upperarm_${s}`, 1.2 * amp * Math.sin(t * 33 + sg), 0, 0); p.blade(`pinc_lo_jaw_${s}`, (base.blade[`pinc_lo_jaw_${s}`] ?? 0) + 5 * amp * Math.sin(t * 17 + sg)); });
  const u = sm((t - 3.5) / 2.5);
  p.wave(0.3 * u * (1 - sm((t - 5.4) / 0.6)), 6, 0.35 * t, 1.5);
  p.root(0, -SINK_DEPTH * (1 - riseAt(t)), 0);
  return p.s;
}
/** The roar: chest forward, head back, jaw wide, claws flared; the end of the emerge and the start of chest_pound. */
function ROAR_POSE() {
  const p = stand(); body(p, -20, -30, 0.06, -0.15, 26);
  p.lr((s, sg) => { p.arm(s, sg, [0.9, -0.25, 0.3], [0.9, 0.2, 0.4], 10); p.pinc(s, sg, 'lo', [0.8, 0.35, -0.35], [0.8, 0.55, -0.1], [0.3, 0.3, 0.9], 45); p.pinc(s, sg, 'hi', [0.55, 0.85, -0.15], [0.55, 0.8, 0.2], [0.2, 0.45, 0.85], 45); });
  p.wave(0.15, 6, 0.3, 1.5); return p;
}

function grabPose(t) {
  const base = stand().s;
  const windup = (() => { const p = stand(); p.torso(-14, 14, 0).look(-6, 12, 0, 4); p.hips(0, 0, -0.15);
    p.lr((s, sg) => { p.arm(s, sg, [0.55, -0.55, -0.45], [0.45, -0.2, -0.6], 20);
      p.pinc(s, sg, 'lo', [0.85, 0.25, -0.55], [0.9, 0.35, -0.2], [0.4, 0.1, 0.9], 42); p.pinc(s, sg, 'hi', [0.7, 0.55, -0.5], [0.8, 0.5, -0.2], [0.3, 0.2, 0.95], 42); });
    return p.s; })();
  const reach = (() => { const p = stand(); p.torso(30, -6, 0).look(8, -4, 0, 8); p.hips(0, -0.1, 0.45);
    p.lr((s, sg) => { p.arm(s, sg, [0.12, -0.1, 1], [0.0, 0.0, 1], -10);
      p.pinc(s, sg, 'lo', [0.35, -0.1, 0.9], [0.2, -0.2, 1], [0.0, -0.1, 1], 48); p.pinc(s, sg, 'hi', [0.4, 0.3, 0.85], [0.25, 0.15, 1], [0.0, -0.15, 1], 48); });
    return p.s; })();
  const clutch = (() => { const p = stand(); p.torso(33, -6, 0).look(10, -4, 0, 2); p.hips(0, -0.12, 0.5);
    p.lr((s, sg) => { p.arm(s, sg, [0.10, -0.1, 1], [0.0, 0.0, 1], 85);
      p.pinc(s, sg, 'lo', [0.35, -0.1, 0.9], [0.2, -0.2, 1], [0.0, -0.1, 1], -2); p.pinc(s, sg, 'hi', [0.4, 0.3, 0.85], [0.25, 0.15, 1], [0.0, -0.15, 1], -2); });
    return p.s; })();
  const pull = (() => { const p = stand(); p.torso(10, 0, 0).look(-2, 0, 0, 0); p.hips(0, 0, -0.1);
    p.lr((s, sg) => { p.arm(s, sg, [0.3, -0.5, 0.65], [-0.2, -0.3, 0.9], 85);
      p.pinc(s, sg, 'lo', [0.7, -0.1, 0.2], [0.3, -0.2, 0.95], [-0.2, -0.3, 0.9], -2); p.pinc(s, sg, 'hi', [0.7, 0.3, 0.0], [0.4, 0.1, 0.9], [-0.2, -0.3, 0.9], -2); });
    return p.s; })();
  const keys = [[0, base], [0.38, windup, 'smooth'], [0.62, clutch, 'in'], [0.66, clutch, 'lin'], [0.9, pull, 'smooth'], [1.4, base, 'smooth']];
  // the reach is the middle of the strike: the claws are open until the moment of the grab, so blend `reach` over [0.38, 0.62]
  let p;
  if (t < 0.62) { p = mix(timeline([[0, base], [0.38, windup, 'smooth'], [0.62, reach, 'in']], t), reach, 0); } else p = timeline(keys, t);
  if (t >= 0.62 && t < 0.66) p = mix(reach, clutch, sm((t - 0.62) / 0.04));   // the snap shut
  const pp = new P(); pp.s = p;
  const heavy = sm((t - 0.62) / 0.1) * (1 - sm((t - 0.8) / 0.25));
  pp.r('spine3', 2.5 * heavy * Math.sin(t * 40), 0, 0);   // the shudder of a big catch
  pp.wave(0.2, 5, 0.4 * t, 1.5);
  pp.cloth(4 * Math.sin(t * 7) * (1 - sm(t / 1.4)), 0);
  return pp.s;
}

function slamPose(t) {
  const base = stand().s;
  const wind = (() => { const p = stand(); p.torso(-24, 0, 0).look(-14, 0, 0, 12); p.hips(0, 0.12, -0.3);
    p.lr((s, sg) => { p.arm(s, sg, [0.35, 0.8, -0.2], [0.2, 0.8, 0.5], 80);
      p.pinc(s, sg, 'lo', [0.5, 0.85, -0.2], [0.35, 0.9, 0.25], [0.15, 0.75, 0.6], 50); p.pinc(s, sg, 'hi', [0.4, 0.9, -0.2], [0.3, 0.9, 0.3], [0.1, 0.7, 0.7], 50); });
    return p.s; })();
  const hit = (() => { const p = stand(); p.torso(48, 0, 0).look(20, 0, 0, 8); p.hips(0, -0.3, 0.9);
    p.lr((s, sg) => { p.arm(s, sg, [0.2, -0.6, 0.8], [0.1, -0.85, 0.5], 90);
      p.pinc(s, sg, 'lo', [0.55, -0.2, 0.8], [0.35, -0.6, 0.7], [0.1, -0.8, 0.55], 6); p.pinc(s, sg, 'hi', [0.45, -0.05, 0.9], [0.3, -0.55, 0.75], [0.1, -0.8, 0.55], 6); });
    p.tailAim([0, -0.35, -1], [0, -0.1, -1]); return p.s; })();
  const settle = (() => { const p = stand(); p.torso(40, 0, 0).look(12, 0, 0, 0); p.hips(0, -0.3, 0.7);
    p.lr((s, sg) => { p.arm(s, sg, [0.25, -0.65, 0.75], [0.1, -0.85, 0.5], 90);
      p.pinc(s, sg, 'lo', [0.6, -0.2, 0.75], [0.4, -0.6, 0.65], [0.1, -0.8, 0.55], 8); p.pinc(s, sg, 'hi', [0.5, -0.05, 0.85], [0.3, -0.55, 0.75], [0.1, -0.8, 0.55], 8); });
    p.tailAim([0, -0.3, -1], [0, -0.1, -1]); return p.s; })();
  const keys = [[0, base], [0.7, wind, 'smooth'], [0.78, wind, 'lin'], [0.9, hit, 'in'], [1.1, settle, 'out'], [1.25, settle, 'lin'], [1.6, base, 'smooth']];
  const p = new P(); p.s = timeline(keys, t);
  // the impact: a shock through the torso and head, claws bounce
  const k = Math.exp(-(t - 0.9) * 9) * (t > 0.9 ? 1 : 0);
  p.r('spine3', -4 * k * Math.cos((t - 0.9) * 40), 0, 0).r('head', -5 * k * Math.cos((t - 0.9) * 34), 0, 0);
  p.hips(p.s.hips[0], p.s.hips[1] + 0.1 * k * Math.cos((t - 0.9) * 40), p.s.hips[2]);
  p.wave(0.3 * (t > 0.7 ? 1 : t / 0.7), 5, 0.5 * t, 1.5);
  p.cloth(8 * k * Math.cos((t - 0.9) * 30), 0);
  return p.s;
}

function swipePose(t) {
  const base = stand().s;
  const wind = (() => { const p = stand(); p.torso(10, -48, -4).look(-4, -30, 0, 6); p.hips(0.1, 0, -0.1);
    p.lr((s, sg) => { p.arm(s, sg, [0.2, -0.45, -0.8], [-0.4, -0.2, -0.9], 40);
      // claws drawn across and back (the left side's reach is wound around the right)
      p.pinc(s, sg, 'lo', [-0.3, 0.0, -0.95], [-0.7, 0.0, -0.7], [0.3, -0.1, 0.9], 48); p.pinc(s, sg, 'hi', [-0.2, 0.6, -0.78], [-0.6, 0.3, -0.7], [0.3, -0.2, 0.9], 48); });
    return p.s; })();
  const sweep = (() => { const p = stand(); p.torso(14, 52, 4).look(-4, 34, 0, 10); p.hips(-0.1, -0.05, 0.3);
    p.lr((s, sg) => { p.arm(s, sg, [0.9, -0.3, 0.4], [0.9, -0.1, 0.4], 40);
      p.pinc(s, sg, 'lo', [1, 0.0, 0.15], [1, 0.0, 0.2], [0.55, -0.15, 0.8], 40); p.pinc(s, sg, 'hi', [0.95, 0.25, 0.15], [1, 0.1, 0.2], [0.55, -0.2, 0.8], 40); });
    return p.s; })();
  const keys = [[0, base], [0.38, wind, 'smooth'], [0.46, wind, 'lin'], [0.6, sweep, 'in'], [0.78, sweep, 'out'], [1.2, base, 'smooth']];
  const p = new P(); p.s = timeline(keys, t);
  p.wave(0.35 * Math.sin(Math.PI * clamp(t / 1.2, 0, 1)), 5, 0.6 * t, 1.5);
  p.cloth(5 * Math.sin(t * 8) * (1 - sm(t / 1.2)), 6 * Math.sin(t * 6));
  return p.s;
}

function chestPoundPose(t) {
  const base = stand();
  const roar = ROAR_POSE().s;
  const open = (() => { const p = stand(); p.torso(-12, 0, 0).look(-18, 0, 0, 12); p.hips(0, 0.02, -0.08);
    p.lr((s, sg) => { p.arm(s, sg, [0.85, -0.1, 0.5], [0.55, 0.3, 0.7], 40); p.pinc(s, sg, 'lo', [0.85, 0.15, -0.45], [0.9, 0.2, -0.1], [0.3, 0.0, 0.95], 30); p.pinc(s, sg, 'hi', [0.65, 0.65, -0.35], [0.8, 0.55, 0.0], [0.2, 0.2, 0.95], 30); });
    return p.s; })();
  const strike = (() => { const p = stand(); p.torso(10, 0, 0).look(8, 0, 0, 2); p.hips(0, -0.1, 0.1);
    p.lr((s, sg) => { p.arm(s, sg, [0.12, -0.55, 0.45], [-0.55, 0.05, 0.85], 90); p.pinc(s, sg, 'lo', [0.85, 0.15, -0.4], [0.9, 0.2, -0.1], [0.3, 0.0, 0.95], 20); p.pinc(s, sg, 'hi', [0.7, 0.55, -0.35], [0.85, 0.45, 0.0], [0.2, 0.2, 0.95], 20); });
    return p.s; })();
  const drawn = (() => { const p = stand(); p.torso(-8, 0, 0).look(-14, 0, 0, 10); p.hips(0, 0.02, -0.06);
    p.lr((s, sg) => { p.arm(s, sg, [0.7, -0.2, 0.1], [0.65, 0.3, 0.45], 70); p.pinc(s, sg, 'lo', [0.85, 0.15, -0.45], [0.9, 0.2, -0.1], [0.3, 0.0, 0.95], 26); p.pinc(s, sg, 'hi', [0.65, 0.65, -0.35], [0.8, 0.55, 0.0], [0.2, 0.2, 0.95], 26); });
    return p.s; })();
  const keys = [[0, roar], [0.3, roar, 'smooth']];
  const keys2 = [[0.0, roar], [0.55, roar, 'lin'], [0.85, drawn, 'smooth']];
  const beats = CLIPS.chest_pound.beats;
  const seq = [[0.0, roar], [0.55, roar, 'lin'], [0.88, drawn, 'smooth']];
  for (const b of beats) { seq.push([b - 0.12, drawn, 'lin'], [b, strike, 'in'], [b + 0.1, drawn, 'out']); }
  seq.push([2.0, drawn, 'lin'], [2.4, base.s, 'smooth']);
  const p = new P(); p.s = timeline(seq, t);
  // each beat shakes the torso, the head and the claws; between them he breathes hard
  for (const b of beats) { const dt = t - b, k = dt > 0 ? Math.exp(-dt * 12) : 0; p.r('spine3', -5 * k * Math.cos(dt * 45), 0, 0).r('head', 4 * k * Math.cos(dt * 38), 0, 0); p.lr((s, sg) => { p.r(`clavicle_${s}`, 0, 0, -4 * sg * k); }); }
  const roarK = sm(t / 0.2) * (1 - sm((t - 0.85) / 0.15));
  p.r('head', 2.5 * roarK * Math.sin(t * 50), 2 * roarK * Math.sin(t * 41), 0);   // the roar shakes the head
  p.wave(0.2, 6, 0.3 * t, 1.5);
  p.cloth(4 * Math.sin(t * 9) * (1 - sm(t / 2.4)), 0);
  return p.s;
}

function leapPose(t) {
  const base = stand().s;
  const crouch = (() => { const p = stand(); p.torso(-10, 0, 0).look(8, 0, 0, 0); p.hips(0, -0.75, -0.35);
    p.lr((s, sg) => { p.arm(s, sg, [0.45, -0.7, -0.4], [0.3, -0.5, -0.7], 70); p.pinc(s, sg, 'lo', [0.9, 0.0, -0.4], [0.95, -0.3, -0.1], [0.4, -0.75, 0.55], 14); p.pinc(s, sg, 'hi', [0.8, 0.45, -0.4], [0.9, 0.2, -0.2], [0.4, -0.7, 0.6], 14); });
    p.tailAim([0, -0.3, -1], [0, -0.1, -1]); return p.s; })();
  const spring = (() => { const p = stand(); p.torso(-26, 0, 0).look(-14, 0, 0, 16); p.hips(0, 0.6, -0.2);
    p.lr((s, sg) => { p.arm(s, sg, [0.4, 0.1, 0.9], [0.2, 0.15, 0.95], 30); p.pinc(s, sg, 'lo', [0.65, 0.3, 0.6], [0.6, 0.45, 0.65], [0.3, 0.2, 0.9], 42); p.pinc(s, sg, 'hi', [0.55, 0.7, 0.35], [0.5, 0.6, 0.6], [0.2, 0.3, 0.9], 42); });
    p.r('tail1', 8, 0, 0).r('tail2', 10, 0, 0).r('tail3', 12, 0, 0).r('tail4', 10, 0, 0); return p.s; })();
  const air = (() => { const p = stand(); p.torso(24, 0, 0).look(8, 0, 0, 12); p.hips(0, 0.7, 0.2);
    p.lr((s, sg) => { p.arm(s, sg, [0.2, -0.3, 0.95], [0.1, -0.5, 0.85], 60); p.pinc(s, sg, 'lo', [0.5, -0.1, 0.85], [0.3, -0.4, 0.9], [0.1, -0.7, 0.7], 40); p.pinc(s, sg, 'hi', [0.4, 0.2, 0.9], [0.25, -0.2, 0.95], [0.1, -0.7, 0.7], 40); });
    p.r('tail1', 10, 0, 0).r('tail2', 14, 0, 0).r('tail3', 12, 0, 0); return p.s; })();
  const land = (() => { const p = stand(); p.torso(42, 0, 0).look(16, 0, 0, 0); p.hips(0, -0.6, 0.7);
    p.lr((s, sg) => { p.arm(s, sg, [0.25, -0.65, 0.75], [0.1, -0.85, 0.5], 90); p.pinc(s, sg, 'lo', [0.6, -0.2, 0.75], [0.4, -0.6, 0.65], [0.1, -0.8, 0.55], 6); p.pinc(s, sg, 'hi', [0.5, -0.05, 0.85], [0.3, -0.55, 0.75], [0.1, -0.8, 0.55], 6); });
    p.tailAim([0, -0.3, -1], [0, -0.1, -1]); return p.s; })();
  const keys = [[0, base], [0.5, crouch, 'smooth'], [0.64, spring, 'in'], [0.8, air, 'out'], [1.02, air, 'lin'], [1.1, land, 'in'], [1.3, land, 'lin'], [1.6, base, 'smooth']];
  const p = new P(); p.s = timeline(keys, t);
  // the hop: the whole body rises 1.1 m (ballistic) between take-off at 0.64 and the landing at 1.1
  const u = clamp((t - 0.64) / (1.1 - 0.64), 0, 1), h = 4 * u * (1 - u) * 1.1;
  p.root(0, h, 0);
  const k = Math.exp(-(t - 1.1) * 8) * (t > 1.1 ? 1 : 0);
  p.r('spine3', -5 * k * Math.cos((t - 1.1) * 36), 0, 0);
  p.wave(0.25, 5, 0.5 * t, 1.5).cloth(10 * k * Math.cos((t - 1.1) * 28) - 6 * (u > 0 && u < 1 ? 1 : 0), 0);
  return p.s;
}

function hurtPose(t) {
  const base = stand().s;
  const flinch = (() => { const p = stand(); p.torso(-14, 8, 4).look(-16, 14, 6, 14); p.hips(0.1, -0.05, -0.3);
    p.lr((s, sg) => { p.arm(s, sg, [0.75, -0.5, 0.0], [0.6, -0.2, 0.7], 40); p.pinc(s, sg, 'lo', [0.9, 0.2, -0.4], [0.95, 0.15, -0.1], [0.4, 0.0, 0.9], 40); p.pinc(s, sg, 'hi', [0.7, 0.6, -0.4], [0.85, 0.45, -0.1], [0.3, 0.1, 0.95], 40); });
    return p.s; })();
  const p = new P(); p.s = timeline([[0, base], [0.1, flinch, 'snap'], [0.2, flinch, 'lin'], [0.5, base, 'smooth']], t);
  p.cloth(8 * Math.sin(t * 20) * (1 - t / 0.5), 0).wave(0.3 * Math.sin(Math.PI * t / 0.5), 5, 0.8 * t, 1.5);
  return p.s;
}

function deathPose(t) {
  const base = stand().s;
  const stagger = (() => { const p = stand(); p.torso(-18, 10, 5).look(-18, 18, 8, 22); p.hips(0, -0.05, -0.6);
    p.lr((s, sg) => { p.arm(s, sg, [0.8, 0.3, 0.1], [0.8, 0.4, 0.3], 20); p.pinc(s, sg, 'lo', [0.9, 0.3, -0.4], [0.95, 0.35, -0.05], [0.4, 0.2, 0.9], 48); p.pinc(s, sg, 'hi', [0.75, 0.65, -0.3], [0.85, 0.55, 0.0], [0.3, 0.3, 0.9], 48); });
    return p.s; })();
  const slump = (() => { const p = stand(); p.torso(12, 6, 6).look(30, 14, 12, 8); p.hips(0, -0.5, -0.25);
    p.lr((s, sg) => { p.arm(s, sg, [0.55, -0.8, 0.2], [0.4, -0.85, 0.3], 40); p.pinc(s, sg, 'lo', [0.95, -0.3, -0.1], [0.95, -0.45, 0.0], [0.4, -0.8, 0.4], 18); p.pinc(s, sg, 'hi', [0.9, 0.1, -0.2], [0.95, -0.35, 0.0], [0.4, -0.85, 0.35], 18); });
    p.tailAim([0, -0.25, -1], [0, -0.08, -1]); return p.s; })();
  const topple = (() => { const p = stand(); p.torso(68, 6, 4).look(30, 14, 12, 8); p.hips(0, -1.25, 0.4);
    p.lr((s, sg) => { p.arm(s, sg, [0.7, -0.7, 0.4], [0.8, -0.55, 0.3], 30); p.pinc(s, sg, 'lo', [1, -0.15, 0.15], [1, -0.3, 0.2], [0.5, -0.8, 0.3], 24); p.pinc(s, sg, 'hi', [1, 0.05, 0.1], [1, -0.3, 0.2], [0.5, -0.8, 0.3], 24); });
    p.tailAim([0, -0.05, -1], [0, 0, -1], [0, 0, -1]); return p.s; })();
  const down = (() => { const p = stand(); p.torso(74, 8, 3).look(24, 16, 14, 14); p.hips(0, -1.35, 0.45);
    p.lr((s, sg) => { p.arm(s, sg, [0.85, -0.5, 0.3], [0.9, -0.4, 0.2], 20); p.pinc(s, sg, 'lo', [1, -0.15, 0.1], [1, -0.4, 0.2], [0.6, -0.75, 0.2], 40); p.pinc(s, sg, 'hi', [1, -0.05, 0.05], [1, -0.4, 0.2], [0.6, -0.75, 0.2], 40); });
    p.tailAim([0, -0.02, -1], [0, 0, -1], [0, 0, -1]); return p.s; })();
  const keys = [[0, base], [0.25, base, 'lin'], [0.8, stagger, 'out'], [1.1, stagger, 'lin'], [1.6, slump, 'smooth'], [1.95, topple, 'in'], [2.25, down, 'out'], [3.0, down, 'smooth']];
  const p = new P(); p.s = timeline(keys, t);
  const k = Math.exp(-(t - 1.95) * 7) * (t > 1.95 ? 1 : 0);
  p.r('spine3', -3 * k * Math.cos((t - 1.95) * 30), 0, 0);
  p.wave(0.3 * (1 - sm((t - 2.4) / 0.6)) * sm(t / 0.5), 5, 0.5 * t, 1.5);
  p.cloth(6 * k * Math.cos((t - 1.95) * 24), 0);
  return p.s;
}

export const POSES = { buried: buriedPose, emerge: emergePose, idle: idlePose, walk: (t) => walkPose(t, false), run: (t) => walkPose(t, true), grab: grabPose, slam: slamPose, swipe: swipePose, chest_pound: chestPoundPose, leap: leapPose, hurt: hurtPose, death: deathPose };
export const CLIP_NAMES = Object.keys(CLIPS);
/** The pose spec of a clip at time t (seconds). */
export const clipPose = (name, t) => POSES[name](t);

// ───────── baking ─────────
const quatKey = (q, prev) => { if (prev && q.x * prev[0] + q.y * prev[1] + q.z * prev[2] + q.w * prev[3] < 0) q = new THREE.Quaternion(-q.x, -q.y, -q.z, -q.w); return q; };
/**
 * Bake every clip into glTF animations on the skeleton nodes (node index = joint index + 1, as build-gorilla-boss.mjs lays them out): a rotation
 * track per bone that moves in any clip (all clips carry the same tracks) plus the hips' and the root's translation. Loops are closed (last key =
 * first). Returns [{ name, frames, duration }].
 */
export function addClips(j, b) {
  const f32 = Math.fround, out = [];
  // pass 1: solve every frame
  const solved = {};
  const moving = new Set();
  const ident = new THREE.Quaternion();
  for (const [name, spec] of Object.entries(CLIPS)) {
    const frames = Math.round(spec.duration * spec.fps);
    const sols = [];
    for (let f = 0; f <= frames; f++) {
      const t = f / spec.fps;
      sols.push(solve(clipPose(name, spec.loop && f === frames ? 0 : t)));
    }
    solved[name] = sols;
    for (const s of sols) s.local.forEach((q, i) => { if (Math.abs(q.w) < 0.99999) moving.add(i); });
  }
  const bones = [...moving].sort((a, c) => a - c);
  for (const [name, spec] of Object.entries(CLIPS)) {
    const frames = Math.round(spec.duration * spec.fps), sols = solved[name];
    const times = new Float32Array(frames + 1); for (let f = 0; f <= frames; f++) times[f] = f32(f / spec.fps);
    const tIn = b.add(times, 'SCALAR', 5126, { min: [0], max: [times[frames]] });
    const samplers = [], channels = [];
    for (const i of bones) {
      const o = new Float32Array((frames + 1) * 4); let prev = null;
      for (let f = 0; f <= frames; f++) { const q = quatKey(sols[f].local[i], prev); prev = [q.x, q.y, q.z, q.w]; o.set(prev.map(f32), f * 4); }
      samplers.push({ input: tIn, output: b.add(o, 'VEC4', 5126), interpolation: 'LINEAR' });
      channels.push({ sampler: samplers.length - 1, target: { node: i + 1, path: 'rotation' } });
    }
    for (const [bone, key] of [['hips', 'hips'], ['root', 'root']]) {
      const i = indexOf(bone), tr = new Float32Array((frames + 1) * 3), base = j.nodes[i + 1].translation;
      for (let f = 0; f <= frames; f++) {
        const sol = sols[f];
        if (bone === 'hips') { const h = JOINTS[i].p, par = JOINTS[JOINTS[i].parent].p; tr.set([f32(h[0] - par[0] + (sol.hipsOfs?.[0] ?? 0)), 0, 0], f * 3); }
      }
      void tr; void base; void key;
    }
    // translation tracks: hips and root offsets from the specs
    for (const bone of ['hips', 'root']) {
      const i = indexOf(bone), base = j.nodes[i + 1].translation, tr = new Float32Array((frames + 1) * 3);
      for (let f = 0; f <= frames; f++) {
        const spec2 = clipPose(name, spec.loop && f === frames ? 0 : f / spec.fps), ofs = spec2[bone] ?? [0, 0, 0];
        tr.set([f32(base[0] + ofs[0]), f32(base[1] + ofs[1]), f32(base[2] + ofs[2])], f * 3);
      }
      samplers.push({ input: tIn, output: b.add(tr, 'VEC3', 5126), interpolation: 'LINEAR' });
      channels.push({ sampler: samplers.length - 1, target: { node: i + 1, path: 'translation' } });
    }
    j.animations.push({ name, samplers, channels });
    out.push({ name, frames: frames + 1, duration: spec.duration });
  }
  return out;
}
export { NAMES, BLADE_AXIS };

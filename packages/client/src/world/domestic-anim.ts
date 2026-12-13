// Domestic animals: the quadruped animator (dogs and rats). Pure (no three.js): it turns "go this fast, face that way" into a body
// that accelerates, decelerates, banks into turns and nods under braking, plus the four footfalls (domestic-gait.ts) and the
// idle life of an animal that has stopped (breathing, tail wag, ear flick, head turn, sniffing, sitting; a rat grooms and rears
// up on its hind legs). The rig (domestic-rig.ts) only reads the `Pose` this produces.
//
// Conventions: heading `yaw` = direction of travel (forward is (sin yaw, cos yaw) in world x, z), turning left increases yaw.
import { FL, FR, HL, HR, QuadGait, Spring, approach, type BodyKin, type QuadSpec } from './domestic-gait';

export type Kind = 'dog' | 'rat';
export type IdleAct = 'stand' | 'sit' | 'sniff' | 'look' | 'yawn' | 'scratch' | 'groom' | 'rear' | 'freeze';

export interface Pose {
  /** Body origin on the ground (x, z world; y = ground under the body, smoothed), heading, pitch (+ = nose up) and roll (+ = lean right). */
  x: number; y: number; z: number; yaw: number; pitch: number; roll: number;
  /** The four paw contact points in the world (x, z, height of the ground under the paw, lift above it). */
  paws: { x: number; z: number; ground: number; lift: number }[];
  /** Spine flexion (rad, + = arched), vertical bob (m). */
  flex: number; bob: number;
  /** Head: yaw (+ = left), pitch (+ = down), side-to-side/nodding bob phases. */
  headYaw: number; headPitch: number; headBob: number;
  /** Tail: swish angle (rad, left/right), lift (rad), and the swish phase for chained bones. */
  tailSwish: number; tailLift: number; tailPhase: number;
  /** Jaw opening (rad), ears (back rad, flick rad), breathing -1..1. */
  jaw: number; earBack: number; earFlick: number; breathe: number;
  /** 0..1 amounts: sitting (dog), reared up on the hind legs (rat), scratching (dog). */
  sit: number; rear: number; scratch: number;
  speed: number; gait: string; act: IdleAct;
}

export interface Command {
  /** Wanted speed (m/s) and wanted heading (rad). The animator accelerates and turns toward them within the animal's limits. */
  speed: number; heading: number;
  /** What to do while stopped ('auto' picks idle variety). */
  idle?: 'auto' | 'sit' | 'stand' | 'freeze' | 'rear';
  /** Held while true: look at this world point (a dog glancing at its owner). */
  lookAt?: { x: number; z: number } | null;
}

interface Limits { accel: number; decel: number; yawRate: number; latAccel: number; stopTurn: number }
const LIMITS: Record<Kind, Limits> = {
  dog: { accel: 3.2, decel: 6, yawRate: 7, latAccel: 9, stopTurn: 4.5 },
  rat: { accel: 6, decel: 12, yawRate: 14, latAccel: 5, stopTurn: 9 },
};

/** Deterministic little random generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

export class QuadAnimator {
  readonly gait: QuadGait;
  x: number; z: number; yaw: number; speed = 0;
  act: IdleAct = 'stand';
  private readonly lim: Limits;
  private readonly rand: () => number;
  private t = 0;
  private yawRate = 0;
  private accelNow = 0;
  // springs
  private readonly pitchS = new Spring(2.4, 0.42);
  private readonly rollS = new Spring(3, 0.6);
  private readonly yS = new Spring(7, 1);
  private readonly earS = new Spring(5, 0.3);
  private readonly tailS = new Spring(4, 0.5);
  private readonly headYawS = new Spring(5, 0.8);
  private readonly headPitchS = new Spring(5, 0.8);
  private readonly sitS = new Spring(2.2, 0.9);
  private readonly rearS = new Spring(2.6, 0.75);
  private readonly scratchS = new Spring(5, 0.9);
  private readonly breatheS = new Spring(3, 1);
  // idle state
  private actLeft = 0;
  private standTime = 0;
  private lookYaw = 0; private lookPitch = 0;
  private panting = 0;
  private tailPhase = 0;
  private lastGround = 0;
  private yInit = false;
  private idlePref: 'auto' | 'sit' | 'stand' | 'freeze' | 'rear' = 'auto';

  constructor(readonly kind: Kind, readonly spec: QuadSpec, private readonly ground: (x: number, z: number) => number, x: number, z: number, yaw: number, seed: number) {
    this.x = x; this.z = z; this.yaw = yaw;
    this.lim = LIMITS[kind];
    this.rand = rng(seed ^ 0x9e3779b9);
    this.gait = new QuadGait(spec, { x, z, yaw });
    this.t = this.rand() * 10;
    this.actLeft = 1 + this.rand() * 3;
  }

  get moving(): boolean { return this.speed > this.spec.stopSpeed; }
  /** Stopped, all four feet down, in a standing pose (or sitting): safe to do an idle action. */
  get settled(): boolean { return !this.moving && this.gait.standing; }

  /** Put the body back at a place it was a moment ago (a blocked step): no motion, feet stay where they are. */
  setPosition(x: number, z: number): void { this.x = x; this.z = z; this.speed = 0; }

  /** Place the animal (spawn): feet at home, no motion. */
  teleport(x: number, z: number, yaw: number): void {
    this.x = x; this.z = z; this.yaw = yaw; this.speed = 0; this.yawRate = 0;
    this.gait.placeAtHome({ x, z, yaw }); this.yInit = false;
    this.pitchS.reset(); this.rollS.reset();
  }

  update(dt: number, cmd: Command): Pose {
    dt = Math.min(dt, 0.1);
    if (dt <= 0) return this.pose(0);
    this.t += dt;
    this.idlePref = cmd.idle ?? 'auto';
    const lim = this.lim;
    // --- speed: accelerate / decelerate, no jumps. A big turn slows the animal first (it brakes into a corner).
    const err = Math.abs(wrap(cmd.heading - this.yaw));
    let want = clamp(cmd.speed, 0, this.spec.maxSpeed);
    if (want > 0 && err > 0.9) want = Math.min(want, this.kind === 'dog' ? 1.2 : 0.5);
    const prev = this.speed;
    this.speed = approach(this.speed, want, lim.accel, lim.decel, dt);
    this.accelNow = (this.speed - prev) / dt;
    // --- turning: limited yaw rate, and a lateral acceleration limit (a wide arc at speed)
    const maxRate = this.speed < 0.3 ? lim.stopTurn : Math.min(lim.yawRate, lim.latAccel / Math.max(this.speed, 0.5));
    const wantRate = clamp(wrap(cmd.heading - this.yaw) * 6, -maxRate, maxRate);
    this.yawRate += clamp(wantRate - this.yawRate, -30 * dt, 30 * dt);
    if (want === 0 && this.speed === 0 && err < 0.02) this.yawRate = 0;
    this.yaw = wrap(this.yaw + this.yawRate * dt);
    // --- move
    this.x += Math.sin(this.yaw) * this.speed * dt;
    this.z += Math.cos(this.yaw) * this.speed * dt;
    const body: BodyKin = { x: this.x, z: this.z, yaw: this.yaw };
    // sitting / rearing: the feet stay put while the body changes; the gait settles first
    this.gait.step(dt, body, this.speed);
    this.updateIdle(dt, cmd);
    return this.pose(dt);
  }

  private updateIdle(dt: number, cmd: Command): void {
    const settled = this.settled;
    if (!settled) {
      this.standTime = 0; this.act = 'stand';
      this.panting = Math.min(1, this.panting + dt * (this.speed > 2.5 ? 0.5 : 0.1));
      this.lookYaw *= Math.exp(-dt * 3); this.lookPitch *= Math.exp(-dt * 3);
      return;
    }
    this.panting = Math.max(0, this.panting - dt * 0.12);
    this.standTime += dt;
    this.actLeft -= dt;
    if (this.idlePref === 'sit' && this.kind === 'dog') { this.act = 'sit'; return; }
    if (this.idlePref === 'freeze') { this.act = 'freeze'; return; }
    if (this.idlePref === 'rear' && this.kind === 'rat') { this.act = 'rear'; return; }
    if (this.idlePref === 'stand') { if (this.act === 'sit' || this.act === 'rear' || this.act === 'scratch') this.act = 'stand'; }
    if (this.actLeft <= 0) {
      const r = this.rand();
      const wasSitting = this.act === 'sit' || this.act === 'scratch';
      if (this.kind === 'dog') {
        if (this.idlePref === 'auto' && (wasSitting || (this.standTime > 12 && r < 0.45))) {
          // from sitting: scratch, look, yawn, or get up
          const q = this.rand();
          if (wasSitting) { if (q < 0.25) { this.act = 'scratch'; this.actLeft = 2.2 + this.rand() * 1.5; } else if (q < 0.5) { this.act = 'sit'; this.actLeft = 3 + this.rand() * 4; this.lookYaw = (this.rand() - 0.5) * 1.2; } else if (q < 0.65) { this.act = 'yawn'; this.actLeft = 2; } else if (q < 0.8) { this.act = 'stand'; this.actLeft = 2 + this.rand() * 3; this.standTime = 0; } else { this.act = 'sit'; this.actLeft = 4 + this.rand() * 5; } }
          else { this.act = 'sit'; this.actLeft = 4 + this.rand() * 5; }
        } else if (r < 0.3) { this.act = 'look'; this.actLeft = 2 + this.rand() * 2; this.lookYaw = (this.rand() - 0.5) * 1.6; this.lookPitch = (this.rand() - 0.5) * 0.3; }
        else if (r < 0.55) { this.act = 'sniff'; this.actLeft = 2.5 + this.rand() * 2; this.lookYaw = (this.rand() - 0.5) * 0.8; }
        else if (r < 0.65) { this.act = 'yawn'; this.actLeft = 2; }
        else { this.act = 'stand'; this.actLeft = 2 + this.rand() * 3; }
      } else {
        // a rat: sniff, freeze, groom, rear up on its hind legs, or just stand
        if (r < 0.3) { this.act = 'sniff'; this.actLeft = 1.2 + this.rand() * 1.5; }
        else if (r < 0.5) { this.act = 'rear'; this.actLeft = 2 + this.rand() * 2.5; this.lookYaw = (this.rand() - 0.5) * 1; }
        else if (r < 0.68) { this.act = 'groom'; this.actLeft = 1.6 + this.rand() * 1.4; }
        else if (r < 0.85) { this.act = 'freeze'; this.actLeft = 0.8 + this.rand() * 1.5; }
        else { this.act = 'stand'; this.actLeft = 0.8 + this.rand() * 1.2; this.lookYaw = (this.rand() - 0.5) * 1.2; }
      }
    }
    // glance at a target (the owner) when standing
    if (cmd.lookAt && (this.act === 'stand' || this.act === 'look' || this.act === 'sit')) {
      const want = wrap(Math.atan2(cmd.lookAt.x - this.x, cmd.lookAt.z - this.z) - this.yaw);
      this.lookYaw = clamp(want, -1.1, 1.1); this.lookPitch = 0.05;
    }
  }

  private pose(dt: number): Pose {
    const gait = this.gait, spec = this.spec;
    const body: BodyKin = { x: this.x, z: this.z, yaw: this.yaw };
    const paws = gait.feet.map(f => ({ x: f.x, z: f.z, ground: this.ground(f.x, f.z), lift: f.lift }));
    // body height and tilt from the four contacts
    const gF = (paws[FL]!.ground + paws[FR]!.ground) / 2, gH = (paws[HL]!.ground + paws[HR]!.ground) / 2;
    const gL = (paws[FL]!.ground + paws[HL]!.ground) / 2, gR = (paws[FR]!.ground + paws[HR]!.ground) / 2;
    const wheel = spec.homes[FL].x - spec.homes[HL].x, track = (spec.homes[HL].z - spec.homes[HR].z) / 2 * 2;
    const slopePitch = Math.atan2(gF - gH, wheel);
    const slopeRoll = Math.atan2(gR - gL, Math.max(0.05, track));
    const rawY = (gF + gH) / 2;
    if (!this.yInit) { this.yS.reset(rawY); this.yInit = true; }
    const y = dt > 0 ? this.yS.step(rawY, dt) : this.yS.pos;
    this.lastGround = rawY;
    // braking nods the nose down, acceleration lifts it; turning leans into the corner
    const dyn = clamp(this.accelNow * 0.012, -0.1, 0.1);
    const pitch = (dt > 0 ? this.pitchS.step(dyn, dt) : this.pitchS.pos) + slopePitch * 0.9;
    const lean = clamp((this.yawRate * this.speed) / 9.8 * 0.6, -0.35, 0.35);
    const roll = -(dt > 0 ? this.rollS.step(lean, dt) : this.rollS.pos) - slopeRoll * 0.8;
    // idle amounts
    const sitT = this.act === 'sit' || this.act === 'scratch' ? 1 : 0;
    const rearT = this.act === 'rear' ? 1 : this.act === 'groom' ? 0.65 : 0;
    const scratchT = this.act === 'scratch' ? 1 : 0;
    const sit = dt > 0 ? this.sitS.step(sitT, dt) : this.sitS.pos;
    const rear = dt > 0 ? this.rearS.step(rearT, dt) : this.rearS.pos;
    const scratch = dt > 0 ? this.scratchS.step(scratchT, dt) : this.scratchS.pos;
    // head
    const moving = this.moving;
    const sniffing = this.act === 'sniff';
    let headYawT = moving ? 0 : this.lookYaw, headPitchT = moving ? 0 : this.lookPitch;
    if (sniffing) { headPitchT = this.kind === 'dog' ? 0.55 : 0.2; headYawT += Math.sin(this.t * (this.kind === 'dog' ? 2.2 : 5)) * 0.35; }
    if (this.act === 'yawn') headPitchT = -0.25;
    if (this.act === 'scratch') { headPitchT = 0.3; headYawT = 0.4 + Math.sin(this.t * 14) * 0.05; }
    if (this.act === 'groom') headPitchT = 0.55 + Math.sin(this.t * 9) * 0.1;
    const headYaw = dt > 0 ? this.headYawS.step(headYawT, dt) : this.headYawS.pos;
    const headPitch = dt > 0 ? this.headPitchS.step(headPitchT, dt) : this.headPitchS.pos;
    // tail
    const run = clamp(this.speed / (this.kind === 'dog' ? 5 : 1.6), 0, 1);
    const wagFreq = this.kind === 'dog' ? 3.2 + run * 2.5 : 3;
    this.tailPhase += dt * wagFreq * Math.PI * 2;
    const wagAmp = this.kind === 'dog' ? (moving ? 0.28 : this.act === 'sit' || this.act === 'stand' ? 0.2 : 0.1) : (moving ? 0.35 : 0.2);
    const turnSway = clamp(-this.yawRate * 0.05, -0.25, 0.25);
    const tailSwish = (dt > 0 ? this.tailS.step(turnSway, dt) : this.tailS.pos) + Math.sin(this.tailPhase) * wagAmp * (this.act === 'freeze' ? 0.1 : 1);
    const tailLift = this.kind === 'dog' ? (moving ? 0.25 + run * 0.1 : 0.12) : 0.35 + run * 0.15;
    // jaw (panting after a run, yawning), ears
    let jaw = this.panting * (0.1 + 0.06 * Math.sin(this.t * 14));
    if (this.act === 'yawn') jaw = 0.35 * Math.sin(Math.min(1, (this.t % 2) / 2) * Math.PI);
    const earBackT = clamp(this.speed / 6, 0, 1) * 0.5 + (this.act === 'sit' ? 0 : 0) - clamp(this.accelNow * 0.03, -0.3, 0.3);
    const earBack = dt > 0 ? this.earS.step(earBackT, dt) : this.earS.pos;
    const flickAt = Math.sin(this.t * 0.9) * Math.sin(this.t * 1.7 + 1);
    const earFlick = flickAt > 0.93 ? Math.sin(this.t * 60) * 0.3 : 0;
    const breathe = dt > 0 ? this.breatheS.step(Math.sin(this.t * (this.kind === 'dog' ? (this.panting > 0.2 ? 6.5 : 1.7) : 5)), dt) : 0;
    void body;
    return {
      x: this.x, y, z: this.z, yaw: this.yaw, pitch, roll, paws,
      flex: gait.flex, bob: gait.bob, headYaw, headPitch, headBob: Math.sin(gait.phase * Math.PI * 2 * 2) * (moving ? 0.5 : 0),
      tailSwish, tailLift, tailPhase: this.tailPhase, jaw, earBack, earFlick, breathe,
      sit, rear, scratch, speed: this.speed, gait: gait.gait, act: this.act,
    };
  }
}

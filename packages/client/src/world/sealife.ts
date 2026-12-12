// Sea life renderer: draws the deterministic creatures from shared creaturesNear() / surfaceCreatures() as animated models
// (fish-models.ts): reef fish and angelfish as steering schools (fish-school.ts), jellyfish, turtle, manta ray, octopus,
// dolphin and reef shark. Bodies swim in the vertex shader (fish-material.ts: travelling body wave, fin flutter, wing beat,
// flipper strokes, bell pulse) with tail-beat frequency tied to speed; turns bank and pitch the body. Geometry is shared per
// species, one small material per drawn creature, the number drawn is capped per quality.
import * as THREE from 'three';
import { SPECIES, type Creature, type SpeciesId } from '@ahoy/shared';
import type { Quality } from '../state/store';
import { buildFishGeometry, buildJellyGeometry, buildMantaGeometry, buildOctopusGeometry, buildTurtleGeometry } from './fish-models';
import { makeSchool, schoolSpeed, schoolStep, type SchoolFish } from './fish-school';
import { swimMaterial, type SwimMaterial } from './fish-material';
import { disposeFishTextures } from './fish-textures';
import { fishGeometry } from './fish';
import { dolphinGeometry } from './marine-geometry';

/** Most creatures drawn at once. */
export const CREATURE_CAP: Record<Quality, number> = { low: 64, medium: 64, high: 64 }; // Same on every quality level: graphics quality only changes how things are drawn, never what is in the world (fairness).
const SCHOOL = { reef_fish: 7, angelfish: 5 } as const;
const TAU = Math.PI * 2;

function hashId(id: string): number { let h = 2166136261; for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; }

/** Per-frame motion context derived from how the creature moved since the last frame. */
export interface MotionCtx {
  dt: number;
  /** Smoothed ground speed (m/s) and turn rate (rad/s, positive = turning toward +X). */
  speed: number; turn: number;
  heading: number;
  /** Creature position and the observer (diver / swimmer / camera focus), world xz. */
  pos: { x: number; z: number }; from: { x: number; z: number };
}
interface Pose { roll?: number; pitch?: number; /** 0..1: rise toward the surface (turtles breathing). */ surface?: number; dy?: number }
interface Built {
  root: THREE.Group;
  animate(t: number, seed: number, ctx: MotionCtx): Pose | void;
  /** Schools place their own fish; SeaLife then leaves the root un-rotated. */
  selfOriented?: boolean;
  dispose(): void;
}

const timeUniform = { value: 0 };
const geoCache = new Map<string, THREE.BufferGeometry>();
function geo(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let g = geoCache.get(key);
  if (!g) { g = make(); geoCache.set(key, g); }
  return g;
}
const speciesGeo = (sp: SpeciesId): THREE.BufferGeometry => geo(sp, () => {
  const c = SPECIES[sp].color;
  switch (sp) {
    case 'reef_fish': return buildFishGeometry('reef', c);
    case 'angelfish': return buildFishGeometry('angel', c);
    case 'jellyfish': return buildJellyGeometry(c);
    case 'turtle': return buildTurtleGeometry(c);
    case 'manta_ray': return buildMantaGeometry(c);
    case 'octopus': return buildOctopusGeometry(c);
    case 'dolphin': return dolphinGeometry();
    case 'reef_shark': return fishGeometry('shark');
  }
});

const smooth01 = (x: number): number => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
const bank = (turn: number, k: number, max: number): number => Math.max(-max, Math.min(max, -turn * k));

function hash1(n: number): number { const s = Math.sin(n * 12.9898) * 43758.5453; return s - Math.floor(s); }

/** One creature: a single skinned-in-the-shader mesh. `beat(speed)` gives tail/wing frequency (Hz) and amplitude. */
function single(sp: SpeciesId, scale: number, beat: (speed: number) => [number, number], pose?: (t: number, seed: number, ctx: MotionCtx) => Pose | void): Built {
  const root = new THREE.Group();
  const sm: SwimMaterial = swimMaterial(sp, timeUniform);
  const mesh = new THREE.Mesh(speciesGeo(sp), sm.material);
  mesh.frustumCulled = false;
  root.add(mesh);
  root.scale.setScalar(scale);
  let phase = 0;
  return {
    root,
    animate(t, seed, ctx) {
      const [hz, amp] = beat(ctx.speed);
      phase += TAU * hz * ctx.dt;
      sm.uniforms.uPhase.value = phase + seed * 40;
      sm.uniforms.uAmp.value = amp;
      return pose?.(t, seed, ctx);
    },
    dispose() { root.removeFromParent(); sm.material.dispose(); },
  };
}

function buildSchool(sp: 'reef_fish' | 'angelfish', seed: number): Built {
  const n = SCHOOL[sp], angel = sp === 'angelfish';
  const root = new THREE.Group();
  const sm = swimMaterial(sp, timeUniform);
  const mesh = new THREE.InstancedMesh(speciesGeo(sp), sm.material, n);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  root.add(mesh);
  const leash = angel ? 1.8 : 1.6, yRange = angel ? 0.7 : 0.55;
  const fish: SchoolFish[] = makeSchool(n, seed, leash);
  const yaw = new Float32Array(n);
  for (let i = 0; i < n; i++) yaw[i] = Math.atan2(fish[i].vx, fish[i].vz);
  const size = (angel ? 0.8 : 0.62);
  const dummy = new THREE.Object3D();
  dummy.rotation.order = 'YXZ';
  let phase = 0;
  const write = (dt: number): void => {
    for (let i = 0; i < n; i++) {
      const f = fish[i], hs = Math.hypot(f.vx, f.vz);
      const y = hs > 0.02 ? Math.atan2(f.vx, f.vz) : yaw[i];
      let dy = y - yaw[i]; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      const turn = dt > 0 ? dy / dt : 0;
      yaw[i] = y;
      const nibTilt = f.nib > 0 ? 0.6 * smooth01(Math.min(1, f.nib)) : 0;
      dummy.position.set(f.x, f.y, f.z);
      dummy.rotation.set(Math.atan2(-f.vy, Math.max(hs, 0.05)) * 0.8 + nibTilt, y, bank(turn, 0.18, 0.5));
      dummy.scale.setScalar(size * (0.85 + 0.3 * hash1(seed * 31 + i)));
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  write(0);
  return {
    root,
    selfOriented: true,
    animate(t, seed2, ctx) {
      const near = Math.hypot(ctx.from.x - ctx.pos.x, ctx.from.z - ctx.pos.z);
      schoolStep(fish, ctx.dt, {
        leash, yRange, cruise: angel ? 0.5 : 0.8, maxSpeed: angel ? 1.4 : 2.2, heading: ctx.heading, t: t + seed2 * 50,
        predator: near < 9 ? { x: ctx.from.x - ctx.pos.x, z: ctx.from.z - ctx.pos.z, radius: angel ? 3.2 : 4.5 } : null,
        nibble: angel,
      });
      const sp2 = schoolSpeed(fish);
      let flash = 0;
      for (const f of fish) flash = Math.max(flash, f.flash);
      phase += TAU * (1.4 + 2.4 * sp2) * ctx.dt;
      sm.uniforms.uPhase.value = phase + seed2 * 40;
      sm.uniforms.uAmp.value = 0.7 + 0.12 * sp2 + flash * 0.4;
      sm.uniforms.uFlash.value = flash;
      write(ctx.dt);
    },
    dispose() { root.removeFromParent(); mesh.dispose(); sm.material.dispose(); },
  };
}

function build(sp: SpeciesId, seed: number): Built {
  switch (sp) {
    case 'reef_fish':
    case 'angelfish': return buildSchool(sp, seed);
    case 'jellyfish': // Pulses at ~0.5 Hz and bobs with each stroke, drifting with the current.
      return single(sp, 1, () => [0.5, 1], (t, s) => ({ dy: Math.sin(t * TAU * 0.5 + s * 40) * 0.05 + Math.sin(t * 0.13 + s * 9) * 0.25 }));
    case 'turtle': // Paddles, and periodically rises to breathe.
      return single(sp, 1.15, sp2 => [0.25 + 0.25 * sp2, 0.6 + 0.2 * Math.min(1.5, sp2)], (t, s) => {
        const cycle = 55 + hash1(s * 7.7) * 40, local = (t + s * 300) % cycle, k = local - (cycle - 16);
        const surface = k < 0 ? 0 : k < 4 ? smooth01(k / 4) : k < 9 ? 1 : k < 16 ? 1 - smooth01((k - 9) / 7) : 0;
        return { surface, pitch: -0.25 * (k > 0 && k < 4 ? 1 : 0) + 0.2 * (k > 9 && k < 16 ? 1 : 0), roll: Math.sin(t * 0.7 + s * 9) * 0.05 };
      });
    case 'manta_ray': // Slow wingbeat glide with the odd barrel roll.
      return single(sp, 1.25, sp2 => [0.28 + 0.1 * sp2, 0.9], (t, s, ctx) => {
        const cycle = 45 + hash1(s * 5.3) * 30, local = (t + s * 200) % cycle;
        const barrel = local < 3.5 ? TAU * smooth01(local / 3.5) : 0;
        return { roll: barrel + Math.sin(t * 0.5 + s * 3) * 0.07 + bank(ctx.turn, 0.9, 0.5), dy: Math.sin(t * 0.28 + s * 6) * 0.3 };
      });
    case 'octopus': return single(sp, 1, () => [0.35, 1]);
    case 'dolphin': return single(sp, 1.1, sp2 => [0.9 + 0.9 * sp2, 0.8 + 0.2 * Math.min(2, sp2)]);
    case 'reef_shark': return single(sp, 0.6, sp2 => [0.4 + 0.7 * sp2, 0.55 + 0.35 * Math.min(2, sp2)]);
  }
}

interface View {
  built: Built; seed: number; seen: number;
  lastT: number; lastX: number; lastZ: number; lastD: number; lastH: number;
  speed: number; turn: number; vy: number;
}

export class SeaLife {
  readonly group = new THREE.Group();
  private views = new Map<string, View>();
  private frame = 0;
  cap = CREATURE_CAP.medium;

  constructor(scene: THREE.Scene) { this.group.visible = false; scene.add(this.group); }

  setQuality(q: Quality): void { this.cap = CREATURE_CAP[q]; }

  /** Show `list` (already filtered to the creatures worth drawing) at time `t` (seconds). `from` sorts by distance. */
  update(list: Creature[], t: number, from: { x: number; z: number }, surfaceY?: (x: number, z: number) => number): void {
    this.frame++;
    timeUniform.value = t;
    const sorted = list.length > this.cap
      ? [...list].sort((a, b) => Math.hypot(a.x - from.x, a.z - from.z) - Math.hypot(b.x - from.x, b.z - from.z)).slice(0, this.cap)
      : list;
    for (const c of sorted) {
      let v = this.views.get(c.id);
      if (!v) {
        const seed = hashId(c.id), built = build(c.species, seed);
        built.root.traverse(o => { o.userData.skipAutoShadow = true; });
        built.root.rotation.order = 'YXZ';
        this.group.add(built.root);
        v = { built, seed, seen: 0, lastT: NaN, lastX: c.x, lastZ: c.z, lastD: c.depth, lastH: c.heading, speed: 0, turn: 0, vy: 0 };
        this.views.set(c.id, v);
      }
      v.seen = this.frame;
      // Motion from the finite difference of the (deterministic) creature track; teleports and stalls are ignored.
      let dt = Number.isFinite(v.lastT) ? t - v.lastT : 0;
      if (dt < 0 || dt > 0.5) dt = 0;
      if (dt > 0) {
        const k = Math.min(1, dt * 4);
        const sp = Math.min(8, Math.hypot(c.x - v.lastX, c.z - v.lastZ) / dt);
        const dh = Math.atan2(Math.sin(c.heading - v.lastH), Math.cos(c.heading - v.lastH));
        v.speed += (sp - v.speed) * k;
        v.turn += (Math.max(-2, Math.min(2, dh / dt)) - v.turn) * k;
        v.vy += (Math.max(-3, Math.min(3, (c.depth - v.lastD) / dt)) - v.vy) * k;
      }
      v.lastT = t; v.lastX = c.x; v.lastZ = c.z; v.lastD = c.depth; v.lastH = c.heading;
      const ctx: MotionCtx = { dt, speed: v.speed, turn: v.turn, heading: c.heading, pos: c, from };
      const pose = v.built.animate(t, v.seed, ctx) ?? {};
      let depth = c.depth;
      if (pose.surface) depth = depth * (1 - pose.surface) + Math.min(depth, 0.12) * pose.surface;
      const water = surfaceY ? surfaceY(c.x, c.z) : 0;
      v.built.root.position.set(c.x, water - depth + (pose.dy ?? 0), c.z);
      if (v.built.selfOriented) v.built.root.rotation.set(0, 0, 0);
      else {
        const pitch = Math.atan2(v.vy, Math.max(0.3, v.speed)) * 0.7 + (pose.pitch ?? 0);
        v.built.root.rotation.set(Math.max(-0.5, Math.min(0.5, pitch)) , c.heading, (pose.roll ?? 0) + (pose.roll === undefined ? bank(v.turn, 0.5, 0.45) : 0));
      }
    }
    for (const [id, v] of this.views) {
      if (v.seen === this.frame) continue;
      v.built.dispose();
      this.views.delete(id);
    }
  }

  setVisible(on: boolean): void { this.group.visible = on; }

  clear(): void {
    for (const v of this.views.values()) v.built.dispose();
    this.views.clear();
  }

  /** Release everything this instance drew, plus the shared geometry and textures (they rebuild lazily if reused). */
  dispose(): void {
    this.clear();
    this.group.removeFromParent();
    for (const g of geoCache.values()) g.dispose();
    geoCache.clear();
    disposeFishTextures();
  }

  get count(): number { return this.views.size; }
}

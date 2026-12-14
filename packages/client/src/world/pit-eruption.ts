// THE ERUPTION of the Mound: everything that moves at Saltwick's boss arena. A PitEruption lives inside the island extra
// (saltwick-pit-view.ts), listens for `isl_boss` messages about GORILLA_KING_ID through `feedPitMessage` (ONE hook line in
// world/index.ts) and turns them, through the PitState machine (pit-timeline.ts), into a ~7 s sequence:
//
//   0.0 s  intro telegraph: low rumble, glyphs flicker up, birds burst out of the trees, pebbles shake off the stones
//   1.0 s  HEAVE 1: the dome swells, the cracks start running, first dust ring, embers
//   2.4 s  HEAVE 2: the coil of the tail breaks the mound open (wedges of earth start to slide), orange light and clods
//   3.3 s  HEAVE 3: the pincers claw out: the biggest debris, the cracks reach the ring
//   4.8 s  HEAVE 4: the torso heaves up, the heap of earth round his waist, rolling dust
//   6.6 s  HEAVE 5: he stands and roars: shock ring, every glyph flares, the camera slams
//   7.2 s  risen: the mound is a broken crater, the cracks stay lit
//   defeat: a slow collapse of dust, the glyphs and cracks go dark, the smoke thins out, the pit calms
//
// The boss model is NOT drawn here (GorillaBossRig draws it); see pit-timeline.ts for how it plugs in (bossGroundOffset). This module
// exposes `pitEruptionState()` (phase, seconds, emerge 0..1) for the rig, and drives the shared camera shake (camera-shake.ts).
import * as THREE from 'three';
import { PIT_RING_R, saltwickPit, type IslandDef } from '@ahoy/shared';
import type { Quality } from '../state/store';
import type { IslandExtraCtx } from './island-extras';
import { ERUPT_SECONDS, HEAVES, PIT_TIERS, PitState, crackLayout, crackSpread, defeatShakeAt, emergeOf, moundSplit, moundSwell, shakeAt, type BossMsgLike, type PitTier } from './pit-timeline';
import { shakeFalloff, worldShake } from './camera-shake';
import { crackMaterial, pointsMaterial } from './pit-materials';
import { h01 } from './pit-geo';
import type { PitStatic } from './saltwick-pit-view';
import { radialTexture } from './saltwick-pit-view';
import { createPitAudio, type PitAudio } from './pit-audio';

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, v: number): number => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const ORANGE = new THREE.Color('#ff7a24');

// ───────── The message bus (one hook line in world/index.ts calls feedPitMessage) ─────────

const listeners = new Set<(m: BossMsgLike) => void>();
/** Feed every server message here; only `isl_boss` for the Mound King does anything. Cheap for everything else. */
export function feedPitMessage(m: unknown): void {
  const r = m as BossMsgLike | null;
  if (!r || r.t !== 'isl_boss') return;
  for (const l of listeners) l(r);
}

/** The same isl_boss stream for the boss's own view (gorrak-view.ts). Returns the unsubscribe. */
export function subscribePitMessages(cb: (m: BossMsgLike) => void): () => void { listeners.add(cb); return () => { listeners.delete(cb); }; }

let active: PitEruption | null = null;
/** For the boss rig: the phase, seconds into the eruption and how far out of the ground he is (0..1). Null before the pit is mounted. */
export function pitEruptionState(): { phase: 'buried' | 'erupting' | 'risen' | 'defeated'; t: number; emerge: number } | null {
  if (!active) return null;
  const p = active.state.phase;
  return { phase: p, t: active.state.t, emerge: p === 'buried' ? 0 : p === 'erupting' ? emergeOf(active.state.t) : 1 };
}

// ───────── A small pool of soft points ─────────

class Cloud {
  readonly mesh: THREE.Points; readonly mat: THREE.ShaderMaterial; private geo = new THREE.BufferGeometry();
  private pos: Float32Array; private vel: Float32Array; private age: Float32Array; private life: Float32Array; private s0: Float32Array; private s1: Float32Array; private a0: Float32Array;
  private drag: Float32Array; private grav: Float32Array;
  private aSize: Float32Array; private aAlpha: Float32Array; private aColor: Float32Array; private next = 0; private live = 0;
  constructor(readonly n: number, additive: boolean) {
    this.pos = new Float32Array(n * 3); this.vel = new Float32Array(n * 3); this.age = new Float32Array(n).fill(1e9); this.life = new Float32Array(n).fill(1);
    this.s0 = new Float32Array(n); this.s1 = new Float32Array(n); this.a0 = new Float32Array(n); this.drag = new Float32Array(n); this.grav = new Float32Array(n);
    this.aSize = new Float32Array(n); this.aAlpha = new Float32Array(n); this.aColor = new Float32Array(n * 3);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aSize', new THREE.BufferAttribute(this.aSize, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.aAlpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aColor', new THREE.BufferAttribute(this.aColor, 3).setUsage(THREE.DynamicDrawUsage));
    this.mat = pointsMaterial(additive);
    this.mesh = new THREE.Points(this.geo, this.mat); this.mesh.frustumCulled = false; this.mesh.userData.skipAutoShadow = true; this.mesh.renderOrder = 8;
  }
  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size0: number, size1: number, alpha: number, c: THREE.Color, drag = 0.6, grav = 0): void {
    if (this.n === 0) return;
    const i = this.next; this.next = (this.next + 1) % this.n;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z; this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.age[i] = 0; this.life[i] = life; this.s0[i] = size0; this.s1[i] = size1; this.a0[i] = alpha; this.drag[i] = drag; this.grav[i] = grav;
    this.aColor[i * 3] = c.r; this.aColor[i * 3 + 1] = c.g; this.aColor[i * 3 + 2] = c.b;
  }
  update(dt: number): void {
    let live = 0;
    for (let i = 0; i < this.n; i++) {
      if (this.age[i]! >= this.life[i]!) { this.aAlpha[i] = 0; continue; }
      this.age[i] = this.age[i]! + dt; live++;
      const k = Math.exp(-this.drag[i]! * dt);
      this.vel[i * 3] = this.vel[i * 3]! * k; this.vel[i * 3 + 1] = (this.vel[i * 3 + 1]! - this.grav[i]! * dt) * (this.grav[i]! ? 1 : k); this.vel[i * 3 + 2] = this.vel[i * 3 + 2]! * k;
      this.pos[i * 3] = this.pos[i * 3]! + this.vel[i * 3]! * dt; this.pos[i * 3 + 1] = this.pos[i * 3 + 1]! + this.vel[i * 3 + 1]! * dt; this.pos[i * 3 + 2] = this.pos[i * 3 + 2]! + this.vel[i * 3 + 2]! * dt;
      const u = this.age[i]! / this.life[i]!;
      this.aSize[i] = this.s0[i]! + (this.s1[i]! - this.s0[i]!) * u;
      this.aAlpha[i] = this.a0[i]! * Math.min(1, u * 8) * (1 - u) * (1 - u * 0.2);
    }
    this.live = live;
    this.mesh.visible = live > 0;
    if (live > 0) for (const k of ['position', 'aSize', 'aAlpha', 'aColor']) (this.geo.getAttribute(k) as THREE.BufferAttribute).needsUpdate = true;
  }
  get alive(): number { return this.live; }
  dispose(): void { this.geo.dispose(); this.mat.dispose(); }
}

interface Rock { x: number; y: number; z: number; vx: number; vy: number; vz: number; rx: number; ry: number; sx: number; sy: number; s: number; age: number; life: number; on: boolean }

export class PitEruption {
  readonly group = new THREE.Group();
  readonly state = new PitState();
  private tier: PitTier;
  private pit = saltwickPit();
  private dust: Cloud; private embers: Cloud; private smoke: Cloud;
  private rocks: Rock[] = []; private rockMesh: THREE.InstancedMesh; private rockCursor = 0;
  private cracks: THREE.Mesh | null = null; private crackMat: THREE.ShaderMaterial | null = null;
  private beacon: THREE.Sprite; private flames: { s: THREE.Sprite; base: THREE.Vector3; ph: number }[] = [];
  private birds: THREE.InstancedMesh | null = null; private birdData: { x: number; y: number; z: number; vx: number; vy: number; vz: number; ph: number; on: boolean }[] = [];
  private owned: { dispose(): void }[] = [];
  private audio: PitAudio = createPitAudio();
  private t = 0; private nextHeave = 0; private lastEmerge = 0; private acc = { emb: 0, pebble: 0, smoke: 0, dust: 0 };
  private prevPhase: string = 'buried'; private defeatDust = 0;
  /** Smoothed visual levels. */
  private v = { split: 0, crack: 0.16, glow: 0.4, glyph: 0.5, heap: 0, craterA: 0, flare: 0, calm: 0 };
  private tmp = new THREE.Matrix4(); private q = new THREE.Quaternion(); private e = new THREE.Euler(); private one = new THREE.Vector3(1, 1, 1); private p3 = new THREE.Vector3();
  private disposed = false;
  private onBoss = (m: BossMsgLike): void => { this.message(m); };

  constructor(readonly def: IslandDef, private stat: PitStatic, quality: Quality) {
    this.tier = PIT_TIERS[quality];
    this.group.name = 'pit-eruption';
    const own = <T extends { dispose(): void }>(o: T): T => { this.owned.push(o); return o; };
    this.dust = new Cloud(this.tier.dust, false); this.embers = new Cloud(this.tier.embers, true); this.smoke = new Cloud(this.tier.smoke * 4, false);
    this.group.add(this.smoke.mesh, this.dust.mesh, this.embers.mesh);
    // Flung rocks and clods: one instanced low-poly rock.
    const rg = own(new THREE.DodecahedronGeometry(1, 0));
    const rm = own(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, flatShading: true }));
    const n = this.tier.debris + this.tier.pebbles;
    this.rockMesh = new THREE.InstancedMesh(rg, rm, n); this.rockMesh.count = n; this.rockMesh.frustumCulled = false; this.rockMesh.userData.skipAutoShadow = true; this.rockMesh.castShadow = false;
    const col = new THREE.Color();
    for (let i = 0; i < n; i++) {
      this.rocks.push({ x: 0, y: -50, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, sx: 0, sy: 0, s: 0, age: 9, life: 1, on: true });
      col.set(['#4a3a2c', '#6b5a46', '#7d786d', '#3a2e24', '#5b4733'][i % 5]!).multiplyScalar(0.8 + 0.4 * h01(i, 3)); this.rockMesh.setColorAt(i, col);
      this.tmp.makeScale(0, 0, 0); this.rockMesh.setMatrixAt(i, this.tmp);
    }
    this.group.add(this.rockMesh);
    // Cracks.
    if (this.tier.cracks > 0) this.buildCracks(own);
    // The beacon: a faint red glow high above the arena that shows from the sea, plus brazier flames.
    const glowTex = radialTexture();
    const bm = own(new THREE.SpriteMaterial({ map: glowTex, color: '#ff4a14', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.1, toneMapped: false, fog: false }));
    this.beacon = new THREE.Sprite(bm); this.beacon.position.set(0, 24, 0); this.beacon.scale.set(80, 60, 1); this.beacon.userData.skipAutoShadow = true; this.group.add(this.beacon);
    const fm = own(new THREE.SpriteMaterial({ map: glowTex, color: '#ff8a2c', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.9, toneMapped: false }));
    for (const b of stat.braziers) for (let k = 0; k < 3; k++) {
      const s = new THREE.Sprite(fm); s.userData.skipAutoShadow = true; const base = b.clone().add(new THREE.Vector3(0, 0.25 + k * 0.1, 0)); s.position.copy(base); this.flames.push({ s, base, ph: h01(k, 3, Math.floor(b.x)) * 9 }); this.group.add(s);
    }
    // Birds that burst away.
    if (this.tier.birds > 0) {
      const bg = own(new THREE.BufferGeometry());
      bg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.2, 0.55, 0.05, -0.1, 0, 0, -0.15, 0, 0, 0.2, 0, 0, -0.15, -0.55, 0.05, -0.1], 3)); bg.computeVertexNormals();
      const bmat = own(new THREE.MeshBasicMaterial({ color: '#1b1a1a', side: THREE.DoubleSide, fog: true }));
      this.birds = new THREE.InstancedMesh(bg, bmat, this.tier.birds); this.birds.frustumCulled = false; this.birds.userData.skipAutoShadow = true; this.birds.visible = false;
      for (let i = 0; i < this.tier.birds; i++) { const a = h01(i, 1, 77) * Math.PI * 2, r = 38 + 40 * h01(i, 2, 77); this.birdData.push({ x: Math.cos(a) * r, y: 6 + 8 * h01(i, 3, 77), z: Math.sin(a) * r, vx: 0, vy: 0, vz: 0, ph: h01(i, 4, 77) * 9, on: false }); }
      this.group.add(this.birds);
    }
    this.group.position.set(0, 0, 0);
    listeners.add(this.onBoss); active = this;
  }

  private buildCracks(own: <T extends { dispose(): void }>(o: T) => T): void {
    const cr = crackLayout(this.tier.cracks, 27);
    const pos: number[] = [], U: number[] = [], S: number[] = [], idx: number[] = [];
    for (const c of cr) {
      const base = pos.length / 3;
      for (let i = 0; i < c.pts.length; i++) {
        const p = c.pts[i]!, a = c.pts[Math.max(0, i - 1)]!, b = c.pts[Math.min(c.pts.length - 1, i + 1)]!;
        let dx = b.x - a.x, dz = b.z - a.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
        for (const s of [-1, 1]) { pos.push(p.x - dz * p.w * s * 0.5, 0.1, p.z + dx * p.w * s * 0.5); U.push(p.u); S.push(s); }
        if (i > 0) { const k = base + (i - 1) * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
      }
    }
    const g = own(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aU', new THREE.Float32BufferAttribute(U, 1)); g.setAttribute('aSide', new THREE.Float32BufferAttribute(S, 1)); g.setIndex(idx);
    this.crackMat = own(crackMaterial());
    this.cracks = new THREE.Mesh(g, this.crackMat); this.cracks.frustumCulled = false; this.cracks.renderOrder = 2; this.cracks.userData.skipAutoShadow = true;
    this.group.add(this.cracks);
  }

  /** Feed an `isl_boss` message directly (the bus calls this). */
  message(m: BossMsgLike): void {
    const before = this.state.phase;
    if (!this.state.onMessage(m)) return;
    if (this.state.phase === 'erupting' && before !== 'erupting') { this.nextHeave = 0; this.lastEmerge = 0; this.t = 0; this.birdsBurst(); }
    if (this.state.phase === 'defeated' && before !== 'defeated') this.defeatDust = 1;
    if (this.state.phase === 'buried' && before !== 'buried') this.snapTo('buried');
    if (this.state.phase === 'risen' && before === 'buried') this.snapTo('risen');
  }

  /** Put the visuals into a resting phase at once (never leaves a half-broken pit). */
  private snapTo(p: 'buried' | 'risen'): void {
    const b = p === 'buried';
    Object.assign(this.v, b ? { split: 0, crack: 0.16, glow: 0.4, glyph: 0.5, heap: 0, craterA: 0, flare: 0 } : { split: 1, crack: 1, glow: 0.85, glyph: 1, heap: 1, craterA: 1, flare: 0 });
  }
  /** Rebuild the mound now (the encounter was reset). */
  reset(): void { this.state.reset(); this.snapTo('buried'); this.nextHeave = 0; this.rocks.forEach(r => { r.age = 99; }); }

  private birdsBurst(): void {
    if (!this.birds) return;
    this.birds.visible = true;
    this.birdData.forEach((b, i) => { b.on = true; const d = Math.hypot(b.x, b.z) || 1; b.vx = b.x / d * (5 + 4 * h01(i, 5, 77)); b.vz = b.z / d * (5 + 4 * h01(i, 5, 77)); b.vy = 3 + 3 * h01(i, 6, 77); });
  }

  private heave(strength: number, index: number): void {
    const last = index === HEAVES.length - 1;
    // Dust ring rolling outward along the floor.
    const nd = Math.round((14 + 26 * strength) * (this.tier.dust / 90));
    for (let i = 0; i < nd; i++) {
      const a = (i / nd) * Math.PI * 2 + h01(i, index, 5), r = 3.2 + 1.6 * h01(i, 1, index), sp = (3.5 + 6 * strength) * (0.7 + 0.6 * h01(i, 2, index));
      const c = new THREE.Color().setRGB(0.55 + 0.1 * h01(i, 3), 0.47 + 0.08 * h01(i, 4), 0.37);
      this.dust.spawn(Math.cos(a) * r, 0.35 + 0.5 * h01(i, 5, index), Math.sin(a) * r, Math.cos(a) * sp, 0.4 + 0.7 * h01(i, 6, index), Math.sin(a) * sp, 3.2 + 2.2 * h01(i, 7, index), 1.6 + strength, 4.6 + 4 * strength, 0.5, c, 0.7);
    }
    // Rocks and clods flung up from the mound.
    const nr = Math.round((8 + 22 * strength) * (this.tier.debris / 56));
    for (let i = 0; i < nr; i++) {
      const a = h01(i, 8, index) * Math.PI * 2, out = 2 + 7 * strength * h01(i, 9, index), up = 7 + 10 * strength * (0.5 + 0.5 * h01(i, 10, index));
      this.launch(Math.cos(a) * 2.2, 2.2, Math.sin(a) * 2.2, Math.cos(a) * out, up, Math.sin(a) * out, 0.14 + 0.5 * h01(i, 11, index) * (0.5 + strength));
    }
    // Embers spewing.
    const ne = Math.round((20 + 40 * strength) * (this.tier.embers / 90));
    for (let i = 0; i < ne; i++) { const a = h01(i, 12, index) * Math.PI * 2, r = 3 * h01(i, 13, index); this.embers.spawn(Math.cos(a) * r, 1.5, Math.sin(a) * r, Math.cos(a) * 2, 6 + 8 * h01(i, 14, index), Math.sin(a) * 2, 1.6 + 1.6 * h01(i, 15, index), 0.5, 0.15, 1, ORANGE, 0.5, 3); }
    this.v.flare = Math.max(this.v.flare, last ? 1.4 : 0.35 + 0.4 * strength);
    this.audio.thump(strength, this.audibility());
    if (last) this.audio.roar(this.audibility());
  }

  private launch(x: number, y: number, z: number, vx: number, vy: number, vz: number, s: number): void {
    const n = this.rocks.length; if (!n) return;
    const r = this.rocks[this.rockCursor]!; this.rockCursor = (this.rockCursor + 1) % n;
    Object.assign(r, { x, y, z, vx, vy, vz, rx: h01(this.rockCursor, 1) * 6, ry: h01(this.rockCursor, 2) * 6, sx: (h01(this.rockCursor, 3) - 0.5) * 9, sy: (h01(this.rockCursor, 4) - 0.5) * 9, s, age: 0, life: 7 + 3 * h01(this.rockCursor, 5), on: false });
  }

  private camDist = 999;
  private audibility(): number { return shakeFalloff(this.camDist, 60, 420); }

  update(c: IslandExtraCtx): void {
    if (this.disposed) return;
    const dt = Math.min(0.1, c.dt), st = this.state;
    // Distance from the camera to the pit (world).
    const cdx = c.cam.x - this.pit.x, cdz = c.cam.z - this.pit.z, cdy = c.cam.y - this.pit.floorY;
    this.camDist = Math.hypot(cdx, cdz, cdy * 0.5);
    const phase0 = st.phase;
    st.update(dt, c.close);
    if (phase0 === 'erupting' && st.phase === 'risen') this.snapTo('risen');
    if (st.phase === 'buried' && phase0 !== 'buried') this.snapTo('buried');
    this.t += dt;
    const tt = st.t, ph = st.phase;
    const dist = this.camDist;

    // ── The sequence ──
    let emerge = 0, shake = 0;
    if (ph === 'erupting') {
      while (this.nextHeave < HEAVES.length && tt >= HEAVES[this.nextHeave]!.t) { this.heave(HEAVES[this.nextHeave]!.s, this.nextHeave); this.nextHeave++; }
      emerge = emergeOf(tt);
      const split = moundSplit(tt), spread = crackSpread(tt);
      this.v.split = split; this.v.crack = Math.max(this.v.crack, 0.16 + 0.84 * spread); this.v.craterA = smooth(0.15, 0.6, split);
      this.v.glow = 0.4 + 0.6 * smooth(0.5, 3.0, tt);
      this.v.glyph = 0.5 + 0.9 * smooth(0, 6, tt);
      this.v.heap = clamp01(emerge * 7);
      shake = shakeAt(tt);
      // Continuous spill while he climbs: dust and clods in proportion to how fast he rises.
      const rate = Math.max(0, (emerge - this.lastEmerge) / Math.max(dt, 1e-3)); this.lastEmerge = emerge;
      this.acc.dust += dt * (6 + 22 * rate) * (this.tier.dust / 90); this.acc.emb += dt * (14 + 40 * rate) * (this.tier.embers / 90);
      if (this.acc.dust > 1 && tt > 0.5) { const n = Math.floor(this.acc.dust); this.acc.dust -= n; for (let i = 0; i < n; i++) this.dustPuff(2.5 + 2.8 * h01(i, Math.floor(tt * 10)), 1.4 + 2 * emerge); }
      const rr = this.tier.debris / 56 * (0.5 + 5 * rate) * dt * 9;
      this.acc.pebble += rr;
      while (this.acc.pebble > 1) { this.acc.pebble -= 1; const j = Math.floor(tt * 97) + this.rockCursor; const aa = h01(j, 1, 9) * Math.PI * 2, sp = 1.5 + 5 * h01(j, 2, 9); this.launch(Math.cos(aa) * 3, 2.6, Math.sin(aa) * 3, Math.cos(aa) * sp, 5 + 6 * h01(j, 3, 9), Math.sin(aa) * sp, 0.12 + 0.3 * h01(j, 4, 9)); }
    } else if (ph === 'risen') {
      this.v.split = 1; emerge = 1; this.v.glyph = 1.0 + 0.2 * Math.sin(this.t * 1.7); this.v.glow = 0.85 + 0.15 * Math.sin(this.t * 2.1);
      this.v.craterA = 1; this.v.heap = 1; this.v.crack = 1;
    } else if (ph === 'defeated') {
      const k = clamp01(tt / 4);
      this.v.glyph = Math.max(0, this.v.glyph - dt * 0.5); this.v.glow = Math.max(0, 0.85 * (1 - k)); this.v.crack = 1;
      shake = defeatShakeAt(tt);
      // A slow collapse: dust rolling down off the heap and the stones.
      this.defeatDust = Math.max(0, 1 - tt / 6);
      this.acc.dust += dt * 18 * this.defeatDust * (this.tier.dust / 90);
      while (this.acc.dust > 1) { this.acc.dust -= 1; this.dustPuff(1 + 4 * Math.random(), 0.8); }
      this.v.split = 1; this.v.heap = 1; this.v.craterA = 1 - 0.25 * k;
    } else {
      // Buried: it breathes. Hairline cracks glow faintly, the glyphs pulse slowly.
      this.v.split += (0 - this.v.split) * Math.min(1, dt * 2);
      this.v.glyph = 0.5 + 0.14 * Math.sin(this.t * 0.9); this.v.glow = 0.38 + 0.1 * Math.sin(this.t * 1.3 + 1); this.v.crack += (0.16 - this.v.crack) * Math.min(1, dt * 1.5);
      this.v.heap += (0 - this.v.heap) * Math.min(1, dt * 2); this.v.craterA += (0 - this.v.craterA) * Math.min(1, dt * 2);
    }
    this.v.flare = Math.max(0, this.v.flare - dt * 0.6);

    // ── Camera shake (distance-attenuated; CameraFx folds it in and honours reduced motion) ──
    const lvl = shake * shakeFalloff(dist);
    worldShake.set('saltwick-pit', lvl);
    this.audio.rumble(ph === 'erupting' || ph === 'defeated' ? shake * this.audibility() * 0.9 : 0);

    this.applyMound(emerge, tt);
    this.applyGlyphs(c);
    this.ambient(dt, c, ph);
    this.updateRocks(dt);
    this.smoke.update(dt); this.dust.update(dt); this.embers.update(dt);
    this.updateBirds(dt);
    this.prevPhase = ph;
  }

  private dustPuff(r: number, up: number): void {
    const a = Math.random() * Math.PI * 2, sp = 1.5 + 3.5 * Math.random();
    this.dust.spawn(Math.cos(a) * r, 0.4, Math.sin(a) * r, Math.cos(a) * sp, up * (0.6 + 0.6 * Math.random()), Math.sin(a) * sp, 2.4 + 2 * Math.random(), 1.4, 4.2, 0.42, new THREE.Color().setRGB(0.52, 0.45, 0.36), 0.8);
  }

  private applyMound(emerge: number, tt: number): void {
    const m = this.stat.mound, s = this.v.split, erupting = this.state.phase === 'erupting';
    const sw = erupting ? moundSwell(tt) : this.state.phase === 'buried' ? 1 + 0.012 * Math.sin(this.t * 1.1) : 1;
    m.group.scale.set(1 + (sw - 1) * 0.5, sw, 1 + (sw - 1) * 0.5);
    m.wedges.forEach((w, i) => {
      const out = s * (5.4 + 1.8 * h01(i, 1, 55)), lift = Math.sin(Math.min(1, s * 1.1) * Math.PI) * (1.5 + 0.6 * h01(i, 2, 55)) - 0.55 * s * s;
      w.mesh.position.set(w.dx * out, lift, w.dz * out);
      this.q.setFromAxisAngle(this.p3.set(-w.dz, 0, w.dx), -w.tilt * s * 0.85 + 0.05 * Math.sin(this.t * 9 + i) * (1 - s) * (erupting ? 1 : 0));
      w.mesh.quaternion.copy(this.q);
      w.mesh.visible = true;
    });
    const gm = m.glow.material as THREE.MeshBasicMaterial;
    gm.opacity = this.v.glow * (1 - smooth(0.2, 0.9, s)) * (0.75 + 0.25 * Math.sin(this.t * 3.3));
    m.glow.visible = gm.opacity > 0.01; m.glow.scale.y = 1 - 0.7 * s;
    (m.crater.material as THREE.MeshBasicMaterial).opacity = this.v.craterA * 0.92; m.crater.visible = this.v.craterA > 0.01;
    const cg = m.craterGlow.material as THREE.MeshBasicMaterial;
    cg.opacity = this.v.craterA * this.v.glow * (0.65 + 0.2 * Math.sin(this.t * 2.6) + this.v.flare * 0.4); m.craterGlow.visible = cg.opacity > 0.01;
    const hs = Math.max(0.001, this.v.heap); m.heap.scale.set(hs, hs, hs); m.heap.visible = this.v.heap > 0.005;
    if (this.crackMat) { this.crackMat.uniforms.uSpread!.value = this.v.crack; this.crackMat.uniforms.uGlow!.value = this.v.glow * (1 + this.v.flare * 0.5) * (this.state.phase === 'defeated' ? 0.2 : 1); this.crackMat.uniforms.uTime!.value = this.t; }
    // The ring shudders as one with every heave and the continuous rumble.
    const sh = this.state.phase === 'erupting' ? shakeAt(tt) : this.state.phase === 'defeated' ? defeatShakeAt(tt) : 0;
    const R = this.stat.ringG;
    R.position.set(Math.sin(this.t * 61) * sh * 0.05, 0, Math.cos(this.t * 47) * sh * 0.05); R.rotation.set(0, 0, Math.sin(this.t * 39) * sh * 0.004);
    void emerge;
  }

  private applyGlyphs(c: IslandExtraCtx): void {
    const k = this.v.glyph + this.v.flare * 1.2, night = 1 - c.daylight * 0.35;
    for (const m of this.stat.glyphMats) { m.color.copy(ORANGE).multiplyScalar(Math.max(0, k) * night); m.opacity = 1; }
    // Brazier flames and the beacon.
    this.flames.forEach((f, i) => { const fl = 0.75 + 0.25 * Math.sin(this.t * (8 + i) + f.ph) + 0.1 * Math.sin(this.t * 17 + f.ph * 2); f.s.scale.set(0.9 * fl + 0.3, 1.4 * fl + 0.3 + i * 0.1, 1); f.s.position.set(f.base.x, f.base.y + 0.35 * fl, f.base.z); (f.s.material as THREE.SpriteMaterial).opacity = 0.9; });
    const bm = this.beacon.material as THREE.SpriteMaterial;
    const target = this.state.phase === 'defeated' ? 0.0 : this.state.phase === 'buried' ? 0.12 : 0.26 + this.v.flare * 0.3;
    bm.opacity += (target * (0.8 + 0.2 * Math.sin(this.t * 0.8)) - bm.opacity) * Math.min(1, c.dt * 1.5);
    this.beacon.visible = bm.opacity > 0.004;
  }

  private ambient(dt: number, c: IslandExtraCtx, ph: string): void {
    const calm = ph === 'defeated' ? Math.max(0, 1 - this.state.t / 8) : 1;
    const hot = ph === 'erupting' || ph === 'risen' ? 1 : 0.45;
    // Smoke: a thin dark column from the arena that rises over the ring and leans with the wind.
    this.acc.smoke += dt * this.tier.smoke * 0.55 * (ph === 'buried' ? 0.7 : 1.4) * calm;
    const wd = c.windDir ?? 0, wv = 1.0 + 3.5 * clamp01(c.wind);
    while (this.acc.smoke > 1) {
      this.acc.smoke -= 1; const a = Math.random() * Math.PI * 2, r = 4 * Math.random();
      this.smoke.spawn(Math.cos(a) * r, 2, Math.sin(a) * r, Math.cos(wd) * wv * 0.4, 3.2 + 1.5 * Math.random(), Math.sin(wd) * wv * 0.4, 16 + 8 * Math.random(), 4, 22 + 8 * Math.random(), 0.3 * hot, new THREE.Color().setRGB(0.1, 0.085, 0.08), 0.12);
    }
    // Embers rising from the mound's cracks, the ring and the braziers.
    this.acc.emb += dt * this.tier.embers * 0.07 * hot * calm;
    while (this.acc.emb > 1) {
      this.acc.emb -= 1; const j = Math.floor(this.t * 60) + this.rockCursor;
      const pick = h01(j, 1, 99);
      let x: number, y: number, z: number;
      if (pick < 0.4 && this.stat.tops.length) { const s = this.stat.tops[Math.floor(h01(j, 2, 99) * this.stat.tops.length)]!; x = s.x; y = s.y * 0.5; z = s.z; }
      else if (pick < 0.65 && this.stat.braziers.length) { const b = this.stat.braziers[j % this.stat.braziers.length]!; x = b.x; y = b.y; z = b.z; }
      else { const a = h01(j, 3, 99) * Math.PI * 2, r = (this.v.craterA > 0.2 ? 3.2 : 4.4) * Math.sqrt(h01(j, 4, 99)); x = Math.cos(a) * r; y = 0.6; z = Math.sin(a) * r; }
      this.embers.spawn(x, y, z, Math.cos(wd) * wv * 0.5 + (h01(j, 5, 99) - 0.5), 1.4 + 1.8 * h01(j, 6, 99), Math.sin(wd) * wv * 0.5 + (h01(j, 7, 99) - 0.5), 3 + 4 * h01(j, 8, 99), 0.22, 0.05, 1, ORANGE, 0.25, -0.3);
    }
    // Pebbles shaken off the stones in proportion to the tremor.
    if (ph === 'erupting' && this.stat.tops.length && this.rocks.length) {
      const lvl = shakeAt(this.state.t);
      this.acc.pebble += dt * lvl * 22 * (this.tier.pebbles / 24);
      while (this.acc.pebble > 1) { this.acc.pebble -= 1; const j = Math.floor(this.t * 71) + this.rockCursor; const s = this.stat.tops[Math.floor(h01(j, 1, 13) * this.stat.tops.length)]!; this.launch(s.x, s.y, s.z, (h01(j, 2, 13) - 0.5) * 1.5, 0, (h01(j, 3, 13) - 0.5) * 1.5, 0.07 + 0.12 * h01(j, 4, 13)); }
    }
  }

  private updateRocks(dt: number): void {
    const R = this.rocks, im = this.rockMesh;
    for (let i = 0; i < R.length; i++) {
      const r = R[i]!;
      if (r.age >= r.life) { if (r.s !== 0) { r.s = 0; this.tmp.makeScale(0, 0, 0); im.setMatrixAt(i, this.tmp); } continue; }
      r.age += dt;
      if (!r.on) {
        r.vy -= 17 * dt; r.x += r.vx * dt; r.y += r.vy * dt; r.z += r.vz * dt;
        if (r.y < r.s * 0.5 && r.vy < 0) { r.y = r.s * 0.5; if (Math.abs(r.vy) > 2.5) { r.vy *= -0.3; r.vx *= 0.6; r.vz *= 0.6; r.sx *= 0.5; r.sy *= 0.5; } else { r.on = true; r.vx = r.vy = r.vz = 0; r.sx = r.sy = 0; } }
        r.rx += r.sx * dt; r.ry += r.sy * dt;
      }
      const fade = r.age > r.life - 1.2 ? Math.max(0, (r.life - r.age) / 1.2) : 1;
      const s = r.s * fade;
      this.e.set(r.rx, r.ry, r.rx * 0.5); this.q.setFromEuler(this.e);
      this.tmp.compose(this.p3.set(r.x, r.y, r.z), this.q, new THREE.Vector3(s, s * 0.8, s));
      im.setMatrixAt(i, this.tmp);
    }
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
  }

  private updateBirds(dt: number): void {
    const b = this.birds; if (!b) return;
    let any = false;
    this.birdData.forEach((d, i) => {
      if (d.on) {
        d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt; d.vy += (0.6 - 0.2 * Math.max(0, d.y - 40)) * dt; d.ph += dt * 11;
        if (Math.hypot(d.x, d.z) > 260 || this.state.phase === 'buried') d.on = false;
      }
      const flap = 0.55 + 0.45 * Math.sin(d.ph);
      const s = d.on ? 1 : 0; any ||= d.on;
      this.e.set(0, Math.atan2(d.vx, d.vz), 0); this.q.setFromEuler(this.e);
      this.tmp.compose(this.p3.set(d.x, d.y, d.z), this.q, new THREE.Vector3(s * 1.4, s * 1.4 * flap, s * 1.4));
      b.setMatrixAt(i, this.tmp);
    });
    b.instanceMatrix.needsUpdate = true; b.visible = any;
  }

  dispose(): void {
    this.disposed = true; listeners.delete(this.onBoss); if (active === this) active = null;
    worldShake.set('saltwick-pit', 0);
    this.audio.dispose();
    this.dust.dispose(); this.embers.dispose(); this.smoke.dispose();
    for (const o of this.owned) o.dispose();
    this.owned.length = 0;
  }
}

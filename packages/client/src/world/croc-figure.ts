// The Hushwater marsh crocodile as a combat enemy ('croc' archetype, kit.animal 'croc'): the shore crocodile model (crocodile.glb, loaded once and
// shared via crocodiles.ts) driven by the server's enemy state instead of the decorative brain. It implements the slice of Character that
// EnemyViews uses, plus `drive()` (state + speed every frame) and `telegraph()` (attack id + wind-up seconds).
//   idle / rest   lies low and half-submerged at the water's edge: slow breath, now and then a tail twitch and an eye blink, a lazy ripple;
//   alert         wakes: the head lifts, the jaw hangs open in a hiss (the waking beat before the chase);
//   approach      the walk / run clips scaled by ground speed, a sway of the body, a V-wake of ripples in water;
//   bite          the jaw rises wide during the wind-up and snaps shut on the strike (jawOpen); a small head-forward lunge;
//   death_roll    coils back during the wind-up, then a lunging spin about its own axis for the 0.4 s of the lunge;
//   stagger       a flinch (pitch back, jaw open, white flash);   dead  rolls onto its back, lies, then sinks and fades.
// The model loads lazily; until then (and in tests, with no fetch) the figure is an empty group: nothing throws.
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { AiState } from '@ahoy/shared';
import type { Pose } from './characters';
import type { Quality } from '../state/store';
import { CROC_FADE, CROC_NATURAL, crocTimeScale, loadCrocAsset, type CrocAsset, type CrocClip } from './crocodiles';
import { chaseSway, crocDeath, crocRest, deathRollAngle, jawOpen, lungeProgress, smooth01 } from './hushwater-fight';

export interface FigureDrive { state: AiState; /** Ground speed (m/s). */ vel: number; /** Terrain height under the body. */ groundY: number }
const WATER_LINE = -0.1;          // the body floats with its back just above the surface
const JAW = { jaw: 0.62, neck: -0.30, head: -0.12 };
let ringGeo: THREE.RingGeometry | null = null;

interface Ripple { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; age: number; dur: number; r1: number; on: boolean }

export class CrocFigure {
  readonly root = new THREE.Group();
  readonly height = 0.75;
  private pivot = new THREE.Group();     // rolls and pitches about the body's middle
  private body: THREE.Object3D | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private acts = new Map<CrocClip, THREE.AnimationAction>();
  private current: THREE.AnimationAction | null = null;
  private clip: CrocClip = 'idle';
  private bones: { jaw?: THREE.Object3D; neck?: THREE.Object3D; head?: THREE.Object3D } = {};
  private mats: THREE.MeshStandardMaterial[] = [];
  private ripples: Ripple[] = [];
  private pose: Pose = 'idle';
  private drive_: FigureDrive = { state: 'idle', vel: 0, groundY: 0 };
  private attack: { id: string; windup: number; t: number } | null = null;
  private flinch = 0; private dying = -1; private woke = 0; private wasWater = false; private rippleAt = 0;
  private clock = 0; private disposed = false; private flash = 0; private seed: number;

  constructor(seed = 0, private quality: Quality = 'medium') {
    this.seed = (seed % 97) * 0.37;
    this.root.name = 'marsh-croc';
    this.root.add(this.pivot);
    this.pivot.position.set(0, 0.3, -0.6);
    this.pivot.rotation.order = 'YXZ';
    const rg = (ringGeo ??= new THREE.RingGeometry(0.8, 1, 32));
    for (let i = 0; i < 3; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xdfeaf0, transparent: true, depthWrite: false, opacity: 0, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(rg, mat); mesh.rotation.x = -Math.PI / 2; mesh.visible = false; mesh.renderOrder = 3; mesh.frustumCulled = false;
      this.root.add(mesh); this.ripples.push({ mesh, mat, age: 0, dur: 1.6, r1: 2, on: false });
    }
    void loadCrocAsset().then(a => { if (a && !this.disposed) this.build(a); });
  }

  /** Attach the loaded model (also called directly by tests with a synthetic asset). */
  build(a: CrocAsset): void {
    const body = cloneSkinned(a.scene); this.body = body;
    body.position.set(0, -0.3, 0.6);
    this.pivot.add(body);
    body.traverse(o => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.frustumCulled = false; m.castShadow = this.quality === 'high'; m.receiveShadow = true;
        const src = m.material as THREE.MeshStandardMaterial;
        if (src && 'emissive' in src) { const c = src.clone(); this.mats.push(c); m.material = c; }
      }
      if (o.name === 'jaw') this.bones.jaw = o; else if (o.name === 'neck') this.bones.neck = o; else if (o.name === 'head') this.bones.head = o;
    });
    this.mixer = new THREE.AnimationMixer(body);
    for (const c of a.clips) if (c.name === 'idle' || c.name === 'walk' || c.name === 'run') { const act = this.mixer.clipAction(c); act.setLoop(THREE.LoopRepeat, Infinity); this.acts.set(c.name, act); }
    this.mixer.update(((this.seed * 7) % 3));
    this.setClip('idle', 0);
  }
  private setClip(clip: CrocClip, fade: number): void {
    const next = this.acts.get(clip); if (!next || this.current === next) return;
    next.reset().play();
    if (this.current && fade > 0) next.crossFadeFrom(this.current, fade, false); else this.current?.stop();
    this.current = next; this.clip = clip;
  }

  // ───────── the slice of Character that EnemyViews uses ─────────
  setWeapon(): void { /* no prop */ }
  /** 'fall' = death; 'stagger' = flinch; the other poses (attack clips) are driven by telegraph() instead. */
  play(pose: Pose, _sec = 0, _hold = false): void { if (pose === 'fall') { if (this.dying < 0) this.dying = 0; } else if (pose === 'stagger' && this.dying < 0) this.flinch = 0.55; }
  stopPlay(): void { this.dying = -1; this.attack = null; this.flinch = 0; }
  playing(): Pose | null { return this.dying >= 0 ? 'fall' : this.flinch > 0 ? 'stagger' : this.attack ? 'slash' : null; }
  setPose(p: Pose): void { this.pose = p; }
  setFlash(v: number): void { this.flash = v; }
  /** Per-frame state from the enemy snapshot. */
  drive(d: FigureDrive): void { this.drive_ = d; }
  /** The server announced an attack ('bite' / 'death_roll'): `windup` seconds until it lands. */
  telegraph(id: string, windup: number): void { if (this.dying < 0) this.attack = { id, windup: Math.max(0.1, windup), t: 0 }; }

  /** Current look, for tests and the host: the jaw opening 0..1, roll about the body axis (rad). */
  readonly look = { jaw: 0, roll: 0, pitch: 0, lift: 0, clip: 'idle' as CrocClip, fade: 1 };

  private ripple(r1: number, dur: number, x = 0, z = 0): void {
    const r = this.ripples.find(q => !q.on) ?? this.ripples[0];
    r.on = true; r.age = 0; r.dur = dur; r.r1 = r1; r.mesh.visible = true;
    r.mesh.position.set(x, -this.root.position.y + 0.04, z);
  }

  update(dt: number, t: number): void {
    if (this.disposed) return;
    this.clock += dt;
    const d = this.drive_, speed = d.vel;
    const inWater = d.groundY < 0.12;
    // attack timeline
    let open = 0, roll = 0, pitch = 0;
    if (this.attack) {
      this.attack.t += dt;
      const a = this.attack;
      if (a.id === 'bite') {
        open = jawOpen(a.t, a.windup); pitch = 0.1 * open;   // rears the head back a touch while the jaw is wide
        if (a.t > a.windup + 0.4) this.attack = null;
      } else {
        roll = deathRollAngle(a.t, a.windup); open = jawOpen(a.t, a.windup + 0.2) * 0.7; pitch = 0.1 * (1 - lungeProgress(a.t, a.windup));
        if (a.t > a.windup + 0.55) { this.attack = null; roll = 0; }
      }
    }
    // waking: alert state = the head lifts and it hisses
    const alert = d.state === 'alert' || d.state === 'block';
    this.woke += ((alert ? 1 : 0) - this.woke) * Math.min(1, dt * 5);
    if (alert && !this.attack) { open = Math.max(open, 0.55 + 0.25 * Math.sin(this.clock * 6)); pitch = Math.max(pitch, 0.16 * this.woke); }
    // flinch
    if (this.flinch > 0) { this.flinch = Math.max(0, this.flinch - dt); const k = Math.sin((this.flinch / 0.55) * Math.PI); open = Math.max(open, 0.8 * k); pitch -= 0.2 * k; }
    // clips by ground speed
    const moving = speed > 0.12 && !alert;
    const want: CrocClip = !moving ? 'idle' : speed >= 1.6 - (this.clip === 'run' ? 0.25 : 0) ? 'run' : 'walk';
    this.setClip(want, CROC_FADE);
    if (this.current) this.current.timeScale = want === 'idle' ? 1 : crocTimeScale(want, speed);
    // resting life and the sway of a chase
    const rest = crocRest(t, this.seed);
    let low = 0.0, sway = 0;
    if (want === 'idle' && this.dying < 0) { low = -0.05 - 0.02 * rest.breath; pitch += 0.012 * rest.breath; sway = 0.05 * rest.tail; }
    else if (moving) sway = chaseSway(this.clock + this.seed, speed);
    // death
    let fade = 1, sink = 0;
    if (this.dying >= 0) {
      this.dying += dt;
      const dd = crocDeath(this.dying); roll = dd.roll; sink = dd.sink * 0.9; fade = dd.fade; open = Math.max(open, 0.3 * (1 - smooth01(this.dying / 1.2)));
    }
    // water: lift a body lying on a deep bed to float at the surface; ripples
    const lift = Math.max(0, WATER_LINE - d.groundY) + low - sink;
    this.pivot.position.set(0, 0.3 + lift, -0.6);
    this.pivot.rotation.set(-pitch, sway, roll);
    this.look.jaw = open; this.look.roll = roll; this.look.pitch = pitch; this.look.lift = lift; this.look.clip = want; this.look.fade = fade;
    if (inWater && this.dying < 0) {
      if (!this.wasWater) { this.ripple(3.4, 1.2); this.ripple(2, 0.9); }
      this.rippleAt -= dt;
      if (this.rippleAt <= 0) { this.rippleAt = moving ? 0.38 : 3.2; this.ripple(moving ? 2.4 : 1.7, moving ? 1.0 : 2.6, 0, moving ? 0.8 : 0); }
    } else if (this.wasWater && this.dying < 0) this.ripple(2.8, 1.0);
    this.wasWater = inWater;
    for (const r of this.ripples) {
      if (!r.on) continue;
      r.age += dt; const k = r.age / r.dur;
      if (k >= 1) { r.on = false; r.mesh.visible = false; continue; }
      r.mesh.scale.setScalar(0.5 + (r.r1 - 0.5) * (1 - Math.pow(1 - k, 2)));
      r.mat.opacity = 0.34 * (1 - k) * (1 - k) * (inWater || this.wasWater ? 1 : 0.4);
      r.mesh.position.y = -this.root.position.y + 0.04;
    }
    // mixer, then the additive jaw on top of whatever clip is playing
    this.mixer?.update(dt);
    const j = this.bones.jaw;
    if (j) { j.rotation.x += JAW.jaw * open; if (this.bones.neck) this.bones.neck.rotation.x += JAW.neck * open; if (this.bones.head) this.bones.head.rotation.x += JAW.head * open; }
    for (const m of this.mats) {
      m.emissive.setRGB(this.flash * 6, this.flash * 6, this.flash * 6); m.emissiveIntensity = this.flash > 0 ? 1 : 0;
      const tr = fade < 0.999; if (m.transparent !== tr) { m.transparent = tr; m.needsUpdate = true; } m.opacity = fade;
    }
    this.pivot.visible = fade > 0.01;
  }

  dispose(): void {
    this.disposed = true;
    this.mixer?.stopAllAction(); if (this.body) this.mixer?.uncacheRoot(this.body);
    this.body?.traverse(o => { const m = o as THREE.SkinnedMesh; if (m.isSkinnedMesh) m.skeleton?.dispose(); });
    for (const m of this.mats) m.dispose();
    for (const r of this.ripples) r.mat.dispose();
    this.root.removeFromParent();
  }
}
export { CROC_NATURAL };

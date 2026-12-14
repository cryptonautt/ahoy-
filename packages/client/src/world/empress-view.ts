// The Blackwing Empress, boss of Whisper Steps: her model (public/models/boss/empress.glb, built by scripts/build-empress.mjs: skeleton, clips
// hover / flap / cast), floating at the centre of the summit cave's arena, and the glowing lights she throws. Driven only by `isl_boss`
// messages (the server decides everything; this draws). Mounted by the cave layer when the altar cave's interior is built.
//   * body: loads lazily (low quality: the 12 k-triangle model), 'hover' and 'flap' always playing and blended by a weight that eases
//     (never snaps), 'cast' one-shot on a telegraph; the same floating motion as the ghosts (bob, lissajous drift, lean) and she turns to the
//     nearest player; a cold fresnel rim on the material and (not on low) a violet-green aura light with a few drifting motes;
//   * lights: ground sigils pulsing at every mark during a telegraph, orbs rising from her hands, hovering, then flying to the marks and
//     bursting at the strike; the nova is a charging core and a spreading shock ring. At most two dynamic lights (aura + one flash);
//   * defeat: she shudders, stops beating, the light drains and she dissolves downward into motes.
//   * roaming: the server floats her round the arena (x/z in every message, `pos` events at 5 Hz): BossFollower (boss-motion.ts) glides her there, she
//     leans into the glide and beats her wings harder with speed, keeps her hem over the floor / under the roof of wherever she is, and every effect is
//     drawn at her live position; a successful hit flashes her white for ~0.12 s (no stagger);
//   * feather_volley (her ranged skill): wing-flare cast + crack sigils on the marks, then black feathers fly from her along the lines and land as
//     feather spikes at the strike.
// Sizes: EMPRESS_SCALE (empress-motion.ts) is the one knob; the effect decorations scale with it, the danger radii come from the server.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { caveFloorY, caveRoofY, EMPRESS_ID, type CaveDef, type IslandsRuntimeS2C } from '@ahoy/shared';
import type { Quality } from '../state/store';
import { BossFollower, HitFlash, tookHit } from './boss-motion';
import { arenaAnchors } from './cave-arena';
import { ARENA_WALL_MARGIN, EMPRESS_HEIGHT, EMPRESS_SCALE, approach, castEnvelope, clipWeights, empressFloat, featherAt, featherFlights, hoverHeight, idleFlapWeight, moveFlap, moveLean, orbPosition, planBossEvent, smooth01, spikeEnvelope, turnToward, type BossEventLike, type Float, type V3 } from './empress-motion';

export { EMPRESS_SCALE } from './empress-motion';
export const EMPRESS_URLS: Record<Quality, string> = { low: '/models/boss/empress-low.glb', medium: '/models/boss/empress.glb', high: '/models/boss/empress.glb' };
export const EMPRESS_TIERS: Record<Quality, { motes: number; light: boolean; feathers: number }> = { low: { motes: 14, light: false, feathers: 5 }, medium: { motes: 36, light: true, feathers: 10 }, high: { motes: 60, light: true, feathers: 15 } };
const MAX_SPIKES = 6;
const MAX_ORBS = 8, MAX_SIGILS = 6;
const GOLD = new THREE.Color(1.0, 0.85, 0.55), VIOLET = new THREE.Color(0.55, 0.3, 1.0), AURA = new THREE.Color(0.45, 0.4, 1.0);

interface Asset { scene: THREE.Object3D; clips: THREE.AnimationClip[] }
const cache = new Map<string, Promise<Asset | null>>();
const canFetch = (): boolean => typeof window !== 'undefined' && typeof document !== 'undefined' && typeof fetch !== 'undefined';
export function loadEmpressAsset(q: Quality): Promise<Asset | null> {
  const url = EMPRESS_URLS[q];
  let p = cache.get(url);
  if (!p) {
    p = (async () => {
      if (!canFetch()) return null;
      const res = await fetch(url); if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const g = await new GLTFLoader().parseAsync(await res.arrayBuffer(), '');
      g.scene.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.frustumCulled = false; });
      return { scene: g.scene, clips: g.animations };
    })().catch(err => { console.warn(`[empress] ${url} failed to load; the Empress will not be drawn.`, err); return null; });
    cache.set(url, p);
  }
  return p;
}

/** Soft round glow (no canvas needed: a data texture). */
function glowTex(): THREE.DataTexture {
  const n = 64, d = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const r = Math.hypot(x - 31.5, y - 31.5) / 32, a = Math.pow(Math.max(0, 1 - r), 2.2); d.set([255, 255, 255, Math.round(a * 255)], (y * n + x) * 4); }
  const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat); t.needsUpdate = true; return t;
}
const SIGIL_VERT = `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;
const SIGIL_FRAG = `uniform float uK, uT, uA; uniform vec3 uGold, uViolet; varying vec2 vP;
void main(){
  float r = length(vP), ang = atan(vP.y, vP.x);
  float edge = smoothstep(0.88, 1.0, r) * (1. - smoothstep(1.0, 1.06, r));            // the rim: exactly the danger radius
  float ring2 = exp(-pow((r - 0.62 * uK) / 0.04, 2.));
  float spokes = smoothstep(0.55, 0.8, sin(ang * 8. + uT * 1.6)) * smoothstep(0.1, 0.5, r) * (1. - smoothstep(0.55, 0.9, r)) * uK;
  float core = pow(max(0., 1. - r), 2.) * (0.25 + 0.45 * uK);
  float pulse = 0.75 + 0.25 * sin(uT * 9. * (0.5 + uK));
  vec3 col = mix(uGold, uViolet, smoothstep(0.7, 1.0, r));
  float a = (edge * 1.1 + ring2 * 0.8 + spokes * 0.7 + core) * pulse * uA;
  if (r > 1.08 || a < 0.01) discard;
  gl_FragColor = vec4(col * a * 1.6, a);
}`;

interface Orb { sprite: THREE.Sprite; stage: 'off' | 'rise' | 'hold' | 'fly' | 'burst'; u: number; t: number; dur: number; hand: V3; hover: V3; mark: V3; handIdx: 0 | 1 }
interface Sigil { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; t: number; dur: number; r: number; on: boolean; fade: number }
interface Feather { mesh: THREE.Mesh; f: ReturnType<typeof featherFlights>[number] | null; t: number; on: boolean }
interface Spike { mesh: THREE.Mesh; age: number; on: boolean }
interface Burst { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; t: number; dur: number; r0: number; r1: number; on: boolean }

export class EmpressView {
  readonly group = new THREE.Group();
  /** Anchor (arena centre, floor level) and her hem height. */
  readonly anchor = new THREE.Vector3();
  readonly hover: number;
  private floor = 0;
  private asset: THREE.Object3D | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private acts: Partial<Record<'hover' | 'flap' | 'cast', THREE.AnimationAction>> = {};
  private mats: THREE.Material[] = [];
  private owned: { dispose(): void }[] = [];
  private rimU = { uRim: { value: 1 } };
  private hands: (THREE.Object3D | null)[] = [null, null];
  private wf = 0.4; private castT = -1; private boost = 0;
  private yaw = 0; private fl: Float = { x: 0, z: 0, y: 0, vx: 0, vz: 0, pitch: 0, roll: 0 };
  private light: THREE.PointLight | null = null; private flash: THREE.PointLight | null = null; private flashK = 0;
  private motes: THREE.Points; private moteData: Float32Array; private moteSeed: Float32Array;
  private orbs: Orb[] = []; private sigils: Sigil[] = []; private bursts: Burst[] = [];
  private core: THREE.Sprite; private coreK = 0; private coreTarget = 0;
  private dying = -1; private dead = false; private alpha = 1;
  private follow = new BossFollower(); private hitFlash = new HitFlash(0.12); private hp = 1; private hpSeen = false; private moveW = 0;
  private feathers: Feather[] = []; private spikes: Spike[] = [];
  private unsub: (() => void) | null = null;
  private disposed = false;
  private tmp = new THREE.Vector3();
  private glow = glowTex();

  constructor(readonly cave: CaveDef, private quality: Quality, subscribe?: (cb: (m: unknown) => void) => () => void) {
    this.group.name = 'empress';
    const an = arenaAnchors(cave);
    const cx = an?.centre.x ?? cave.arena?.x ?? 0, cz = an?.centre.z ?? cave.arena?.z ?? 0;
    this.floor = an?.centre.y ?? 0;
    const gap = caveRoofY(cave, cx, cz) - this.floor;
    this.hover = hoverHeight(gap);
    this.anchor.set(cx, this.floor, cz); this.follow.place(cx, cz);
    const tier = EMPRESS_TIERS[quality];
    // aura, motes
    if (tier.light) { this.light = new THREE.PointLight(AURA, 0, 12 * EMPRESS_SCALE, 1.6); this.light.castShadow = false; this.group.add(this.light); this.flash = new THREE.PointLight(GOLD, 0, 14, 1.8); this.group.add(this.flash); }
    const mg = new THREE.BufferGeometry(); this.moteData = new Float32Array(tier.motes * 3); this.moteSeed = new Float32Array(tier.motes * 4);
    for (let i = 0; i < this.moteSeed.length; i++) this.moteSeed[i] = ((Math.sin(i * 12.9898 + 4.1) * 43758.5453) % 1 + 1) % 1;
    mg.setAttribute('position', new THREE.BufferAttribute(this.moteData, 3));
    const mm = new THREE.PointsMaterial({ size: 0.5 * EMPRESS_SCALE, map: this.glow, color: 0xb9a8ff, transparent: true, opacity: 0.75, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true });
    this.motes = new THREE.Points(mg, mm); this.motes.frustumCulled = false; this.group.add(this.motes); this.owned.push(mg, mm);
    // glow sprites: orbs and the nova core
    const sm = (c: THREE.Color): THREE.SpriteMaterial => { const m = new THREE.SpriteMaterial({ map: this.glow, color: c, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }); this.owned.push(m); return m; };
    for (let i = 0; i < MAX_ORBS; i++) { const s = new THREE.Sprite(sm(GOLD)); s.visible = false; this.group.add(s); this.orbs.push({ sprite: s, stage: 'off', u: 0, t: 0, dur: 1, hand: [0, 0, 0], hover: [0, 0, 0], mark: [0, 0, 0], handIdx: 0 }); }
    this.core = new THREE.Sprite(sm(GOLD)); this.core.visible = false; this.group.add(this.core);
    // ground sigils (decals on the floor) and burst rings
    const sg = new THREE.PlaneGeometry(2, 2); this.owned.push(sg);
    for (let i = 0; i < MAX_SIGILS; i++) {
      const mat = new THREE.ShaderMaterial({ vertexShader: SIGIL_VERT, fragmentShader: SIGIL_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { uK: { value: 0 }, uT: { value: 0 }, uA: { value: 0 }, uGold: { value: GOLD }, uViolet: { value: VIOLET } } });
      const mesh = new THREE.Mesh(sg, mat); mesh.rotation.x = -Math.PI / 2; mesh.visible = false; mesh.renderOrder = 4; this.group.add(mesh); this.owned.push(mat);
      this.sigils.push({ mesh, mat, t: 0, dur: 1, r: 2, on: false, fade: 0 });
    }
    const rg = new THREE.RingGeometry(0.9, 1, 64); this.owned.push(rg);
    for (let i = 0; i < MAX_SIGILS + 1; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, opacity: 0 }); this.owned.push(mat);
      const mesh = new THREE.Mesh(rg, mat); mesh.rotation.x = -Math.PI / 2; mesh.visible = false; mesh.renderOrder = 5; this.group.add(mesh);
      this.bursts.push({ mesh, mat, t: 0, dur: 0.6, r0: 1, r1: 3, on: false });
    }
    {   // black feathers and the dark spikes they leave
      const fg = new THREE.BufferGeometry();
      fg.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0.7, 0.13, 0, -0.1, 0, 0, -0.7, -0.13, 0, -0.1]), 3)); fg.setIndex([0, 1, 3, 1, 2, 3]); this.owned.push(fg);
      const fm = new THREE.MeshBasicMaterial({ color: 0x07050d, side: THREE.DoubleSide }); this.owned.push(fm);
      for (let i = 0; i < tier.feathers; i++) { const mesh = new THREE.Mesh(fg, fm); mesh.visible = false; mesh.frustumCulled = false; this.group.add(mesh); this.feathers.push({ mesh, f: null, t: 0, on: false }); }
      const sg2 = new THREE.ConeGeometry(0.45, 1, 6); sg2.translate(0, 0.5, 0); this.owned.push(sg2);
      const sm2 = new THREE.MeshBasicMaterial({ color: 0x1b1030 }); this.owned.push(sm2);
      for (let i = 0; i < MAX_SPIKES; i++) { const mesh = new THREE.Mesh(sg2, sm2); mesh.visible = false; mesh.frustumCulled = false; this.group.add(mesh); this.spikes.push({ mesh, age: 0, on: false }); }
    }
    this.group.visible = false;
    if (canFetch()) void this.load();
    this.unsub = subscribe ? subscribe(m => this.onMessage(m)) : null;
  }

  private async load(): Promise<void> {
    const a = await loadEmpressAsset(this.quality);
    if (!a || this.disposed) return;
    const scene = a.scene.clone(true);   // single skinned mesh: rebind the skeleton to the clone
    this.asset = scene;
    scene.traverse(o => {
      const sm = o as THREE.SkinnedMesh;
      if (sm.isSkinnedMesh) {
        const bones = sm.skeleton.bones.map(b => scene.getObjectByName(b.name) as THREE.Bone);
        sm.bind(new THREE.Skeleton(bones, sm.skeleton.boneInverses), sm.bindMatrix);
        const src = sm.material as THREE.MeshStandardMaterial, m = src.clone();
        m.emissive = new THREE.Color(0x14102a); m.emissiveIntensity = 1; m.roughness = 0.75;
        m.onBeforeCompile = (sh) => {
          sh.uniforms.uRim = this.rimU.uRim; sh.uniforms.uRimColor = { value: new THREE.Color(0.5, 0.45, 1.0) };
          sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'uniform float uRim; uniform vec3 uRimColor;\nvoid main() {')
            .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += uRimColor * pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), 2.4) * 1.6 * uRim;');
        };
        sm.material = m; this.mats.push(m); sm.castShadow = false;
      }
    });
    this.hands = [scene.getObjectByName('hand_L') ?? null, scene.getObjectByName('hand_R') ?? null];
    this.group.add(scene);
    this.mixer = new THREE.AnimationMixer(scene);
    for (const c of a.clips) {
      if (c.name !== 'hover' && c.name !== 'flap' && c.name !== 'cast') continue;
      const act = this.mixer.clipAction(c); act.play(); act.setEffectiveWeight(c.name === 'hover' ? 1 : 0);
      if (c.name === 'cast') { act.setLoop(THREE.LoopOnce, 1); act.clampWhenFinished = true; act.paused = true; }
      this.acts[c.name] = act;
    }
  }

  /** Feed an `isl_boss` message (anything else is ignored). */
  onMessage(m: unknown): void {
    const r = m as IslandsRuntimeS2C;
    if (!r || r.t !== 'isl_boss' || r.boss !== EMPRESS_ID) return;
    const frac = r.maxHp > 0 ? r.hp / r.maxHp : 1;
    this.follow.feed(r);
    if (this.follow.snapped) this.group.position.set(this.follow.x, this.group.position.y, this.follow.z);
    if (this.hpSeen && this.dying < 0 && tookHit(this.hp, frac, r.maxHp)) this.hitFlash.trigger();   // a hit: a white flash, no stagger
    this.hp = frac; this.hpSeen = true;
    if (r.event && (r.event as { t?: string }).t !== 'pos') this.handle(r.event as BossEventLike);
  }
  handle(ev: BossEventLike): void {
    const plan = planBossEvent(ev);
    this.group.visible = true;
    if (plan.flapBoost > 0) this.boost = Math.max(this.boost, plan.flapBoost);
    if (plan.cast) this.startCast();
    for (const s of plan.sigils) this.addSigil(s.x, s.z, s.r, s.seconds, s.hand, s.orb);
    if (plan.nova && !plan.strike) { this.coreTarget = 1; this.nova = { radius: plan.nova.radius, seconds: plan.nova.seconds, t: 0 }; }
    if (plan.strike && plan.feathers) this.featherVolley(plan.marks);
    else if (plan.strike) this.strike(plan.marks, plan.nova?.radius ?? 0);
    if (plan.defeat && this.dying < 0) { this.dying = 0; this.coreTarget = 0; }
  }
  private nova: { radius: number; seconds: number; t: number } | null = null;

  private startCast(): void {
    const a = this.acts.cast; if (!a) return;
    a.reset(); a.paused = false; a.play(); this.castT = 0;
  }
  private handPos(i: 0 | 1, out: THREE.Vector3): THREE.Vector3 {
    const h = this.hands[i];
    if (h) return h.getWorldPosition(out);
    return out.set(this.group.position.x + (i ? -1 : 1) * 1.5 * EMPRESS_SCALE, this.group.position.y + 0.6 * EMPRESS_HEIGHT, this.group.position.z);
  }
  private addSigil(x: number, z: number, r: number, seconds: number, hand: 0 | 1, orb = true): void {
    const s = this.sigils.find(q => !q.on) ?? this.sigils[0];
    const y = this.floorAt(x, z) + 0.08;
    s.on = true; s.t = 0; s.dur = Math.max(0.3, seconds); s.r = r; s.fade = 1; s.mesh.position.set(x, y, z); s.mesh.scale.setScalar(r * 1.15); s.mesh.visible = true;
    if (!orb) return;
    const o = this.orbs.find(q => q.stage === 'off'); if (!o) return;
    const h = this.handPos(hand, this.tmp);
    o.handIdx = hand; o.hand = [h.x, h.y, h.z]; o.mark = [x, y + 0.5, z];
    const up = 1.1 * EMPRESS_SCALE;
    o.hover = [h.x + (hand ? -1 : 1) * 0.8 * EMPRESS_SCALE, h.y + up, h.z + 0.4];
    o.stage = 'rise'; o.t = 0; o.dur = Math.max(0.35, seconds * 0.55); o.sprite.visible = true;
  }
  private floorAt(x: number, z: number): number {
    try { const y = caveFloorY(this.cave, x, z); return Number.isFinite(y) ? y : this.anchor.y; } catch { return this.anchor.y; }
  }
  /** The volley: black feathers leave her chest, fly along the crack lines and stand as feather spikes on the marks. */
  private featherVolley(marks: { x: number; z: number }[]): void {
    const g = this.group.position, launch: V3 = [g.x + Math.sin(this.yaw) * 1.2 * EMPRESS_SCALE, g.y + 0.55 * EMPRESS_HEIGHT, g.z + Math.cos(this.yaw) * 1.2 * EMPRESS_SCALE];
    const flights = featherFlights({ x: g.x, z: g.z }, launch, marks, this.floor);
    flights.forEach((f, i) => { const fe = this.feathers.find(q => !q.on) ?? this.feathers[i % Math.max(1, this.feathers.length)]; if (!fe) return; fe.on = true; fe.f = f; fe.t = -f.delay; fe.mesh.visible = false; });
    this.flashK = Math.max(this.flashK, 0.6); this.boost = Math.max(this.boost, 1.2);
  }
  private feathersLand(x: number, y: number, z: number): void {
    const sp = this.spikes.find(q => !q.on); if (sp) { sp.on = true; sp.age = 0; sp.mesh.position.set(x, y - 0.1, z); sp.mesh.rotation.set(0, (x * 7.3 + z * 3.1) % 6.28, 0); sp.mesh.visible = true; }
    this.burstAt(x, y + 0.1, z, 1.6, 0.45);
  }
  private strike(marks: { x: number; z: number }[], novaR: number): void {
    marks.forEach((m, k) => {
      const o = this.orbs.find(q => q.mark[0] === m.x && q.mark[2] === m.z && (q.stage === 'rise' || q.stage === 'hold')) ?? this.orbs.find(q => q.stage === 'rise' || q.stage === 'hold');
      if (o) { o.stage = 'fly'; o.t = 0; o.dur = 0.28 + 0.03 * (k % 3); }
      else this.burstAt(m.x, this.floor + 0.1, m.z, 2.2, 0.5);
    });
    if (novaR > 0) { this.burstAt(this.group.position.x, this.floor + 0.12, this.group.position.z, novaR, 0.9); this.flashK = 1.2; this.coreTarget = 0; this.nova = null; }
  }
  private burstAt(x: number, y: number, z: number, r: number, dur: number): void {
    const b = this.bursts.find(q => !q.on); if (!b) return;
    b.on = true; b.t = 0; b.dur = dur; b.r0 = r * 0.2; b.r1 = r; b.mesh.position.set(x, y, z); b.mesh.visible = true; this.flashK = Math.max(this.flashK, 0.8);
    if (this.flash) this.flash.position.set(x, y + 1.5, z);
  }

  /** Per frame while the cave is shown. `players` = positions of the players near the arena (the nearest one is faced). */
  update(t: number, dt: number, own: { x: number; z: number } | null, camera: THREE.Camera, daylight = 0): void {
    if (this.disposed || this.dead) return;
    void daylight;
    const g = this.group;
    // roaming: glide to the server's position, float over the floor there (hem under the roof there), face the heading
    if (this.dying < 0) this.follow.update(dt, 3.5);
    const fx = this.follow.x, fz = this.follow.z;
    this.floor += (this.floorAt(fx, fz) - this.floor) * Math.min(1, dt * 6);
    this.moveW += ((this.dying < 0 ? Math.min(1, this.follow.speed / 3.5) : 0) - this.moveW) * Math.min(1, dt * 4);
    empressFloat(t, 1.6, this.fl);
    const shudder = this.dying >= 0 ? Math.sin(t * 38) * 0.18 * Math.max(0, 1 - this.dying / 1.2) : 0;
    const sink = this.dying >= 0 ? smooth01((this.dying - 0.8) / 3.2) * (this.hover + 0.4 * EMPRESS_HEIGHT) : 0;
    let hem = this.floor + this.hover;
    try { hem = Math.max(this.floor + 0.5, Math.min(hem, caveRoofY(this.cave, fx, fz) - EMPRESS_HEIGHT - 1.5)); } catch { /* no roof data: keep the default hover */ }
    g.position.set(fx + this.fl.x + shudder, hem + this.fl.y - sink, fz + this.fl.z + shudder * 0.7);
    if (this.dying < 0 && this.follow.wanted !== null) this.yaw = this.follow.yaw;
    else if (own) this.yaw = turnToward(this.yaw, Math.atan2(own.x - g.position.x, own.z - g.position.z), 0.9, dt);
    g.rotation.set(0, 0, 0);
    if (this.asset) { this.asset.rotation.set(this.fl.pitch + moveLean(3.5) * this.moveW, this.yaw, this.fl.roll, 'YXZ'); }
    // clips
    this.boost = Math.max(0, this.boost - dt);
    const target = this.dying >= 0 ? 0 : Math.min(1, idleFlapWeight(t) + (this.boost > 0 ? 0.35 : 0) + moveFlap(this.follow.speed));
    this.wf = approach(this.wf, target, this.dying >= 0 ? 0.8 : 0.22, dt);   // 0.22 / s: a gradual change, never a snap
    let cw = 0;
    const ca = this.acts.cast;
    if (ca && this.castT >= 0) { this.castT += dt; const d = ca.getClip().duration; cw = castEnvelope(this.castT, d); if (this.castT >= d) { this.castT = -1; ca.paused = true; } }
    if (this.mixer) {
      const w = clipWeights(this.wf, cw);
      this.acts.hover?.setEffectiveWeight(w.hover); this.acts.flap?.setEffectiveWeight(w.flap); ca?.setEffectiveWeight(w.cast);
      this.mixer.update(dt * (this.dying >= 0 ? Math.max(0.2, 1 - this.dying * 0.4) : 1 + 0.7 * this.moveW));   // wings beat faster the faster she glides
    }
    // death: dissolve
    if (this.dying >= 0) {
      this.dying += dt;
      this.alpha = 1 - smooth01((this.dying - 0.9) / 3.0);
      for (const m of this.mats) { m.transparent = true; m.opacity = this.alpha; m.needsUpdate = false; }
      this.rimU.uRim.value = this.alpha; this.hitFlash.update(dt);
      if (this.dying > 4.2) { this.dead = true; g.visible = false; if (this.light) this.light.intensity = 0; return; }
    }
    // successful-hit flash: a white emissive pulse on her material (no movement)
    if (this.dying < 0) {
      const k = this.hitFlash.update(dt);
      for (const m of this.mats) { const sm = m as THREE.MeshStandardMaterial; if (sm.emissive) { sm.emissive.setRGB(0.078 + 0.9 * k, 0.063 + 0.9 * k, 0.165 + 0.9 * k); sm.emissiveIntensity = 1 + 0.8 * k; } }
      this.rimU.uRim.value = this.alpha * (1 + 1.2 * k);
    }
    // aura light + motes
    const pulse = 0.85 + 0.15 * Math.sin(t * 1.7);
    if (this.light) { this.light.position.set(0, 0.55 * EMPRESS_HEIGHT, 0.6); this.light.intensity = (14 + 6 * this.wf) * pulse * this.alpha * (1 + 0.8 * this.coreK); this.light.distance = 12 * EMPRESS_SCALE; }
    this.updateMotes(t, dt);
    this.updateFx(t, dt, camera);
  }

  private updateMotes(t: number, dt: number): void {
    const n = this.moteData.length / 3, S = this.moteSeed, R = 1.2 * EMPRESS_SCALE;
    for (let i = 0; i < n; i++) {
      const life = ((t * (0.05 + 0.05 * S[i * 4]) + S[i * 4 + 1]) % 1), a = S[i * 4 + 2] * 6.28 + t * (0.3 + 0.4 * S[i * 4 + 3]);
      const rad = R * (0.6 + 1.4 * S[i * 4 + 3]) * (0.7 + 0.5 * life);
      this.moteData[i * 3] = Math.cos(a) * rad; this.moteData[i * 3 + 2] = Math.sin(a) * rad * 0.8;
      this.moteData[i * 3 + 1] = (0.1 + 1.05 * life) * EMPRESS_HEIGHT * (this.dying >= 0 ? 1 - 0.8 * smooth01(this.dying / 3) : 1) - (this.dying >= 0 ? this.dying * 0.2 : 0);
    }
    (this.motes.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.motes.material as THREE.PointsMaterial).opacity = (0.55 + 0.25 * this.wf) * (this.dying >= 0 ? 0.4 + 0.6 * smooth01(this.dying / 1.5) * (1 - smooth01((this.dying - 3) / 1.2)) : 1);
    void dt;
  }

  private updateFx(t: number, dt: number, camera: THREE.Camera): void {
    void camera;
    // sigils: grow and pulse for the telegraph, hold, then fade when the strike has passed
    for (const s of this.sigils) {
      if (!s.on) continue;
      s.t += dt;
      const k = Math.min(1, s.t / s.dur);
      s.mat.uniforms.uK.value = smooth01(k); s.mat.uniforms.uT.value = t;
      const over = s.t - s.dur;
      s.mat.uniforms.uA.value = Math.min(1, s.t / 0.2) * (over > 0.25 ? Math.max(0, 1 - (over - 0.25) / 0.4) : 1);
      if (over > 0.7) { s.on = false; s.mesh.visible = false; }
    }
    // orbs
    for (const o of this.orbs) {
      if (o.stage === 'off') continue;
      o.t += dt;
      let u = o.t / o.dur;
      if (o.stage === 'rise') { const h = this.handPos(o.handIdx, this.tmp); o.hand = [h.x, h.y, h.z]; if (u >= 1) { o.stage = 'hold'; o.t = 0; u = 0; } }
      if (o.stage === 'fly' && u >= 1) { this.burstAt(o.mark[0], o.mark[1] - 0.4, o.mark[2], 2.2, 0.5); o.stage = 'off'; o.sprite.visible = false; continue; }
      if (o.stage === 'hold' && o.t > 6) { o.stage = 'off'; o.sprite.visible = false; continue; }
      const p = orbPosition(o.stage === 'fly' ? 'fly' : o.stage === 'hold' ? 'hold' : 'rise', o.stage === 'hold' ? 0 : u, o.hand, o.hover, o.mark, o.t);
      o.sprite.position.set(p[0], p[1], p[2]);
      const grow = o.stage === 'rise' ? 0.4 + 0.6 * smooth01(u) : 1;
      o.sprite.scale.setScalar((1.1 + 0.2 * Math.sin(t * 9 + o.handIdx)) * EMPRESS_SCALE * grow * (o.stage === 'fly' ? 0.8 : 1));
      (o.sprite.material as THREE.SpriteMaterial).opacity = this.alpha;
    }
    // nova core and bursts
    this.coreK = approach(this.coreK, this.coreTarget, this.coreTarget > this.coreK ? 1 / Math.max(0.5, this.nova?.seconds ?? 1.5) : 2.5, dt);
    this.core.visible = this.coreK > 0.01;
    if (this.core.visible) {
      const c = new THREE.Vector3(0, 0.6 * EMPRESS_HEIGHT, 0.8 * EMPRESS_SCALE);
      this.core.position.copy(c); this.core.scale.setScalar((0.8 + 4.5 * this.coreK) * EMPRESS_SCALE * (1 + 0.08 * Math.sin(t * 20)));
      (this.core.material as THREE.SpriteMaterial).opacity = Math.min(1, this.coreK * 1.2);
    }
    if (this.nova) { this.nova.t += dt; if (this.nova.t < this.nova.seconds + 0.2) this.drawNovaWarning(); }
    for (const b of this.bursts) {
      if (!b.on) continue;
      b.t += dt; const k = b.t / b.dur;
      if (k >= 1) { b.on = false; b.mesh.visible = false; continue; }
      b.mesh.scale.setScalar(b.r0 + (b.r1 - b.r0) * (1 - Math.pow(1 - k, 2.2)));
      b.mat.opacity = (1 - k) * 0.95; b.mat.color.copy(GOLD).lerp(VIOLET, k);
    }
    // feathers in flight, then the spikes they leave
    for (const fe of this.feathers) {
      if (!fe.on || !fe.f) continue;
      fe.t += dt;
      if (fe.t < 0) continue;
      const u = fe.t / fe.f.dur;
      if (u >= 1) { fe.on = false; fe.mesh.visible = false; this.feathersLand(fe.f.to[0], this.floor, fe.f.to[2]); continue; }
      const p = featherAt(fe.f, u), q = featherAt(fe.f, Math.min(1, u + 0.05));
      fe.mesh.visible = true; fe.mesh.position.set(p[0], p[1], p[2]); fe.mesh.lookAt(q[0], q[1], q[2]); fe.mesh.rotateZ(u * 9); fe.mesh.scale.setScalar(EMPRESS_SCALE * 1.5);
    }
    for (const sp of this.spikes) {
      if (!sp.on) continue;
      sp.age += dt; const e = spikeEnvelope(sp.age);
      if (sp.age > 1) { sp.on = false; sp.mesh.visible = false; continue; }
      sp.mesh.scale.set(EMPRESS_SCALE * 0.9, Math.max(0.01, e * 2.4 * EMPRESS_SCALE), EMPRESS_SCALE * 0.9);
    }
    // the shared flash light
    this.flashK = approach(this.flashK, 0, 3, dt);
    if (this.flash) this.flash.intensity = this.flashK * 26;
  }
  /** The nova's danger zone while it charges: a thin growing ring on the floor round her. */
  private drawNovaWarning(): void {
    const n = this.nova!, b = this.bursts[this.bursts.length - 1];
    b.on = true; b.dur = 1e9; b.t = 0; b.mesh.visible = true; b.mesh.position.set(this.group.position.x, this.floor + 0.12, this.group.position.z);
    const k = smooth01(n.t / Math.max(0.1, n.seconds));
    b.mesh.scale.setScalar(n.radius * (0.3 + 0.7 * k)); b.mat.opacity = 0.25 + 0.45 * k; b.mat.color.copy(VIOLET).lerp(GOLD, k);
  }

  /** The horizontal reach of her wings from the arena centre when open (must stay inside the arena). */
  static wingReach(): number { return 15 / 2 + 4 /* drift */; }
  static fitsArena(radius: number): boolean { return EmpressView.wingReach() + ARENA_WALL_MARGIN <= radius; }

  dispose(): void {
    this.disposed = true;
    this.unsub?.(); this.unsub = null;
    this.mixer?.stopAllAction();
    this.asset?.traverse(o => { const m = o as THREE.SkinnedMesh; if (m.isSkinnedMesh) { m.skeleton.dispose(); } });
    for (const m of this.mats) m.dispose();
    for (const o of this.owned) o.dispose();
    this.glow.dispose();
    this.group.removeFromParent();
  }
}

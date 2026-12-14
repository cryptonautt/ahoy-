// GORRAK, THE MOUND KING on the field: Saltwick's boss (boss id GORILLA_KING_ID), an island extra mounted at the pit. The model + rig is gorilla-boss.ts
// (a six-armed horned warlord on a snake's tail, 6.2 m); the arena, the eruption and the camera rumble are pit-eruption.ts. This file only DRAWS him, from
// two sources and nothing else:
//   * the pit's own state (`pitEruptionState()`: phase + seconds, ONE clock and the 45 s / 240 s / late-join rules of PitState), so he can never disagree
//     with the mound: buried = not drawn; erupting = the buried crouch, then the emerge clip slaved to the eruption clock (gorrak-plan.ts `stageOf`);
//     risen = alive; defeated = the death clip and then down until the pit resets;
//   * the server's `isl_boss` events (the same stream the pit hears, `subscribePitMessages`):
//       telegraph ground_pound -> slam clip, the wind-up stretched so the claws hit the floor at the strike; a warning disc of the burst radius fills up;
//         strike: dust ring + cracks + falling grit from the megaliths + a heavy shake
//       swipe -> swipe clip, two pincer arcs of dust, a short shake;   seize -> grab clip, a mark ring that fills at the target, a streak from him to it; if
//         the strike carries `knock` and the local player stands in the mark they get a screen kick and a dust streak along the throw
//       boulder_hurl -> a boulder is torn out of the floor in front of him during the telegraph, lifted overhead, held shaking and hurled in an arc to each
//         mark so that it lands at the strike (burst + shake)
//       rampage -> leap clip with a visible hop (a y arc, a slide of up to 3.6 m toward the landing, a roll; his server position is the mound), landing
//         ring of `landing.radius` + shake, the chained ground_pound telegraph then flows straight on
//       phase -> chest_pound roar: shock ring, shake, grit and pebbles shaken off the megaliths, drum thumps; phase 3: red-glow eyes (additive sprite pair
//         parented to the head bone), steam and embers from the nostrils, a red-orange body glow
//       hp falls -> NO flinch: a ~0.12 s white flash of the body;   defeated -> the death clip, the glow fades, dust settles; the mound itself is the pit's business.
// ROAMING: once risen he walks the arena after the nearest player (the server's x/z, world metres, in every message + `pos` events at 5 Hz). BossFollower
// (boss-motion.ts) glides him there; the group stays at the pit and he is offset by (bx, bz) in pit-local metres (the arena is level, so the floor is the pit's);
// every effect, mark and boulder is drawn relative to him; the rig's walk / run blend follows the real ground speed. Boulder hurl (ranged): three boulders
// are torn from the floor at his feet, raised overhead and thrown in parabolas to the three marks so they land at the strike (+ the landing shock ring).
// The model's emerge clip already carries the root 3 m into the ground (and his tail 8 m behind him stays under the dirt: measured, nothing outside
// the mound's 4.6 m radius rises above the floor before 3 s), so no extra y offset is needed; the terrain hides what is below the floor.
// Budget: one pooled DustFx (sprites + rings + arcs), <= 7 crack decals, 5 mark slots (2 meshes each), 3 instanced boulders; at most two lights (none on low).
import * as THREE from 'three';
import { GORILLA_KING_ID, SALTWICK_ISLAND_ID, pitRing, saltwickPit, type IslandDef } from '@ahoy/shared';
import type { Quality } from '../state/store';
import type { IslandExtra, IslandExtraCtx } from './island-extras';
import { GORILLA_BOSS_CLIPS, GORILLA_BOSS_URLS, GorillaBossRig, loadGorillaBoss, type GorillaBossAction, type GorillaBossAsset, type GorillaBossLoader } from './gorilla-boss';
import { pitEruptionState, subscribePitMessages } from './pit-eruption';
import { shakeFalloff, worldShake } from './camera-shake';
import { DustFx, softTexture } from './hushwater-fx';
import { shakeAmp, smooth01 } from './hushwater-fight';
import { BossFollower, HitFlash, tookHit } from './boss-motion';
import type { BossMsgLike } from './pit-timeline';
import {
  GORRAK_TIERS, attackClipTime, attackFinished, boulderAt, clipTiming, emergeDone, frenzyTarget, impactAt, insideMark, leapHeight, leapSlide, leapSlideFrac, leapTilt, planAttack,
  boulderSide, planBoulder, stageOf, turnToward, yawToward, type AttackPlan, type BoulderPlan, type PitSnapshot, type V3,
} from './gorrak-plan';

export const GORRAK_QUAKE = { ground_pound: 0.55, swipe: 0.28, seize: 0.3, boulder: 0.42, rampage: 0.72, phase: 0.7, phase1: 0.4, thump: 0.2, defeat: 0.5, thud: 0.3, kick: 0.6 } as const;
/** The camera must be this near (m) the pit before the model is fetched (so it is there when the eruption starts). */
export const GORRAK_LOAD_DIST = 340;
const EMBER = new THREE.Color(1.0, 0.42, 0.1), RED = new THREE.Color(1.0, 0.1, 0.04);
const MAX_MARKS = 5, MAX_BOULDERS = 3;

const CRACK_VERT = `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;
/** Cracked earth inside a disc (r = 1; the plane is 1.15 of it): nine jagged cracks and a glowing heat that cools. */
const CRACK_FRAG = `uniform float uAlpha, uHeat, uSeed, uT; varying vec2 vP;
float h(float n){ return fract(sin(n * 127.1 + uSeed * 17.3) * 43758.5453); }
void main(){
  float r = length(vP) * 1.15, ang = atan(vP.y, vP.x);
  if (r > 1.08) discard;
  float c = 0.;
  for (int i = 0; i < 9; i++) {
    float fi = float(i);
    float a0 = 6.2832 * (fi + h(fi)) / 9.;
    float wob = 0.18 * sin(r * 9. + fi * 2.3 + uSeed) + 0.09 * sin(r * 23. + fi);
    float d = abs(sin((ang - a0 - wob) * 0.5)) * 2.;
    float len = h(fi + 9.) * 0.45 + 0.55;
    float w = 0.012 + 0.05 * (1. - r);
    c = max(c, (1. - smoothstep(0., w, d * r)) * (1. - smoothstep(len - 0.15, len, r)));
  }
  float pulse = 0.75 + 0.25 * sin(uT * 7.);
  vec3 col = mix(vec3(0.06, 0.045, 0.035), vec3(1.0, 0.4, 0.08), clamp(uHeat * pulse, 0., 1.));
  float a = c * (0.55 + 0.45 * uHeat) * uAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(col * (1. + 0.7 * uHeat), a);
}`;

interface Decal { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; age: number; dur: number; hold: number; heat0: number; on: boolean }
interface Slot { ring: THREE.Mesh; fill: THREE.Mesh; rm: THREE.MeshBasicMaterial; fm: THREE.MeshBasicMaterial; on: boolean; age: number; seconds: number; r: number; kind: 'mark' | 'zone' | 'landing'; struck: number }
interface Quake { age: number; peak: number; dur: number }
interface Active {
  attack: string; plan: AttackPlan; seconds: number; t: number; struck: boolean; chained: boolean; radius: number;
  marks: { x: number; z: number }[]; rMark: number; landing: { x: number; z: number; radius: number } | null;
  boulders: { plan: BoulderPlan; idx: number; landed: boolean }[]; lockYaw: number | null;
}
interface Roar { t: number; fired: boolean; beat: number; strong: boolean }
interface Loose { t?: string; boss?: string; x?: number; z?: number; hp?: number; maxHp?: number; phase?: number; event?: Record<string, unknown> | null }

export interface GorrakDeps {
  subscribe?: (cb: (m: BossMsgLike) => void) => () => void;
  pit?: () => PitSnapshot | null;
  load?: GorillaBossLoader;
}

export class GorrakView {
  readonly group = new THREE.Group();
  readonly rigRoot = new THREE.Group();
  private rig: GorillaBossRig | null = null;
  private pit = saltwickPit();
  private fx: DustFx;
  private decals: Decal[] = []; private slots: Slot[] = [];
  private boulders: THREE.InstancedMesh; private boulderGeo: THREE.BufferGeometry; private boulderMat: THREE.MeshStandardMaterial;
  private lightGlow: THREE.PointLight | null = null; private lightFlash: THREE.PointLight | null = null; private flashK = 0;
  private eyeMat: THREE.SpriteMaterial | null = null; private eyes: THREE.Sprite[] = [];
  private mats: THREE.Material[] = [];
  private owned: { dispose(): void }[] = [];
  private tier: (typeof GORRAK_TIERS)[Quality];
  private unsub: (() => void) | null = null; private disposed = false; private loading = false;
  private getPit: () => PitSnapshot | null;
  private loader: GorillaBossLoader;
  // fight state (all of it reset when the pit goes back to buried)
  private clock = 0; private yaw = 0; private frac = 1; private phase = 1; private hpSeen = false;
  private follow = new BossFollower(); private hitFlash = new HitFlash(0.12); private hitK = 0; private bx = 0; private bz = 0; private walk = 0;
  private act: Active | null = null; private roar: Roar | null = null;
  private off = new THREE.Vector3(); private hop = 0; private tilt = 0;
  private frenzy = 0; private glow = 1; private heat = 0; private prevKind = 'hidden'; private settle = 1;
  private deathFx = { thud: false, settled: 0 };
  private quakes: Quake[] = [];
  private steamAt = 0; private coast = 0; private camDist = 999; private local: { x: number; z: number } | null = null;
  private tmp = new THREE.Vector3(); private m4 = new THREE.Matrix4(); private q = new THREE.Quaternion(); private e = new THREE.Euler(); private sc = new THREE.Vector3(); private p3 = new THREE.Vector3();
  /** Last drawn values (tests, debugging). */
  readonly look = { kind: 'hidden', action: 'none' as GorillaBossAction, actionT: 0, yaw: 0, hop: 0, quake: 0, frenzy: 0, boulders: 0, speed: 0, hit: 0 };

  constructor(readonly def: IslandDef, quality: Quality, deps: GorrakDeps = {}) {
    this.tier = GORRAK_TIERS[quality]; this.quality = quality;
    this.getPit = deps.pit ?? pitEruptionState;
    this.loader = deps.load ?? loadGorillaBoss;
    this.group.name = 'gorrak';
    this.group.position.set(this.pit.x - def.x, this.pit.floorY, this.pit.z - def.z);
    this.yaw = this.pit.yaw;
    this.rigRoot.name = 'gorrak-rig'; this.rigRoot.rotation.order = 'YXZ'; this.rigRoot.visible = false; this.group.add(this.rigRoot);
    const own = <T extends { dispose(): void }>(o: T): T => { this.owned.push(o); return o; };
    this.fx = new DustFx(this.tier.dust, this.tier.flat); this.group.add(this.fx.group);
    // crack decals (scars of the blows)
    const pg = own(new THREE.PlaneGeometry(2, 2));
    for (let i = 0; i < this.tier.decals; i++) {
      const mat = own(new THREE.ShaderMaterial({ vertexShader: CRACK_VERT, fragmentShader: CRACK_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, uniforms: { uAlpha: { value: 0 }, uHeat: { value: 0 }, uSeed: { value: i * 3.1 }, uT: { value: 0 } } }));
      const mesh = new THREE.Mesh(pg, mat); mesh.rotation.x = -Math.PI / 2; mesh.visible = false; mesh.renderOrder = 4; mesh.frustumCulled = false; mesh.userData.skipAutoShadow = true; this.group.add(mesh);
      this.decals.push({ mesh, mat, age: 0, dur: 1, hold: 0, heat0: 0, on: false });
    }
    // mark slots: a ring that pulses and a disc that fills up to the strike
    const rg = own(new THREE.RingGeometry(0.86, 1, 48)), dg = own(new THREE.CircleGeometry(1, 40));
    for (let i = 0; i < MAX_MARKS; i++) {
      const mk = (g: THREE.BufferGeometry, order: number): { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial } => {
        const mat = own(new THREE.MeshBasicMaterial({ color: 0xff5a1a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
        const mesh = new THREE.Mesh(g, mat); mesh.rotation.x = -Math.PI / 2; mesh.visible = false; mesh.renderOrder = order; mesh.frustumCulled = false; mesh.userData.skipAutoShadow = true; this.group.add(mesh);
        return { mesh, mat };
      };
      const r = mk(rg, 5), f = mk(dg, 4);
      this.slots.push({ ring: r.mesh, fill: f.mesh, rm: r.mat, fm: f.mat, on: false, age: 0, seconds: 1, r: 1, kind: 'mark', struck: -1 });
    }
    // boulders: one instanced lumpy rock
    const bg = new THREE.IcosahedronGeometry(1, 1), bp = bg.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < bp.count; i++) { const k = 1 + 0.2 * Math.sin(bp.getX(i) * 5.1 + bp.getY(i) * 3.7) * Math.cos(bp.getZ(i) * 4.3 + 1); bp.setXYZ(i, bp.getX(i) * k, bp.getY(i) * k * 0.9, bp.getZ(i) * k); }
    bg.computeVertexNormals(); this.boulderGeo = own(bg);
    this.boulderMat = own(new THREE.MeshStandardMaterial({ color: 0x6b5d4c, roughness: 1, flatShading: true }));
    this.boulders = new THREE.InstancedMesh(this.boulderGeo, this.boulderMat, MAX_BOULDERS); this.boulders.frustumCulled = false; this.boulders.castShadow = false; this.boulders.userData.skipAutoShadow = true; this.boulders.visible = false;
    for (let i = 0; i < MAX_BOULDERS; i++) { this.m4.makeScale(0, 0, 0); this.boulders.setMatrixAt(i, this.m4); }
    this.group.add(this.boulders);
    if (this.tier.light) {
      this.lightGlow = new THREE.PointLight(EMBER, 0, 28, 1.7); this.lightGlow.castShadow = false; this.group.add(this.lightGlow);
      this.lightFlash = new THREE.PointLight(0xffb070, 0, 30, 1.8); this.lightFlash.castShadow = false; this.group.add(this.lightFlash);
    }
    const sub = deps.subscribe ?? subscribePitMessages;
    this.unsub = sub(m => this.onMessage(m));
  }
  private quality: Quality;

  // ───────── the model ─────────
  private ensureLoad(): void {
    if (this.loading || this.rig || this.disposed) return;
    this.loading = true;
    void this.loader(GORILLA_BOSS_URLS[this.quality]).then(a => { if (a && !this.disposed) this.build(a); }, () => { /* loadGorillaBoss never rejects; a custom loader may */ });
  }
  /** Attach the rig (also called directly by tests with a parsed asset). */
  build(asset: GorillaBossAsset): void {
    if (this.rig || this.disposed) return;
    const rig = new GorillaBossRig(asset, this.quality);
    this.rig = rig; this.rigRoot.add(rig.root);
    // own the materials (the asset is shared; the glow of the frenzy tints these)
    rig.body.traverse(o => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      const clone = (s: THREE.Material): THREE.Material => { const c = s.clone(); this.mats.push(c); return c; };
      m.material = Array.isArray(m.material) ? m.material.map(clone) : clone(m.material);
    });
    // rest the pose, then hang the red eyes on the head bone at the face (measured on the model at its idle: eyes 0.27 m apart, 5.56 m up, 0.34 m forward)
    rig.update(0.3, { speed: 0, action: 'buried', actionT: 0 }); rig.update(0.3, { speed: 0, action: 'buried', actionT: 0 });
    const head = rig.root.getObjectByName('head');
    if (head) {
      this.rigRoot.updateMatrixWorld(true);
      const em = new THREE.SpriteMaterial({ map: softTexture(), color: RED, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0, toneMapped: false });
      this.eyeMat = em; this.owned.push(em);
      for (const x of [0.283, 0.017]) {
        const s = new THREE.Sprite(em); s.visible = false; s.userData.skipAutoShadow = true; s.scale.setScalar(0.5 * rig.scale);
        const w = this.rigRoot.localToWorld(new THREE.Vector3(x * rig.scale, 5.56 * rig.scale, 0.4 * rig.scale)); s.position.copy(head.worldToLocal(w));
        head.add(s); this.eyes.push(s);
      }
    }
  }
  get rigReady(): boolean { return this.rig !== null; }
  get lightCount(): number { return (this.lightGlow ? 1 : 0) + (this.lightFlash ? 1 : 0); }

  // ───────── messages ─────────
  /** Feed an `isl_boss` message (the pit bus calls this; anything but the Mound King is ignored). */
  onMessage(raw: unknown): void {
    const m = raw as Loose;
    if (!m || m.t !== 'isl_boss' || m.boss !== GORILLA_KING_ID) return;
    const hp = typeof m.hp === 'number' && typeof m.maxHp === 'number' && m.maxHp > 0 ? Math.max(0, m.hp / m.maxHp) : this.frac;
    const ev = (m.event ?? null) as { t?: string; attack?: string; seconds?: number; radius?: number; marks?: { x: number; z: number }[]; rMark?: number; landing?: { x: number; z: number; radius: number }; chained?: boolean; knock?: number; phase?: number } | null;
    if (typeof m.phase === 'number' && m.phase > 0) this.phase = m.phase;
    this.follow.feed(m);   // x/z are world metres (the pit's local frame is applied when he is drawn)
    if (this.hpSeen && !(ev?.t === 'defeated') && tookHit(this.frac, hp, 1)) this.hitFlash.trigger();   // a hit: a white flash, no flinch
    this.hpSeen = true; this.frac = hp;
    if (!ev) return;
    if (ev.t === 'defeated') { this.act = null; this.roar = null; return; }
    if (ev.t === 'pos') return;
    if (ev.t === 'phase') {
      this.act = null;
      this.roar = { t: 0, fired: false, beat: 0, strong: (ev.phase ?? this.phase) >= 2 };
      return;
    }
    if (ev.t === 'telegraph') this.telegraph(ev);
    else if (ev.t === 'strike') this.strike(ev);
  }

  private local2(p: { x: number; z: number }): { x: number; z: number } { return { x: p.x - this.pit.x, z: p.z - this.pit.z }; }
  private telegraph(ev: { attack?: string; seconds?: number; radius?: number; marks?: { x: number; z: number }[]; rMark?: number; landing?: { x: number; z: number; radius: number }; chained?: boolean }): void {
    const plan = planAttack(ev.attack); if (!plan) return;       // 'intro' (the eruption) is the pit's
    this.roar = null;
    const seconds = Math.max(0.2, ev.seconds ?? 1);
    const marks = (ev.marks ?? []).slice(0, 3).map(p => this.local2(p)), rMark = ev.rMark ?? 2.4;
    const landing = ev.landing ? { ...this.local2(ev.landing), radius: ev.landing.radius } : null;
    const a: Active = { attack: plan.attack, plan, seconds, t: 0, struck: false, chained: !!ev.chained, radius: ev.radius ?? 8, marks, rMark, landing, boulders: [], lockYaw: null };
    this.act = a;
    // where he looks: the mark, the landing, or (no mark) the player
    const aim = landing ?? marks[marks.length - 1] ?? null;
    if (aim) a.lockYaw = yawToward(aim.x - this.bx, aim.z - this.bz, this.yaw);
    // the floor warnings
    if (plan.fx === 'ground_pound' || plan.fx === 'swipe') this.slot('zone', this.bx, this.bz, a.radius, seconds);
    for (const mk of marks) this.slot('mark', mk.x, mk.z, rMark, seconds);
    if (landing) this.slot('landing', landing.x, landing.z, landing.radius, seconds);
    if (plan.fx === 'boulder') this.planBoulders(a);
    this.flashK = Math.max(this.flashK, 0.25);
  }
  private planBoulders(a: Active): void {
    const fwd = a.lockYaw ?? this.yaw, s = this.rig?.scale ?? 1;
    a.marks.slice(0, MAX_BOULDERS).forEach((mk, i) => {
      const side = boulderSide(i), cx = Math.cos(fwd) * side * 1.6 * s, cz = -Math.sin(fwd) * side * 1.6 * s, ox = this.bx, oz = this.bz;   // (relative to where he stands)
      const source: V3 = { x: ox + Math.sin(fwd) * 4.4 * s + cx * 1.3, y: -0.4, z: oz + Math.cos(fwd) * 4.4 * s + cz * 1.3 };
      const overhead: V3 = { x: ox + Math.sin(fwd) * 0.9 * s + cx, y: 8.6 * s, z: oz + Math.cos(fwd) * 0.9 * s + cz };
      a.boulders.push({ plan: planBoulder(source, overhead, { x: mk.x, y: 0.7, z: mk.z }, a.seconds), idx: i, landed: false });
      // the floor splits where it is torn out
      this.fx.puff(source.x, 0, source.z, { count: Math.max(4, Math.round(this.tier.dust / 12)), spread: 3, size: 1.5, life: 1.4 }, i * 3.3 + this.clock);
      if (this.tier.chips) this.fx.chips(source.x, 0, source.z, Math.ceil(this.tier.chips / 2), 6, i + this.clock);
      this.decal(source.x, source.z, 2.4, 1.0, 5, 0.9, 0.8);
    });
  }
  private strike(ev: { attack?: string; radius?: number; marks?: { x: number; z: number }[]; rMark?: number; knock?: number; landing?: { x: number; z: number; radius: number } }): void {
    const plan = planAttack(ev.attack); if (!plan) return;
    const a = this.act && this.act.attack === plan.attack ? this.act : null;
    if (a) { a.struck = true; a.t = Math.max(a.t, plan.fx === 'boulder' ? a.seconds : impactAt(plan, a.seconds)); }
    for (const s of this.slots) if (s.on && s.struck < 0 && (s.kind !== 'zone' || plan.fx === 'ground_pound' || plan.fx === 'swipe')) s.struck = 0;
    const radius = ev.radius ?? a?.radius ?? 8, rMark = ev.rMark ?? a?.rMark ?? 2.4;
    const marks = (ev.marks ?? a?.marks.map(m => ({ x: m.x + this.pit.x, z: m.z + this.pit.z })) ?? []).map(p => this.local2(p));
    switch (plan.fx) {
      case 'ground_pound': this.poundFx(radius); break;
      case 'swipe': this.swipeFx(radius, ev.knock); break;
      case 'seize': this.seizeFx(marks[0] ?? null, rMark, ev.knock ?? 0); break;
      case 'boulder': this.boulderLand(a, marks, rMark, ev.landing ? { ...this.local2(ev.landing), radius: ev.landing.radius } : a?.landing ?? null); break;
      case 'rampage': this.rampageFx(ev.landing ? { ...this.local2(ev.landing), radius: ev.landing.radius } : a?.landing ?? null, marks, rMark); break;
    }
  }

  // ───────── effects ─────────
  private quake(peak: number, dur = 0.7): void { this.quakes.push({ age: 0, peak, dur }); }
  private flash(x: number, y: number, z: number, k = 1): void { this.flashK = Math.max(this.flashK, k); this.lightFlash?.position.set(x, y, z); }
  private slot(kind: Slot['kind'], x: number, z: number, r: number, seconds: number): void {
    const s = this.slots.find(q => !q.on) ?? this.slots[0]!;
    s.on = true; s.age = 0; s.seconds = Math.max(0.2, seconds); s.r = r; s.kind = kind; s.struck = -1;
    const c = kind === 'landing' ? 0xff2a10 : kind === 'zone' ? 0xff9a3a : 0xff4a14;
    s.rm.color.setHex(c); s.fm.color.setHex(c);
    for (const m of [s.ring, s.fill]) { m.position.set(x, 0.12, z); m.visible = true; }
    s.ring.scale.setScalar(r); s.fill.scale.setScalar(0.01);
  }
  private decal(x: number, z: number, r: number, heat: number, dur: number, hold: number, alpha = 1): void {
    const d = this.decals.find(q => !q.on) ?? this.decals[0]; if (!d) return;
    d.on = true; d.age = 0; d.dur = dur; d.hold = hold; d.heat0 = heat; d.mat.uniforms.uSeed!.value = x * 1.3 + z * 0.7 + this.clock; d.mat.uniforms.uAlpha!.value = alpha;
    d.mesh.position.set(x, 0.1, z); d.mesh.scale.setScalar(r * 1.15); d.mesh.visible = true;
  }
  /** Pebbles and grit shaken off the standing stones (shared/pitRing), `count` bits in all. */
  private grit(count: number): void {
    const stones = pitRing().stones; if (!stones.length || count <= 0) return;
    const n = Math.min(stones.length, Math.max(3, Math.ceil(count / 4))), step = stones.length / n, per = Math.max(1, Math.round(count / n));
    for (let i = 0; i < n; i++) { const s = stones[Math.floor(i * step + (this.clock * 7) % step) % stones.length]!; this.fx.fall(s.x - this.pit.x, Math.min(9, s.h * 0.9), s.z - this.pit.z, 1.2, per, this.clock + i, 0); }
  }
  private ringBurst(x: number, z: number, r: number, dur = 0.7): void {
    this.fx.ring(x, 0, z, Math.max(0.6, r * 0.12), r, dur); this.fx.ring(x, 0, z, Math.max(0.4, r * 0.06), r * 0.62, dur * 0.7, 0xb9a98e, 0.5);
  }
  private dustRing(x: number, z: number, r: number, pts: number, seed: number): void {
    const per = Math.max(1, Math.round(this.tier.dust / 45));
    for (let i = 0; i < pts; i++) { const a = (i / pts) * Math.PI * 2 + seed; this.fx.puff(x + Math.cos(a) * r * 0.7, 0, z + Math.sin(a) * r * 0.7, { count: per, spread: 2.6, size: 1.7, life: 1.5, up: 0.5 }, seed + i); }
  }
  private poundFx(radius: number): void {
    const bx = this.bx, bz = this.bz;
    this.ringBurst(bx, bz, radius * 0.95, 0.75); this.dustRing(bx, bz, radius, 8, this.clock);
    if (this.tier.chips) this.fx.chips(bx, 0, bz, this.tier.chips, 8, this.clock);
    this.decal(bx, bz, radius * 0.9, 0.7, 9, 3.5);
    this.grit(this.tier.grit); this.quake(GORRAK_QUAKE.ground_pound, 0.85); this.flash(bx, 2.2, bz, 1);
  }
  private swipeFx(radius: number, knock?: number): void {
    const y = this.yaw, r = radius, bx = this.bx, bz = this.bz;
    this.fx.arc(bx, 0, bz, y + 0.55, r * 0.3, r * 0.95, 0.45); this.fx.arc(bx, 0, bz, y - 0.55, r * 0.3, r * 0.95, 0.45, 0xfff1d6, 0.5);
    this.fx.arc(bx, 0, bz, y, r * 0.2, r, 0.55, 0xb9a98e, 0.45);
    this.fx.puff(bx + Math.sin(y) * r * 0.55, 0, bz + Math.cos(y) * r * 0.55, { count: Math.max(6, Math.round(this.tier.dust / 9)), spread: 3.6, size: 1.5, up: 0.5 }, this.clock);
    this.quake(GORRAK_QUAKE.swipe, 0.5);
    if (knock) this.kickIfInside(bx, bz, radius, 0);
  }
  private seizeFx(mark: { x: number; z: number } | null, rMark: number, knock: number): void {
    if (!mark) { this.quake(GORRAK_QUAKE.seize, 0.4); return; }
    this.fx.ring(mark.x, 0, mark.z, rMark * 0.3, rMark * 1.15, 0.45, 0xff9a40, 0.8, true);
    this.fx.puff(mark.x, 0, mark.z, { count: Math.max(5, Math.round(this.tier.dust / 12)), spread: 2.2, size: 1.2, life: 1.0 }, mark.x + mark.z);
    if (this.tier.chips) this.fx.chips(mark.x, 0, mark.z, Math.ceil(this.tier.chips / 2), 5, mark.x);
    // the reach: a streak of dust from his chest to the mark
    const dx = mark.x - this.bx, dz = mark.z - this.bz, d = Math.hypot(dx, dz) || 1, yaw = Math.atan2(dx, dz);
    this.fx.arc(this.bx, 0, this.bz, yaw, Math.min(3, d * 0.2), d + rMark * 0.5, 0.35, 0x3a2e24, 0.6);
    this.quake(GORRAK_QUAKE.seize, 0.45); this.flash(mark.x, 1.4, mark.z, 0.6);
    if (knock > 0) this.kickIfInside(mark.x, mark.z, rMark + 0.6, knock);
  }
  /** The local player is thrown: a kick of the camera and a streak of dust along the throw (away from him). */
  private kickIfInside(mx: number, mz: number, radius: number, knock: number): void {
    const p = this.local; if (!p || !insideMark(p.x, p.z, mx, mz, radius)) return;
    this.quake(GORRAK_QUAKE.kick, 0.5);
    const yaw = yawToward(p.x, p.z, this.yaw), len = Math.max(3, knock * 1.4);
    this.fx.arc(p.x, 0, p.z, yaw, 0.6, len, 0.4, 0xe4d8bf, 0.7);
    this.fx.puff(p.x, 0.3, p.z, { count: 5, spread: 2.4, size: 0.9, up: 0.6, life: 0.8 }, p.x);
  }
  private boulderLand(a: Active | null, marks: { x: number; z: number }[], rMark: number, landing: { x: number; z: number; radius: number } | null): void {
    if (a) for (const b of a.boulders) b.landed = true;
    if (landing) {   // the last boulder shatters: a wide shock ring round the last mark
      this.ringBurst(landing.x, landing.z, landing.radius * 1.4, 0.85); this.fx.ring(landing.x, 0, landing.z, 1, landing.radius, 0.55, 0xff9a40, 0.7, true);
      this.dustRing(landing.x, landing.z, landing.radius * 0.8, 5, this.clock);
      if (this.tier.chips) this.fx.chips(landing.x, 0, landing.z, this.tier.chips, 9, this.clock + 1);
      this.decal(landing.x, landing.z, landing.radius * 1.0, 0.8, 9, 3); this.flash(landing.x, 2, landing.z, 1.1);
    }
    marks.forEach((mk, i) => {
      this.fx.ring(mk.x, 0, mk.z, rMark * 0.3, rMark * 1.2, 0.55, 0xcdbfa4, 0.7);
      this.fx.puff(mk.x, 0, mk.z, { count: Math.max(6, Math.round(this.tier.dust / 9)), spread: 3, size: 1.5, life: 1.3 }, mk.x - mk.z + i);
      if (this.tier.chips) this.fx.chips(mk.x, 0, mk.z, Math.ceil(this.tier.chips * 0.7), 7, mk.x + i);
      this.decal(mk.x, mk.z, rMark * 1.05, 0.6, 7, 2.5);
      this.flash(mk.x, 1.5, mk.z, 0.8);
    });
    this.quake(landing ? GORRAK_QUAKE.boulder + 0.15 : GORRAK_QUAKE.boulder, 0.6);
  }
  private rampageFx(landing: { x: number; z: number; radius: number } | null, marks: { x: number; z: number }[], rMark: number): void {
    if (landing) {
      this.ringBurst(landing.x, landing.z, landing.radius * 1.5, 0.9); this.fx.ring(landing.x, 0, landing.z, 1, landing.radius, 0.6, 0xff9a40, 0.75, true);
      this.dustRing(landing.x, landing.z, landing.radius, 6, this.clock);
      if (this.tier.chips) this.fx.chips(landing.x, 0, landing.z, this.tier.chips, 9, this.clock);
      this.decal(landing.x, landing.z, landing.radius * 1.1, 0.9, 10, 3.5);
      this.flash(landing.x, 2.2, landing.z, 1.2);
    }
    for (const mk of marks) { this.fx.ring(mk.x, 0, mk.z, rMark * 0.3, rMark * 1.1, 0.45, 0xff6a24, 0.7, true); this.fx.puff(mk.x, 0, mk.z, { count: 4, spread: 2, size: 1.1, life: 0.9 }, mk.x); }
    this.grit(Math.round(this.tier.grit * 0.6)); this.quake(GORRAK_QUAKE.rampage, 0.95);
  }

  // ───────── per frame ─────────
  update(c: IslandExtraCtx): void {
    if (this.disposed) return;
    const dt = Math.min(0.1, Math.max(0, c.dt));
    const pit = this.getPit(), stage = stageOf(pit), wp = this.pit;
    this.camDist = Math.hypot(c.cam.x - wp.x, c.cam.z - wp.z, (c.cam.y - wp.floorY) * 0.5);
    this.local = { x: c.focus.x - wp.x, z: c.focus.z - wp.z };
    if (Math.hypot(this.local.x, this.local.z) > 90) this.local = null;
    if (stage.kind !== 'hidden' || this.camDist < GORRAK_LOAD_DIST) this.ensureLoad();
    this.clock += dt;

    // back under the mound: forget the whole fight, pose the crouch once, draw nothing
    if (stage.kind === 'hidden') {
      if (this.prevKind !== 'hidden') this.resetFight();
      this.prevKind = 'hidden';
      this.rigRoot.visible = false; this.look.kind = 'hidden';
      if (this.rig && this.settle > 0) { this.settle -= dt; this.rig.update(dt, { speed: 0, action: 'buried', actionT: this.clock }); }
      if (this.coast > 0) { this.coast -= dt; this.steps(dt, 0); } else worldShake.set('gorrak', 0);
      return;
    }
    this.settle = 0.6; this.coast = 4;
    this.rigRoot.visible = this.rig !== null;
    const prev = this.prevKind; this.prevKind = stage.kind;

    // ── where he stands: under the mound while it erupts, then the server's position (glided); he stays where he fell ──
    const live = stage.kind === 'live' || (stage.kind === 'rising' && emergeDone(pit));
    if (stage.kind === 'rising' && !emergeDone(pit)) { this.bx = 0; this.bz = 0; }
    else if (live) {
      this.follow.update(dt, 5);
      if (this.follow.ready) { this.bx = this.follow.x - wp.x; this.bz = this.follow.z - wp.z; }
    }
    const walkSpeed = live && this.follow.ready ? this.follow.speed : 0;
    this.camDist = Math.hypot(c.cam.x - (wp.x + this.bx), c.cam.z - (wp.z + this.bz), (c.cam.y - wp.floorY) * 0.5);
    this.hitK = this.hitFlash.update(dt);
    // ── which clip ──
    let action: GorillaBossAction = 'none', actionT = 0, hop = 0, slide = 0, tilt = 0, slideTo: { x: number; z: number } | null = null;
    const rising = stage.kind === 'rising' && !emergeDone(pit);
    if (stage.kind === 'dead') {
      action = 'dead'; actionT = stage.actionT; this.glow = Math.max(0, 1 - actionT / 3.5);
      if (prev !== 'dead') { this.act = null; this.roar = null; this.quake(GORRAK_QUAKE.defeat, 0.9); this.flash(this.bx, 3, this.bz, 1); this.deathFx = { thud: false, settled: 0 }; }
      if (!this.deathFx.thud && actionT >= GORILLA_BOSS_CLIPS.dead.impact) {
        this.deathFx.thud = true; this.ringBurst(this.bx, this.bz, 11, 0.9); this.dustRing(this.bx, this.bz, 7, 6, 3); this.grit(Math.round(this.tier.grit * 0.5)); this.quake(GORRAK_QUAKE.thud, 0.8);
        if (this.tier.chips) this.fx.chips(this.bx, 0, this.bz, this.tier.chips, 6, 2);
      }
      const t = pit?.t ?? 0;
      if (t > 2.4 && t < 7) { this.deathFx.settled -= dt; if (this.deathFx.settled <= 0) { this.deathFx.settled = 0.22; this.fx.puff(this.bx + (Math.random() - 0.5) * 8, 0, this.bz + (Math.random() - 0.5) * 8, { count: 2, spread: 1.6, size: 2.6, life: 3.2, opacity: 0.28, up: 0.4, gravity: -0.05 }, t); } }
    } else if (rising) {
      action = stage.kind === 'rising' ? stage.action : 'none'; actionT = stage.kind === 'rising' ? stage.actionT : 0;
      this.yaw = turnToward(this.yaw, wp.yaw, 2, dt);     // facing the gate (the way the players come in)
    } else if (this.roar) {
      const r = this.roar; r.t += dt; action = 'chest_pound'; actionT = Math.min(r.t, GORILLA_BOSS_CLIPS.chest_pound.duration);
      this.roarFx(r);
      if (r.t >= GORILLA_BOSS_CLIPS.chest_pound.duration) this.roar = null;
    } else if (this.act) {
      const a = this.act; a.t += dt;
      action = a.plan.clip; actionT = attackClipTime(a.plan, a.t, a.seconds);
      if (a.plan.clip === 'leap') {
        hop = leapHeight(actionT); tilt = leapTilt(actionT);
        const aim = a.landing ?? a.marks[a.marks.length - 1] ?? null;
        if (aim) { slideTo = { x: aim.x - this.bx, z: aim.z - this.bz }; slide = leapSlide(Math.hypot(slideTo.x, slideTo.z)) * leapSlideFrac(actionT); }
      }
      if (attackFinished(a.plan, a.t, a.seconds) || a.t > a.seconds + clipTiming(a.plan.clip).duration + 0.5) this.act = null;
    }

    // ── where he looks ──
    if (stage.kind === 'dead' || rising) { /* fixed */ }
    else {
      const lockedAim = this.act && !this.act.struck && this.act.lockYaw !== null && this.act.t < this.act.seconds - 0.2 ? this.act.lockYaw : null;
      const ownYaw = this.local && Math.hypot(this.local.x, this.local.z) > 0.5 ? Math.atan2(this.local.x, this.local.z) : null;
      const ownYaw2 = this.local && Math.hypot(this.local.x - this.bx, this.local.z - this.bz) > 0.5 ? Math.atan2(this.local.x - this.bx, this.local.z - this.bz) : ownYaw;
      if (this.follow.ready && this.follow.wanted !== null && !this.roar) this.yaw = this.follow.yaw;   // the server's heading (toward the nearest player)
      else {
        const target = this.roar ? null : lockedAim ?? (this.act && this.act.struck ? null : ownYaw2);
        if (target !== null) this.yaw = turnToward(this.yaw, target, this.act ? 3.2 : 1.0 + 0.6 * this.frenzy, dt);
      }
    }
    // ── the visual hop (the server's body stays at the mound) ──
    const wantOff = slideTo ? this.tmp.set(slideTo.x, 0, slideTo.z).normalize().multiplyScalar(slide) : this.tmp.set(0, 0, 0);
    if (slideTo && action === 'leap') this.off.copy(wantOff); else this.off.lerp(wantOff, 1 - Math.exp(-dt * 3.5));
    this.hop = hop; this.tilt = tilt;
    // frenzy
    this.frenzy += (frenzyTarget(this.phase, stage.kind !== 'dead') - this.frenzy) * Math.min(1, dt * (this.phase >= 3 ? 1.2 : 2));
    if (stage.kind !== 'dead') this.glow = 1;

    const rig = this.rig;
    this.look.speed = walkSpeed; this.look.hit = this.hitK; this.look.kind = stage.kind; this.look.action = action; this.look.actionT = actionT; this.look.yaw = this.yaw; this.look.hop = hop; this.look.frenzy = this.frenzy;
    if (rig) {
      this.rigRoot.position.set(this.bx + this.off.x, hop, this.bz + this.off.z); this.rigRoot.rotation.set(0, this.yaw, tilt);
      this.walk = action === 'none' ? walkSpeed : 0;
      rig.update(dt, { speed: this.walk, action, actionT });
    }
    this.steps(dt, this.frenzy);
  }
  private roarFx(r: Roar): void {
    const c = GORILLA_BOSS_CLIPS.chest_pound;
    if (!r.fired && r.t >= c.roar) {
      r.fired = true;
      const bx = this.bx, bz = this.bz;
      this.ringBurst(bx, bz, r.strong ? 17 : 12, 1.0); this.fx.ring(bx, 0, bz, 1.5, r.strong ? 11 : 8, 0.8, 0xffc890, 0.8, true);
      this.fx.puff(bx, 0, bz, { count: Math.max(8, Math.round(this.tier.dust / 8)), spread: 5, size: 1.8, life: 1.6 }, 5);
      this.grit(r.strong ? this.tier.grit : Math.round(this.tier.grit * 0.5)); this.quake(r.strong ? GORRAK_QUAKE.phase : GORRAK_QUAKE.phase1, 1.6); this.flash(bx, 4, bz, 1);
    }
    while (r.beat < c.beats.length && r.t >= c.beats[r.beat]!) {
      r.beat++;
      this.fx.ring(this.bx, 0, this.bz, 1, 6, 0.5, 0xb9a98e, 0.5);
      if (this.tier.chips) this.fx.chips(this.bx, 0, this.bz, Math.ceil(this.tier.chips / 3), 5, r.beat);
      this.grit(Math.round(this.tier.grit * 0.25)); this.quake(GORRAK_QUAKE.thump, 0.35);
    }
  }
  private resetFight(): void {
    this.act = null; this.roar = null; this.follow.reset(); this.bx = 0; this.bz = 0; this.hitK = 0; this.frac = 1; this.phase = 1; this.hpSeen = false; this.frenzy = 0; this.glow = 1; this.heat = 0; this.hop = 0; this.tilt = 0;
    this.off.set(0, 0, 0); this.yaw = this.pit.yaw; this.quakes.length = 0; this.flashK = 0; this.deathFx = { thud: false, settled: 0 };
    for (const s of this.slots) { s.on = false; s.ring.visible = false; s.fill.visible = false; }
    for (const d of this.decals) { d.on = false; d.mesh.visible = false; }
    this.boulders.visible = false;
    this.rigRoot.position.set(0, 0, 0); this.rigRoot.rotation.set(0, this.yaw, 0);
  }
  /** Everything that animates without the clip choice: marks, decals, boulders, quakes, lights, eyes, dust. */
  private steps(dt: number, frenzy: number): void {
    const t = this.clock;
    // marks
    let heat = 0;
    for (const s of this.slots) {
      if (!s.on) continue;
      s.age += dt; const p = Math.min(1, s.age / s.seconds), zone = s.kind === 'zone';
      if (s.struck >= 0) {
        s.struck += dt; const k = s.struck / 0.35;
        if (k >= 1 || s.age > s.seconds + 1.5) { s.on = false; s.ring.visible = false; s.fill.visible = false; continue; }
        s.rm.opacity = 0.9 * (1 - k); s.fm.opacity = 0.5 * (1 - k); s.ring.scale.setScalar(s.r * (1 + 0.25 * k)); s.fill.scale.setScalar(s.r);
        heat = Math.max(heat, 1 - k); continue;
      }
      if (s.age > s.seconds + 2) { s.on = false; s.ring.visible = false; s.fill.visible = false; continue; }   // a strike that never came
      const pulse = 0.7 + 0.3 * Math.sin(t * (7 + 9 * p));
      s.rm.opacity = (zone ? 0.4 : 0.8) * pulse * Math.min(1, s.age / 0.2); s.fm.opacity = (zone ? 0.1 : 0.26) * (0.4 + 0.6 * p) * Math.min(1, s.age / 0.2);
      s.fill.scale.setScalar(Math.max(0.01, s.r * p)); heat = Math.max(heat, zone ? 0.3 * p : 0.5 + 0.5 * p);
    }
    this.heat += (heat - this.heat) * Math.min(1, dt * 6);
    // decals
    for (const d of this.decals) {
      if (!d.on) continue;
      d.age += dt; const u = d.age / d.dur;
      if (u >= 1) { d.on = false; d.mesh.visible = false; continue; }
      const cool = smooth01((d.age - d.hold) / 3.5);
      d.mat.uniforms.uT!.value = t; d.mat.uniforms.uHeat!.value = d.heat0 * (1 - cool);
      d.mat.uniforms.uAlpha!.value = Math.min(1, d.age / 0.08) * (1 - smooth01((u - 0.7) / 0.3));
    }
    // boulders
    let nb = 0;
    const a = this.act;
    this.boulders.visible = false;
    if (a) {
      for (const b of a.boulders) {
        const st = b.landed || a.struck ? null : boulderAt(b.plan, a.t);
        const live = st && st.phase !== 'landed';
        if (!live) { this.m4.makeScale(0, 0, 0); this.boulders.setMatrixAt(b.idx, this.m4); nb++; continue; }
        const p = st.pos, shake = st.phase === 'hold' ? 0.12 : st.phase === 'tear' ? 0.08 : 0;
        const rad = 1.6 * st.size;
        this.p3.set(p.x + Math.sin(t * 43 + b.idx * 2) * shake, p.y, p.z + Math.cos(t * 37 + b.idx) * shake);
        this.e.set(t * 1.7 + b.idx, t * 2.3, t * 0.9); this.q.setFromEuler(this.e); this.sc.set(rad, rad, rad);
        this.m4.compose(this.p3, this.q, this.sc); this.boulders.setMatrixAt(b.idx, this.m4); this.boulders.visible = true; nb++;
        if (st.phase === 'flight' && this.tier.dust > 60 && Math.floor(t * 30) !== Math.floor((t - dt) * 30)) this.fx.puff(p.x, p.y, p.z, { count: 1, spread: 0.3, size: 0.7, life: 0.5, up: 0, opacity: 0.35, gravity: 0 }, t);
      }
      this.boulders.instanceMatrix.needsUpdate = true;
    }
    this.look.boulders = nb;
    // camera shake (the strongest queued jolt, attenuated by the viewer's distance; CameraFx honours reduced motion)
    let amp = 0; for (const q of this.quakes) { q.age += dt; amp = Math.max(amp, shakeAmp(q.age, q.peak, q.dur)); }
    this.quakes = this.quakes.filter(q => q.age < q.dur);
    this.look.quake = amp; worldShake.set('gorrak', amp * shakeFalloff(this.camDist, 24, 200));
    // eyes, nostrils, the glow on the body
    const rig = this.rig, head = rig?.root.getObjectByName('head') ?? null;
    if (this.eyeMat) this.eyeMat.opacity = Math.min(1, frenzy * this.glow * (0.85 + 0.15 * Math.sin(t * 9)));
    const eyesOn = frenzy > 0.05 && rig !== null && this.rigRoot.visible;
    for (const e of this.eyes) e.visible = eyesOn;
    if (eyesOn && head) {
      this.steamAt -= dt;
      if (this.steamAt <= 0 && this.glow > 0.3) {
        this.steamAt = 0.2; const h = head.getWorldPosition(this.tmp); this.group.worldToLocal(h);
        const s = rig!.scale, fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), nx = h.x + fx * 0.5 * s, nz = h.z + fz * 0.5 * s, ny = h.y + 0.18 * s;
        if (this.tier.steam) this.fx.puff(nx, ny, nz, { count: 2, spread: 0.7, size: 0.7, up: 1.0, life: 1.0, opacity: 0.26, color: 0xdfe6ea, gravity: 0.2 }, t);
        if (this.tier.embers) this.fx.embers(nx, ny, nz, this.tier.embers > 2 ? 2 : 1, t);
      }
    }
    const k = (0.3 * frenzy + 0.12 * this.heat) * this.glow;
    const f = this.hitK * 0.9;   // successful hit: a short white pulse
    for (const m of this.mats) { const s = m as THREE.MeshStandardMaterial; if (s.emissive) { s.emissive.setRGB(1.0 * k + f, 0.12 * k + f, 0.04 * k + f); s.emissiveIntensity = k > 0.001 || f > 0.001 ? 1 + this.hitK * 0.6 : 0; } }
    // the two lights
    this.flashK = Math.max(0, this.flashK - dt * 3.2);
    if (this.lightFlash) this.lightFlash.intensity = this.flashK * 34;
    if (this.lightGlow) {
      this.lightGlow.position.set(this.bx + this.off.x, 6.5 + this.hop, this.bz + this.off.z);
      this.lightGlow.color.copy(EMBER).lerp(RED, frenzy);
      this.lightGlow.intensity = this.rigRoot.visible ? (7 * frenzy + 14 * this.heat) * this.glow : 0;
    }
    this.fx.update(dt);
  }

  dispose(): void {
    this.disposed = true;
    this.unsub?.(); this.unsub = null;
    worldShake.set('gorrak', 0);
    this.rig?.dispose(); this.rig = null;
    for (const m of this.mats) m.dispose();
    this.mats.length = 0;
    for (const o of this.owned) o.dispose();
    this.owned.length = 0;
    this.boulders.dispose(); this.fx.dispose();
    this.group.removeFromParent();
  }
}

export interface GorrakExtra extends IslandExtra { view: GorrakView }
/** Mounted by island-extras.ts: null for every island but Saltwick. */
export function buildGorrakView(def: IslandDef, quality: Quality): IslandExtra | null {
  if (def.id !== SALTWICK_ISLAND_ID) return null;
  const view = new GorrakView(def, quality);
  const x: GorrakExtra = { name: 'gorrak', group: view.group, view, update(c: IslandExtraCtx) { view.update(c); }, dispose() { view.dispose(); } };
  return x;
}

// Gorgath, the Killer Croc: boss of Hushwater's waterfall cave (sleepers_isle.echo_hollow). The Killer Croc rig (killer-croc.ts) at scale 4.8 (the
// guards are 2.4), mounted in the cave interior exactly like the Empress (empress-view.ts) and driven only by `isl_boss` messages: the server
// decides, this draws. Until the fight starts he stands idle-breathing in front of the arena throne.
//   * first message: he charges to the arena centre and ROARS (intro, 2 s: roar clip, chest-out, dust);
//   * telegraph: the swing clip starts with the event, its wind-up stretched to `event.seconds` so the blow lands at the strike (actionClipTime);
//     he keeps turning to you until just before the strike. strike: overhead slam = a cracked-floor decal + dust ring + stone chips + a heavy shake;
//     haymaker = a wide arc of dust and a short shake; backhand = a quick small puff; chained telegraphs flow into each other with no pause;
//   * earthshaker: glowing crack lines race along the floor from his fists to the marks (pulsing cracked-earth sigils, radius = rMark); at the strike
//     rock spikes burst from every mark;
//   * phase 3 (frenzy): chest-out roar, nostril steam and embers, red eyes and a red glow on the body, faster turning;
//   * phase change: roar + a shockwave ring + the arena shakes with grit falling from the roof;   hit: no flinch, a ~0.12 s white flash of the body;
//   * roaming: after the intro charge the server walks him (x/z in every message, `pos` events at 5 Hz); BossFollower (boss-motion.ts) glides him there and
//     the rig's own idle / walk / run blend follows the real ground speed; every effect is drawn at his live position;
//   * acid_spit (his ranged skill): he rears (roar clip), cracked-earth sigils on the 3 marks, green acid globs arc from his mouth and land at the strike,
//     leaving a bubbling puddle and a splash;
//   * defeat: the dead clip, a last shudder, the glow fades and a slow dust cloud settles; the body stays.
// Budget: at most two dynamic lights (ember glow + impact flash), none on low; decals and rings are pooled meshes. The camera shake is an optional
// callback (the world wires it to the combat camera shake).
import * as THREE from 'three';
import { caveFloorY, caveRoofY, KILLER_CROC_ID, type CaveDef, type IslandsRuntimeS2C } from '@ahoy/shared';
import type { Quality } from '../state/store';
import { arenaAnchors } from './cave-arena';
import { DustFx, softTexture } from './hushwater-fx';
import { ACID, acidArcHeight, actionClipTime, actionFinished, bossFxOf, killerPace, PEBBLES, pathPrefix, planAcidGlobs, planEarthCracks, shakeAmp, shakeFalloff, shakeOf, smooth01, swingFor, timingOf, type ClipTiming, type CrackLine, type KillerAction, type Pt } from './hushwater-fight';
import { BossFollower, HitFlash, arcPoint, tookHit } from './boss-motion';
import { loadKillerKit, type KillerKit, type KillerRigLike } from './killer-croc-figure';

export const GORGATH_SCALE = 4.8;
export const GORGATH_TIERS: Record<Quality, { light: boolean; chips: number; embers: number; steam: boolean; decals: number; spikes: number; dust: number }> = {
  low: { light: false, chips: 0, embers: 0, steam: false, decals: 3, spikes: 6, dust: 40 },
  medium: { light: true, chips: 8, embers: 3, steam: true, decals: 5, spikes: 10, dust: 72 },
  high: { light: true, chips: 14, embers: 5, steam: true, decals: 6, spikes: 14, dust: 110 },
};
const MAX_LINES = 2, MAX_PTS = 28;
const EMBER = new THREE.Color(1.0, 0.42, 0.1), RED = new THREE.Color(1.0, 0.12, 0.05);

const CRACK_VERT = `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;
/** Cracked earth inside a disc: nine jagged cracks, a danger rim at r = 1 (the plane is 1.15 of it), a heat glow that pulses. */
const CRACK_FRAG = `uniform float uAlpha, uHeat, uSeed, uT, uRim; varying vec2 vP;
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
  float rim = smoothstep(0.9, 1.0, r) * (1. - smoothstep(1.0, 1.05, r)) * uRim;
  float pulse = 0.7 + 0.3 * sin(uT * 8.);
  vec3 col = mix(vec3(0.07, 0.05, 0.04), vec3(1.0, 0.42, 0.08), clamp(uHeat * pulse + rim * 0.6, 0., 1.));
  float a = max(c * (0.5 + 0.5 * uHeat), rim * 0.75 * pulse) * uAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(col * (1. + 0.8 * uHeat), a);
}`;

/** A bubbling acid puddle: a green disc with a bright rim and rising bubble rings. */
const PUDDLE_FRAG = `uniform float uA, uT, uSeed; varying vec2 vP;
float h(float n){ return fract(sin(n * 127.1 + uSeed) * 43758.5453); }
void main(){
  float r = length(vP) * 1.15; if (r > 1.05) discard;
  float disc = 1. - smoothstep(0.82, 1.0, r), rim = smoothstep(0.86, 0.98, r) * (1. - smoothstep(0.98, 1.04, r));
  float b = 0.;
  for (int i = 0; i < 7; i++) {
    float fi = float(i), ph = fract(uT * (0.5 + 0.4 * h(fi)) + h(fi + 3.)), rad = 0.07 + 0.09 * ph;
    vec2 c = vec2(h(fi + 1.) - 0.5, h(fi + 2.) - 0.5) * 1.3;
    b += (1. - smoothstep(0., 0.025, abs(length(vP * 1.15 - c) - rad))) * (1. - ph);
  }
  float a = (disc * 0.45 + rim * 0.9 + b * 0.8) * uA;
  if (a < 0.01) discard;
  gl_FragColor = vec4(mix(vec3(0.15, 0.55, 0.08), vec3(0.65, 1.0, 0.25), clamp(rim + b, 0., 1.)) * a * 1.5, a);
}`;
interface Decal { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; age: number; dur: number; hold: number; heat0: number; on: boolean; kind: 'sigil' | 'scar'; ready: number }
interface Ribbon { mesh: THREE.Mesh; geo: THREE.BufferGeometry; pos: Float32Array; line: CrackLine | null; frac: number[]; age: number; seconds: number; strike: number; on: boolean }
interface Glob { mesh: THREE.Mesh; on: boolean; age: number; dur: number; from: [number, number, number]; to: [number, number, number]; arc: number; trail: number }
interface Puddle { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; age: number; on: boolean }
interface Spike { mesh: THREE.Mesh; age: number; on: boolean; h: number; delay: number }
interface Active { attack: string; action: KillerAction; seconds: number; t: number; timing: ClipTiming; radius: number; struck: boolean; chained: boolean; lock: number; spits: { mark: Pt; launchAt: number; dur: number; done: boolean }[] }

export class GorgathView {
  readonly group = new THREE.Group();
  readonly anchor = new THREE.Vector3();
  /** Where he stands before the fight. */
  readonly rest = new THREE.Vector3();
  private floor = 0; private roof = 8;
  private rig: KillerRigLike | null = null; private kit: KillerKit | null = null;
  private mats: THREE.MeshStandardMaterial[] = [];
  private fx: DustFx;
  private decals: Decal[] = []; private ribbons: Ribbon[] = []; private spikes: Spike[] = [];
  private owned: { dispose(): void }[] = [];
  private light: THREE.PointLight | null = null; private flash: THREE.PointLight | null = null; private flashK = 0;
  private eyes: THREE.Sprite[] = []; private eyeMat: THREE.SpriteMaterial | null = null;
  private pos = new THREE.Vector3(); private target = new THREE.Vector3(); private yaw = 0; private speed = 0;
  private chargeSpeed = 9; private engaged = false; private charging = false; private arrived = true;
  private clock = 0; private phase = 1; private hp = 1;
  private act: Active | null = null; private roar: { t: number; dur: number; timing: ClipTiming; shock: boolean; fired: boolean; kind: 'intro' | 'phase' } | null = null;
  private follow = new BossFollower(); private hitFlash = new HitFlash(0.12); private hitK = 0; private hpSeen = false; private ownPos: { x: number; z: number } | null = null;
  private globs: Glob[] = []; private puddles: Puddle[] = [];
  private dying = -1; private dustSettled = false; private glow = 1; private frenzy = 0;
  private shakeQ: { age: number; peak: number; dur: number }[] = [];
  private steamAt = 0; private stepAt = 0;
  private unsub: (() => void) | null = null; private disposed = false;
  private tmp = new THREE.Vector3(); private tmp2 = new THREE.Vector3();
  /** The camera shake the world applies (amplitude 0..1 at the viewer); set by the cave layer. */
  shake: ((amp: number) => void) | null = null;
  /** Last effects (tests / debugging). */
  readonly look = { action: 'none' as KillerAction, actionT: 0, speed: 0, heat: 0, shakeNow: 0 };

  constructor(readonly cave: CaveDef, private quality: Quality, subscribe?: (cb: (m: unknown) => void) => () => void, shake?: (amp: number) => void) {
    this.group.name = 'gorgath';
    this.shake = shake ?? null;
    const an = arenaAnchors(cave);
    const cx = an?.centre.x ?? cave.arena?.x ?? 0, cz = an?.centre.z ?? cave.arena?.z ?? 0;
    this.floor = an?.centre.y ?? 0;
    this.roof = caveRoofY(cave, cx, cz);
    this.anchor.set(cx, this.floor, cz);
    if (an) { const tx = an.throne.x, tz = an.throne.z, d = Math.hypot(cx - tx, cz - tz) || 1, k = 3.4 / d; this.rest.set(tx + (cx - tx) * k, this.floor, tz + (cz - tz) * k); }
    else this.rest.set(cx, this.floor, cz - 6);
    this.pos.copy(this.rest); this.target.copy(this.rest); this.follow.place(this.rest.x, this.rest.z);
    this.yaw = Math.atan2(cx - this.rest.x, cz - this.rest.z);
    const tier = GORGATH_TIERS[quality];
    this.fx = new DustFx(tier.dust, 5); this.group.add(this.fx.group);
    // cracked-earth decals (sigils for the marks, scars for the slams) share one geometry
    const pg = new THREE.PlaneGeometry(2, 2); this.owned.push(pg);
    for (let i = 0; i < tier.decals + 4; i++) {
      const mat = new THREE.ShaderMaterial({ vertexShader: CRACK_VERT, fragmentShader: CRACK_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uAlpha: { value: 0 }, uHeat: { value: 0 }, uSeed: { value: i * 3.7 }, uT: { value: 0 }, uRim: { value: 0 } } });
      const mesh = new THREE.Mesh(pg, mat); mesh.rotation.x = -Math.PI / 2; mesh.visible = false; mesh.renderOrder = 4; mesh.frustumCulled = false; this.group.add(mesh); this.owned.push(mat);
      this.decals.push({ mesh, mat, age: 0, dur: 1, hold: 0, heat0: 0, on: false, kind: 'scar', ready: 0 });
    }
    // glowing crack ribbons (earthshaker) and the rock spikes
    for (let i = 0; i < MAX_LINES; i++) {
      const geo = new THREE.BufferGeometry(), pos = new Float32Array(MAX_PTS * 2 * 3);
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
      const idx: number[] = []; for (let k = 0; k < MAX_PTS - 1; k++) { const a = k * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } geo.setIndex(idx);
      const mat = new THREE.MeshBasicMaterial({ color: 0xff6a1a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, opacity: 0 });
      const mesh = new THREE.Mesh(geo, mat); mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 5; this.group.add(mesh); this.owned.push(geo, mat);
      this.ribbons.push({ mesh, geo, pos, line: null, frac: [], age: 0, seconds: 1, strike: -1, on: false });
    }
    const sg = new THREE.ConeGeometry(0.42, 1, 6, 1), sm = new THREE.MeshStandardMaterial({ color: 0x5b5249, roughness: 0.95, flatShading: true }); this.owned.push(sg, sm);
    for (let i = 0; i < tier.spikes; i++) { const mesh = new THREE.Mesh(sg, sm); mesh.visible = false; mesh.castShadow = false; this.group.add(mesh); this.spikes.push({ mesh, age: 0, on: false, h: 2, delay: 0 }); }
    {   // acid: pooled globs (spheres) and bubbling puddles
      const gg = new THREE.SphereGeometry(0.55, 10, 8), gm = new THREE.MeshBasicMaterial({ color: 0x8cf03a }); this.owned.push(gg, gm);
      for (let i = 0; i < 4; i++) { const mesh = new THREE.Mesh(gg, gm); mesh.visible = false; mesh.frustumCulled = false; this.group.add(mesh); this.globs.push({ mesh, on: false, age: 0, dur: 1, from: [0, 0, 0], to: [0, 0, 0], arc: 2, trail: 0 }); }
      for (let i = 0; i < 4; i++) {
        const mat = new THREE.ShaderMaterial({ vertexShader: CRACK_VERT, fragmentShader: PUDDLE_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uA: { value: 0 }, uT: { value: 0 }, uSeed: { value: i * 5.3 } } });
        const mesh = new THREE.Mesh(pg, mat); mesh.rotation.x = -Math.PI / 2; mesh.visible = false; mesh.renderOrder = 4; mesh.frustumCulled = false; this.group.add(mesh); this.owned.push(mat);
        this.puddles.push({ mesh, mat, age: 0, on: false });
      }
    }
    if (tier.light) { this.light = new THREE.PointLight(EMBER, 0, 22, 1.7); this.light.castShadow = false; this.group.add(this.light); this.flash = new THREE.PointLight(0xffb070, 0, 26, 1.8); this.flash.castShadow = false; this.group.add(this.flash); }
    const em = new THREE.SpriteMaterial({ map: softTexture(), color: RED, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }); this.eyeMat = em; this.owned.push(em);
    for (let i = 0; i < 2; i++) { const s = new THREE.Sprite(em); s.visible = false; this.group.add(s); this.eyes.push(s); }
    if (typeof window !== 'undefined' && typeof fetch !== 'undefined') void this.load();
    this.unsub = subscribe ? subscribe(m => this.onMessage(m)) : null;
  }

  private async load(): Promise<void> {
    const kit = await loadKillerKit();
    if (!kit || this.disposed) return;
    this.build(kit);
  }
  /** Attach the rig (also called directly by tests with a synthetic kit). */
  build(kit: KillerKit): void {
    this.kit = kit;
    const rig = new kit.rig(kit.asset as never, GORGATH_SCALE / kit.heightM, this.quality);   // relative scale: 2 = 4.8 m
    this.rig = rig; this.group.add(rig.root);
    rig.root.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.frustumCulled = false; const s = m.material as THREE.MeshStandardMaterial; if (s && 'emissive' in s) { const c = s.clone(); this.mats.push(c); m.material = c; } } });
    this.applyRig(0);
  }
  private timing(a: Exclude<KillerAction, 'none'>): ClipTiming { return timingOf(this.kit?.clips, a); }

  // ───────── messages ─────────
  /** Feed an `isl_boss` message (anything else is ignored). */
  onMessage(m: unknown): void {
    const r = m as IslandsRuntimeS2C;
    if (!r || r.t !== 'isl_boss' || r.boss !== KILLER_CROC_ID) return;
    this.follow.feed(r);   // (the first message snaps the goal; the intro charge below then runs the body there)
    if (!this.engaged) { this.engaged = true; this.charging = true; this.arrived = false; this.chargeSpeed = Math.max(9, Math.hypot(this.pos.x - r.x, this.pos.z - r.z) / 1.2); }
    const frac = r.maxHp > 0 ? r.hp / r.maxHp : 1;
    if (this.hpSeen && this.dying < 0 && tookHit(this.hp, frac, r.maxHp)) this.hitFlash.trigger();   // a successful hit: a white flash, no flinch
    this.hpSeen = true; this.hp = frac; if (r.phase) this.phase = r.phase;
    if (r.event && (r.event as { t?: string }).t !== 'pos') this.handle(r.event as never);
  }
  handle(ev: { t: string; attack?: string; seconds?: number; radius?: number; marks?: Pt[]; rMark?: number; chained?: boolean; phase?: number }): void {
    if (ev.t === 'defeated') { this.dying = 0; this.act = null; this.roar = null; this.flashK = 1; this.quake(shakeOf('defeated')); return; }
    if (this.dying >= 0) return;
    if (ev.t === 'phase') {
      this.phase = ev.phase ?? this.phase; this.act = null;
      this.roar = { t: 0, dur: 2.5, timing: this.timing('roar'), shock: this.phase >= 2, fired: false, kind: 'phase' };
      return;
    }
    const attack = ev.attack ?? '';
    if (ev.t === 'telegraph') {
      if (attack === 'intro') { if (!this.charging) this.roar = { t: 0, dur: Math.max(1, ev.seconds ?? 2), timing: this.timing('roar'), shock: false, fired: false, kind: 'intro' }; return; }
      const action = swingFor(attack); if (!action) return;
      this.roar = null;
      const seconds = Math.max(0.2, ev.seconds ?? 1);
      this.act = { attack, action, seconds, t: 0, timing: this.timing(action as Exclude<KillerAction, 'none'>), radius: ev.radius ?? 5, struck: false, chained: !!ev.chained, lock: seconds - 0.18, spits: [] };
      if (attack === 'earthshaker') this.startCracks(ev.marks ?? [], ev.rMark ?? 2.2, seconds);
      else if (attack === 'acid_spit') this.startSpit(ev.marks ?? [], ev.rMark ?? 3, seconds);
    } else if (ev.t === 'strike') {
      if (this.act && this.act.attack === attack) { this.act.struck = true; this.act.t = Math.max(this.act.t, this.act.seconds); }
      this.strikeFx(attack, ev.radius ?? 5, ev.marks ?? [], ev.rMark ?? 2.2);
    }
  }

  // ───────── effects ─────────
  private quake(peak: number, dur = 0.7): void { this.shakeQ.push({ age: 0, peak, dur }); }
  private fwd(out: THREE.Vector3, d: number): THREE.Vector3 { return out.set(this.pos.x + Math.sin(this.yaw) * d, this.floor, this.pos.z + Math.cos(this.yaw) * d); }
  private decal(x: number, z: number, r: number, kind: 'sigil' | 'scar', dur: number, heat: number, rim = 0): Decal {
    const d = this.decals.find(q => !q.on) ?? this.decals[0];
    d.on = true; d.age = 0; d.dur = dur; d.kind = kind; d.heat0 = heat; d.ready = 0;
    d.mesh.position.set(x, this.floor + 0.07 + (kind === 'sigil' ? 0.01 : 0), z); d.mesh.scale.setScalar(r * 1.15); d.mesh.visible = true;
    d.mat.uniforms.uRim.value = rim; d.mat.uniforms.uSeed.value = x * 1.3 + z * 0.7; return d;
  }
  private hand(i: 0 | 1, out: THREE.Vector3): THREE.Vector3 {
    const h = this.rig?.root.getObjectByName(i ? 'hand_R' : 'hand_L'); if (h) return h.getWorldPosition(out);
    return this.fwd(out, 2.2 * GORGATH_SCALE / 4.8).add(this.tmp2.set(Math.cos(this.yaw) * (i ? -1 : 1) * 0.8, 0, -Math.sin(this.yaw) * (i ? -1 : 1) * 0.8));
  }
  /** Acid spit: sigils on the marks now; the globs are launched from the mouth so that they land at the strike (see update()). */
  private startSpit(marks: Pt[], rMark: number, seconds: number): void {
    if (!this.act) return;
    for (const m of marks) { const d = this.decal(m.x, m.z, rMark, 'sigil', seconds + 0.9, 0.2, 1); d.hold = seconds; d.mat.uniforms.uSeed.value = m.x + m.z; }
    const o = this.mouth(this.tmp);
    this.act.spits = planAcidGlobs({ x: o.x, z: o.z }, marks, seconds).map(g => ({ ...g, done: false }));
    this.flashK = Math.max(this.flashK, 0.4);
  }
  /** Mouth: in front of the head bone. */
  private mouth(out: THREE.Vector3): THREE.Vector3 {
    this.head(out); const s = GORGATH_SCALE; out.x += Math.sin(this.yaw) * 0.22 * s; out.z += Math.cos(this.yaw) * 0.22 * s; out.y -= 0.03 * s; return out;
  }
  private launchGlob(mark: Pt, dur: number): void {
    const g = this.globs.find(q => !q.on); if (!g) return;
    const o = this.mouth(this.tmp), d = Math.hypot(mark.x - o.x, mark.z - o.z);
    g.on = true; g.age = 0; g.dur = dur; g.from = [o.x, o.y, o.z]; g.to = [mark.x, this.floor + 0.3, mark.z]; g.arc = acidArcHeight(d); g.trail = 0; g.mesh.visible = true; g.mesh.position.copy(o);
    this.fx.puff(o.x, o.y, o.z, { count: 4, spread: 0.7, size: 0.7, life: 0.7, color: 0x9be04a, opacity: 0.5, up: 0.3 }, this.clock);
  }
  private splash(x: number, z: number, r: number): void {
    const y = this.floor, tier = GORGATH_TIERS[this.quality];
    this.fx.ring(x, y, z, r * 0.25, r, 0.5, 0x9be04a, 0.85, true); this.fx.puff(x, y, z, { count: 7, spread: 2.2, size: 1.0, life: 1.0, color: 0x8fd23c, opacity: 0.5, up: 0.7 }, x + z);
    if (tier.embers) this.fx.embers(x, y + 0.2, z, tier.embers, x - z, 0x9bff3a);
    const pd = this.puddles.find(q => !q.on) ?? this.puddles[0];
    if (pd) { pd.on = true; pd.age = 0; pd.mesh.position.set(x, y + 0.06, z); pd.mesh.scale.setScalar(r * 1.15); pd.mesh.visible = true; }
    this.flashK = Math.max(this.flashK, 0.7); if (this.flash) this.flash.position.set(x, y + 1.4, z);
  }
  private startCracks(marks: Pt[], rMark: number, seconds: number): void {
    const o = this.hand(0, this.tmp), origin = { x: o.x, z: o.z };
    const lines = planEarthCracks({ x: this.pos.x + Math.sin(this.yaw) * 2.4, z: this.pos.z + Math.cos(this.yaw) * 2.4 }, marks, 0.3, Math.floor(origin.x * 3));
    lines.slice(0, MAX_LINES).forEach((ln, i) => {
      const rb = this.ribbons[i]; rb.line = ln; rb.on = true; rb.age = 0; rb.seconds = seconds; rb.strike = -1; rb.mesh.visible = true; (rb.mesh.material as THREE.MeshBasicMaterial).opacity = 0;
      let acc = 0; rb.frac = ln.path.map((p, k) => { if (k) acc += Math.hypot(p.x - ln.path[k - 1].x, p.z - ln.path[k - 1].z); return acc; }); const tot = acc || 1; rb.frac = rb.frac.map(v => v / tot);
      for (const m of ln.marks) { const d = this.decal(m.x, m.z, rMark, 'sigil', seconds + 0.9, 0.2, 1); d.hold = seconds; }
    });
    this.flashK = Math.max(this.flashK, 0.5);
  }
  private strikeFx(attack: string, radius: number, marks: Pt[], rMark: number): void {
    const kind = bossFxOf(attack), p = this.pos, s = GORGATH_SCALE / 4.8, y = this.floor;
    const tier = GORGATH_TIERS[this.quality], seed = p.x * 0.7 + p.z + this.clock;
    this.quake(shakeOf(attack));
    if (kind === 'ground_slam') {
      const at = this.fwd(this.tmp, 3.0 * s);
      this.fx.ring(at.x, y, at.z, 0.8, radius * 0.95, 0.65); this.fx.ring(at.x, y, at.z, 0.4, radius * 0.6, 0.45, 0xb9a98e, 0.5);
      this.fx.puff(at.x, y, at.z, { count: 16, spread: 4.2, size: 1.6, life: 1.5 }, seed);
      if (tier.chips) this.fx.chips(at.x, y, at.z, tier.chips, 7, seed);
      this.decal(at.x, at.z, radius * 0.62, 'scar', 9, 0.65).hold = 3.5;
      this.flashK = Math.max(this.flashK, 1); if (this.flash) this.flash.position.set(at.x, y + 1.6, at.z);
    } else if (kind === 'arc_sweep') {
      this.fx.arc(p.x, y, p.z, this.yaw, radius * 0.25, radius, 0.45); this.fx.arc(p.x, y, p.z, this.yaw, radius * 0.15, radius * 0.8, 0.55, 0xfff1d6, 0.4);
      const at = this.fwd(this.tmp, radius * 0.6); this.fx.puff(at.x, y, at.z, { count: 10, spread: 3.4, size: 1.3, up: 0.5 }, seed);
    } else if (kind === 'backhand') {
      this.fx.arc(p.x, y, p.z, this.yaw + 0.5, radius * 0.3, radius, 0.3); const at = this.fwd(this.tmp, radius * 0.5); this.fx.puff(at.x, y, at.z, { count: 6, spread: 2, size: 0.9, up: 0.4, life: 0.9 }, seed);
    } else if (kind === 'acid_spit') {
      // (the globs land on their own clock: the launch was timed to arrive now) make sure any that have not left yet go, and fire the rest of the splashes
      if (this.act) for (const sp of this.act.spits) if (!sp.done) { sp.done = true; this.launchGlob(sp.mark, 0.25); }
      for (const d of this.decals) if (d.on && d.kind === 'sigil') { d.hold = 0; d.age = Math.max(d.age, d.dur - 1.0); d.heat0 = 1; }
    } else if (kind === 'earthshaker') {
      this.startSpikes(marks, rMark, tier.chips);
      for (const rb of this.ribbons) if (rb.on) rb.strike = 0;
      for (const d of this.decals) if (d.on && d.kind === 'sigil') { d.hold = 0; d.age = Math.max(d.age, d.dur - 1.2); d.heat0 = 1; }
    }
  }
  private startSpikes(marks: Pt[], rMark: number, chips: number): void {
    marks.forEach((m, k) => {
      for (let j = 0; j < 3; j++) {
        const sp = this.spikes.find(q => !q.on); if (!sp) break;
        const a = (k * 2.1 + j * 2.09), r = j === 0 ? 0 : rMark * 0.55;
        sp.on = true; sp.age = 0; sp.delay = 0.04 * k + 0.03 * j; sp.h = (j === 0 ? 2.6 : 1.7) * (0.85 + 0.3 * Math.abs(Math.sin(k * 7.1 + j))); sp.mesh.scale.set(1, 0.01, 1);
        sp.mesh.position.set(m.x + Math.cos(a) * r, this.floor, m.z + Math.sin(a) * r); sp.mesh.rotation.set(Math.sin(k + j) * 0.25, a, Math.cos(k * j) * 0.25); sp.mesh.visible = false;
      }
      this.fx.puff(m.x, this.floor, m.z, { count: 7, spread: 2.4, size: 1.1, life: 1.2 }, m.x + m.z);
      if (chips) this.fx.chips(m.x, this.floor, m.z, Math.ceil(chips / 2), 6, m.x - m.z);
      this.fx.ring(m.x, this.floor, m.z, rMark * 0.3, rMark, 0.5, 0xff9a40, 0.8, true);
    });
    this.flashK = Math.max(this.flashK, 0.9);
    if (this.flash && marks.length) this.flash.position.set(marks[marks.length - 1].x, this.floor + 1.5, marks[marks.length - 1].z);
  }

  // ───────── per frame ─────────
  /** Per frame while the cave is shown. `own` = the local player (he turns to face them). */
  update(t: number, dt: number, own: { x: number; z: number } | null, camera?: THREE.Camera, _daylight = 0): void {
    void t;
    if (this.disposed) return;
    dt = Math.min(0.1, Math.max(0, dt)); this.clock += dt;
    this.ownPos = own;
    // where to stand: the intro charge runs the body from the throne to the server's position, after that the follower glides him (critically damped,
    // extrapolated by the 5 Hz speed / yaw); he never snaps and always stands on the floor where he is
    const goal = this.follow.goal;
    let moveSpeed = 0;
    if (this.dying >= 0) { /* the body stays where it fell */ }
    else if (this.charging) {
      const to = this.tmp.set(goal.x - this.pos.x, 0, goal.z - this.pos.z), dist = to.length();
      if (dist > 0.25 && !this.roar) {
        moveSpeed = Math.min(this.chargeSpeed, dist / Math.max(dt, 1e-3)); this.pos.addScaledVector(to, moveSpeed * dt / dist);
        this.yaw = turn(this.yaw, Math.atan2(to.x, to.z), 6, dt);
      }
      if (dist <= 0.5) { this.charging = false; this.follow.warp(this.pos.x, this.pos.z); }
    } else if (this.engaged) {
      this.follow.update(dt, 5); this.pos.x = this.follow.x; this.pos.z = this.follow.z; moveSpeed = this.follow.speed;
    }
    this.floor += (this.floorAt(this.pos.x, this.pos.z) - this.floor) * Math.min(1, dt * 8); this.pos.y = this.floor;
    if (this.arrivedPending()) { this.arrived = true; if (!this.roar && !this.act) this.roar = { t: 0, dur: 2, timing: this.timing('roar'), shock: false, fired: false, kind: 'intro' }; this.quake(0.35, 0.5); this.fx.puff(this.pos.x, this.floor, this.pos.z, { count: 10, spread: 4, size: 1.4 }, 3); }
    const frenzy = this.phase >= 3 && this.dying < 0;
    this.frenzy += ((frenzy ? 1 : 0) - this.frenzy) * Math.min(1, dt * (frenzy ? 1.2 : 2));
    if (this.dying < 0 && !this.charging && !this.roar && this.follow.wanted !== null) this.yaw = this.follow.yaw;   // the server's heading
    else if (own && this.dying < 0 && !this.charging && !(this.act && (this.act.struck || this.act.t >= this.act.lock))) {
      const rate = this.act ? 3.2 : this.engaged ? 1.6 + 0.9 * this.frenzy : 0.45;
      this.yaw = turn(this.yaw, Math.atan2(own.x - this.pos.x, own.z - this.pos.z), rate, dt);
    }
    // action: dead > roar > swing
    let action: KillerAction = 'none', actionT = 0;
    if (this.dying >= 0) {
      this.dying += dt; const tm = this.timing('dead'); action = 'dead'; actionT = Math.min(this.dying, tm.duration);
      this.glow = Math.max(0, 1 - this.dying / 3.5);
      if (!this.dustSettled && this.dying >= tm.impact) { this.dustSettled = true; this.fx.puff(this.pos.x, this.floor, this.pos.z, { count: 14, spread: 5.5, size: 3.2, life: 6.5, opacity: 0.32, up: 0.45, gravity: -0.04 }, 9); this.fx.ring(this.pos.x, this.floor, this.pos.z, 1, 9, 1.1); this.quake(0.45, 1.0); }
      if (this.dying > 2.4 && this.dying < 6 && Math.floor(this.dying * 5) !== Math.floor((this.dying - dt) * 5)) this.fx.puff(this.pos.x + (Math.random() - 0.5) * 5, this.floor, this.pos.z + (Math.random() - 0.5) * 5, { count: 2, spread: 1.2, size: 2.2, life: 4, opacity: 0.18, up: 0.2, gravity: -0.02 }, this.dying);
    } else if (this.roar) {
      const r = this.roar; r.t += dt; action = 'roar'; actionT = Math.min(r.t, r.timing.duration);
      if (!r.fired && actionT >= r.timing.impact - 1e-3) {
        r.fired = true; this.fx.puff(this.pos.x, this.floor, this.pos.z, { count: 12, spread: 5, size: 1.6, life: 1.6 }, 5);
        if (r.kind === 'phase') { this.fx.ring(this.pos.x, this.floor, this.pos.z, 1.5, 15, 0.9, 0xffc890, 0.8, true); this.fx.ring(this.pos.x, this.floor, this.pos.z, 1, 9, 0.7); this.quake(shakeOf('phase'), 1.6); this.rain(PEBBLES[this.quality]); this.flashK = 1; }
        else this.quake(0.4, 1.0);
      }
      if (r.t >= Math.min(r.dur, r.timing.duration)) this.roar = null;
    } else if (this.act) {
      const a = this.act; a.t += dt; action = a.action; actionT = actionClipTime(a.t, a.seconds, a.timing);
      for (const sp of a.spits) if (!sp.done && a.t >= sp.launchAt) { sp.done = true; this.launchGlob(sp.mark, sp.dur); }
      if (actionFinished(a.t, a.seconds, a.timing) || a.t > a.seconds + a.timing.duration) this.act = null;
    }
    const speed = action === 'none' ? killerPace(moveSpeed) : 0;
    // the shudder of a dying giant, and the footsteps of a living one
    const shudder = this.dying >= 0 ? Math.sin(this.clock * 40) * 0.12 * Math.max(0, 1 - Math.abs(this.dying - 1.3) / 1.0) * (this.dying > 0.4 ? 1 : 0) : 0;
    if (action === 'none' && moveSpeed > 1 && this.dying < 0) { this.stepAt -= dt * moveSpeed; if (this.stepAt <= 0) { this.stepAt = 4.2; this.fx.puff(this.pos.x, this.floor, this.pos.z, { count: 4, spread: 1.8, size: 1.1, opacity: 0.4 }, this.clock); this.quake(0.1, 0.3); } }
    this.look.action = action; this.look.actionT = actionT; this.look.speed = speed;
    this.rig?.root.position.set(this.pos.x + shudder, this.floor, this.pos.z + shudder * 0.6);
    if (this.rig) this.rig.root.rotation.y = this.yaw;
    if (camera) this.rig?.setLod?.(camera.position.distanceTo(this.rig.root.position));
    this.rig?.update(dt, { speed, action, actionT });
    this.applyRig(dt);
    this.updateFx(dt);
  }
  /** The intro charge has just ended (set once by update()). */
  private arrivedPending(): boolean { return !this.charging && this.engaged && !this.arrived; }
  private floorAt(x: number, z: number): number {
    try { const y = caveFloorY(this.cave, x, z); return Number.isFinite(y) ? y : this.anchor.y; } catch { return this.anchor.y; }
  }
  private applyRig(_dt: number): void {
    // the red of the frenzy and the heat of the fight on the body; fades with the glow after death
    const k = (0.28 * this.frenzy + 0.08 * (this.look.heat)) * this.glow;
    const f = this.hitK * 0.9;   // successful hit: a short white pulse
    for (const m of this.mats) { m.emissive.setRGB(1.0 * k + f, 0.12 * k + f, 0.04 * k + f); m.emissiveIntensity = k > 0.001 || f > 0.001 ? 1 + this.hitK * 0.6 : 0; }
  }
  private rain(count: number): void {
    if (!count) return;
    const R = (this.cave.arena?.r ?? 30) * 0.8;
    this.fx.fall(this.anchor.x, Math.min(this.roof - 0.3, this.floor + 14), this.anchor.z, R, count, this.clock, this.floor);
    this.fx.puff(this.anchor.x, this.floor + 4, this.anchor.z, { count: 6, spread: R * 0.5, size: 3, life: 2.5, opacity: 0.2, up: -0.2, gravity: -0.1 }, 2);
  }
  private head(out: THREE.Vector3): THREE.Vector3 {
    const h = this.rig?.root.getObjectByName('head');
    if (h) return h.getWorldPosition(out);
    return out.set(this.pos.x, this.floor + 0.9 * GORGATH_SCALE * 0.9, this.pos.z);
  }
  private updateFx(dt: number): void {
    const tier = GORGATH_TIERS[this.quality], t = this.clock;
    // camera shake: the strongest of the queued jolts
    let amp = 0; for (const q of this.shakeQ) { q.age += dt; amp = Math.max(amp, shakeAmp(q.age, q.peak, q.dur)); }
    this.shakeQ = this.shakeQ.filter(q => q.age < q.dur);
    if (this.ownPos) amp *= Math.max(0.35, shakeFalloff(Math.hypot(this.ownPos.x - this.pos.x, this.ownPos.z - this.pos.z), 10, 50));   // a blow far from the viewer shakes less
    this.look.shakeNow = amp; if (amp > 0.005) this.shake?.(amp);
    this.hitK = this.hitFlash.update(dt);
    // decals
    let heat = 0;
    for (const d of this.decals) {
      if (!d.on) continue;
      d.age += dt; const u = d.age / d.dur;
      if (u >= 1) { d.on = false; d.mesh.visible = false; continue; }
      d.mat.uniforms.uT.value = t;
      if (d.kind === 'sigil') {
        d.mat.uniforms.uAlpha.value = Math.min(1, d.age / 0.25) * (u > 0.8 ? (1 - u) / 0.2 : 1);
        d.mat.uniforms.uHeat.value = d.hold > 0 ? 0.25 + 0.55 * smooth01(d.age / d.hold) : 1;
        d.mat.uniforms.uRim.value = d.hold > 0 ? 1 : 0.2; heat = Math.max(heat, d.mat.uniforms.uHeat.value as number);
      } else {
        const cool = smooth01((d.age - d.hold) / 3.5);
        d.mat.uniforms.uAlpha.value = Math.min(1, d.age / 0.08) * (1 - smooth01((u - 0.7) / 0.3));
        d.mat.uniforms.uHeat.value = d.heat0 * (1 - cool); heat = Math.max(heat, d.heat0 * (1 - cool) * 0.6);
      }
    }
    // crack ribbons
    for (const rb of this.ribbons) {
      if (!rb.on || !rb.line) continue;
      rb.age += dt;
      const front = smooth01(rb.age / (rb.seconds * 0.92)), mat = rb.mesh.material as THREE.MeshBasicMaterial;
      const path = rb.line.path, n = Math.min(path.length, MAX_PTS);
      const pre = pathPrefix(path, front), last = pre[pre.length - 1];
      for (let i = 0; i < MAX_PTS; i++) {
        const src = i < n ? (rb.frac[i] <= front ? path[i] : last) : path[n - 1];
        const nxt = path[Math.min(n - 1, i + 1)], prv = path[Math.min(n - 1, Math.max(0, i - 1))];
        let dx = nxt.x - prv.x, dz = nxt.z - prv.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
        const w = (0.34 * (1 - 0.5 * (i / n))) * (1 + 0.25 * Math.sin(t * 14 + i));
        rb.pos.set([src.x - dz * w, this.floor + 0.09, src.z + dx * w, src.x + dz * w, this.floor + 0.09, src.z - dx * w], i * 6);
      }
      (rb.geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      const struck = rb.strike >= 0; if (struck) rb.strike += dt;
      mat.opacity = (struck ? Math.max(0, 0.9 - rb.strike * 0.5) : Math.min(1, rb.age / 0.15) * (0.75 + 0.25 * Math.sin(t * 18))) * this.glow;
      heat = Math.max(heat, mat.opacity);
      if (struck && rb.strike > 1.8) { rb.on = false; rb.mesh.visible = false; }
      if (!struck && rb.age > rb.seconds + 1.2) { rb.on = false; rb.mesh.visible = false; }
      if (this.light && !struck) { this.light.position.set(last.x, this.floor + 1.0, last.z); }
    }
    // acid globs: a parabola from the mouth to the mark, a green trail; the splash and puddle where it lands
    for (const g of this.globs) {
      if (!g.on) continue;
      g.age += dt; const u = g.age / g.dur;
      if (u >= 1) { g.on = false; g.mesh.visible = false; this.splash(g.to[0], g.to[2], 2.6); continue; }
      const p = arcPoint(g.from, g.to, u, g.arc); g.mesh.position.set(p[0], p[1], p[2]); g.mesh.scale.setScalar(1 + 0.15 * Math.sin(t * 30 + p[0]));
      g.trail -= dt; if (g.trail <= 0) { g.trail = 0.05; this.fx.puff(p[0], p[1], p[2], { count: 1, spread: 0.3, size: 0.6, life: 0.5, color: 0x8fd23c, opacity: 0.45, up: 0.1 }, t + u); }
      heat = Math.max(heat, 0.5);
    }
    for (const pd of this.puddles) {
      if (!pd.on) continue;
      pd.age += dt; const dur = 3.4;
      if (pd.age >= dur) { pd.on = false; pd.mesh.visible = false; continue; }
      pd.mat.uniforms.uT.value = t; pd.mat.uniforms.uA.value = Math.min(1, pd.age / 0.15) * (1 - smooth01((pd.age - 2.4) / 1.0));
    }
    // spikes
    for (const sp of this.spikes) {
      if (!sp.on) continue;
      sp.age += dt; const a = sp.age - sp.delay;
      if (a < 0) continue;
      sp.mesh.visible = true;
      const up = a < 0.12 ? smooth01(a / 0.12) : 1 - smooth01((a - 1.1) / 0.5);
      if (a > 1.7) { sp.on = false; sp.mesh.visible = false; continue; }
      sp.mesh.scale.set(1, Math.max(0.01, sp.h * up), 1); sp.mesh.position.y = this.floor + 0.5 * sp.h * up - 0.05;
    }
    // frenzy: red eyes, steam and embers from the nostrils
    const eyeOn = this.frenzy > 0.05 && this.rig !== null;
    if (this.eyeMat) this.eyeMat.opacity = this.frenzy * this.glow * (0.8 + 0.2 * Math.sin(t * 9));
    if (eyeOn) {
      const h = this.head(this.tmp), s = GORGATH_SCALE, fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
      this.eyes.forEach((e, i) => { e.visible = true; e.position.set(h.x + fx * 0.14 * s + fz * (i ? -1 : 1) * 0.07 * s, h.y + 0.06 * s, h.z + fz * 0.14 * s - fx * (i ? -1 : 1) * 0.07 * s); e.scale.setScalar(0.09 * s); });
      this.steamAt -= dt;
      if (this.steamAt <= 0 && this.dying < 0) {
        this.steamAt = 0.16;
        const nx = h.x + fx * 0.28 * s, nz = h.z + fz * 0.28 * s, ny = h.y - 0.02 * s;
        if (tier.steam) this.fx.puff(nx, ny, nz, { count: 2, spread: 0.6, size: 0.55, up: 0.9, life: 0.9, opacity: 0.28, color: 0xdfe6ea, gravity: 0.2 }, t);
        if (tier.embers) this.fx.embers(nx, ny, nz, tier.embers > 3 ? 2 : 1, t);
      }
    } else for (const e of this.eyes) e.visible = false;
    this.look.heat = heat;
    // the two lights: the ember glow follows the heat, the flash follows impacts
    this.flashK = Math.max(0, this.flashK - dt * 3.2);
    if (this.flash) this.flash.intensity = this.flashK * 30;
    if (this.light) {
      if (!this.ribbons.some(r => r.on && r.strike < 0)) { const h = this.head(this.tmp); this.light.position.set(h.x, h.y - 1, h.z); }
      this.light.color.copy(EMBER).lerp(RED, this.frenzy);
      this.light.intensity = (6 * this.frenzy + 16 * heat) * this.glow;
    }
    this.fx.update(dt);
  }

  dispose(): void {
    this.disposed = true;
    this.unsub?.(); this.unsub = null;
    this.rig?.dispose(); this.rig = null;
    for (const m of this.mats) m.dispose();
    for (const o of this.owned) o.dispose();
    this.fx.dispose();
    this.group.removeFromParent();
  }
}

function turn(yaw: number, target: number, rate: number, dt: number): number {
  let d = (target - yaw) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2;
  const step = rate * Math.max(0, dt);
  return Math.abs(d) <= step ? yaw + d : yaw + Math.sign(d) * step;
}

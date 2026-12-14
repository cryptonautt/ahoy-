// Fenrath the Moonfang, boss of Turtle Cove (crescent_bay.moonfang_den, "Moonfang's Den"): a 6.5 m werewolf warlord (public/models/boss/werewolf.glb,
// built by scripts/build-werewolf.mjs from the user's wolf_guy.glb: a biped skeleton with authored clips idle / claw / maul / whirl / howl / leap / rake /
// hurt / death). Mounted in the cave interior exactly like Gorgath (gorgath-view.ts) and driven only by `isl_boss` messages: the server decides, this
// draws.
//   * he stands at the arena centre, breathing, until the fight starts; the first message plays the rise (the howl clip stretched over 4 s);
//   * telegraph: the swing clip starts with the event with its wind-up stretched to `event.seconds`, so the claws land exactly at the strike; he keeps
//     turning to you until just before it. A glowing TRAIL runs between his hands through the claw swings, the maul and the whirl;
//   * strike: claw = a fan of cold sparks; maul = both fists in the floor: a shock ring, a spectral geyser, a scorch and a heavy shake; whirl = a ring
//     racing out; howl barrage and the pack ring = pulsing moon sigils on the marks, then pillars of pale light; the rake = a stream of dust and gouges
//     rolling along the floor to the marks; the leap = he slides toward the landing, and the landing is a huge shock ring and a shake;
//   * phase change: the howl clip + a shock ring + grit falling from the roof; phase 3 (frenzy): red eyes, embers and a red glow on his coat;
//   * roaming: the server walks him round the arena (x/z in every message, `pos` events at 5 Hz); BossFollower (boss-motion.ts) glides him there, the
//     walk clip (blended with idle by ground speed, rate = speed / stride) plays while he moves, effects are drawn at his live position;
//     moon_lance (his ranged skill): the rake clip, then a line of moonlight spikes erupting outward from him along the marks;
//   * hit: no stagger, the coat flashes white for ~0.12 s when his hp drops; defeat: the death clip, the glow fades, dust settles.
// Budget: at most two dynamic lights (moon glow + impact flash), none on low; sigils, columns and the trail are pooled meshes.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { caveFloorY, caveRoofY, MOONFANG_ID, type CaveDef, type IslandsRuntimeS2C } from '@ahoy/shared';
import type { Quality } from '../state/store';
import { arenaAnchors } from './cave-arena';
import { DustFx, softTexture } from './hushwater-fx';
import { PEBBLES, shakeAmp, shakeFalloff } from './hushwater-fight';
import { BossFollower, HitFlash, tookHit, walkBlend, walkRate } from './boss-motion';
import { WEREWOLF_BONES, WEREWOLF_CLIPS, WEREWOLF_HEIGHT_M, WEREWOLF_URLS } from './werewolf-boss-data';
import { BladeTrail, WOLF_FADE, actionClipTime, actionFinished, breathPoints, columnDelay, lanceBeam, lanceSpikes, SIGIL_ATTACKS, wolfClipFor, wolfFxOf, wolfHeat, wolfShake, smooth01, timingOfClip, trailStrength, trailWindow, type ClipTable, type ClipTiming, type WolfAction, type WolfClip } from './moonfang-plan';

export { WEREWOLF_HEIGHT_M } from './werewolf-boss-data';
export const MOONFANG_TIERS: Record<Quality, { light: boolean; sigils: number; columns: number; dust: number; chips: number; embers: number; trail: boolean }> = {
  low: { light: false, sigils: 4, columns: 6, dust: 40, chips: 0, embers: 0, trail: false },
  medium: { light: true, sigils: 6, columns: 10, dust: 72, chips: 8, embers: 3, trail: true },
  high: { light: true, sigils: 8, columns: 14, dust: 110, chips: 14, embers: 5, trail: true },
};
const FIRE = new THREE.Color(0.45, 0.68, 1.0), RAGE = new THREE.Color(1.0, 0.16, 0.06);   // moon-blue, and the frenzy's red
const TRAIL_CAP = 24;

interface Asset { scene: THREE.Object3D; clips: THREE.AnimationClip[] }
const cache = new Map<string, Promise<Asset | null>>();
const canFetch = (): boolean => typeof window !== 'undefined' && typeof document !== 'undefined' && typeof fetch !== 'undefined';
export function loadMoonfangAsset(q: Quality): Promise<Asset | null> {
  const url = WEREWOLF_URLS[q];
  let p = cache.get(url);
  if (!p) {
    p = (async () => {
      if (!canFetch()) return null;
      const res = await fetch(url); if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const g = await new GLTFLoader().parseAsync(await res.arrayBuffer(), '');
      g.scene.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.frustumCulled = false; });
      return { scene: g.scene, clips: g.animations };
    })().catch(err => { console.warn(`[moonfang] ${url} failed to load; Fenrath the Moonfang will not be drawn.`, err); return null; });
    cache.set(url, p);
  }
  return p;
}
export function resetMoonfangAsset(): void { cache.clear(); }

const SIGIL_VERT = `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;
/** A moon sigil: a danger rim at exactly r = 1 (the plane is 1.12 of it), an inner ring, rotating flame spokes and a hot core. */
const SIGIL_FRAG = `uniform float uK, uT, uA; varying vec2 vP;
void main(){
  float r = length(vP) * 1.12, ang = atan(vP.y, vP.x);
  if (r > 1.08) discard;
  float edge = smoothstep(0.88, 1.0, r) * (1. - smoothstep(1.0, 1.06, r));
  float ring2 = exp(-pow((r - 0.6 * uK) / 0.045, 2.));
  float spokes = smoothstep(0.5, 0.85, sin(ang * 10. - uT * 2.2 + r * 6.)) * smoothstep(0.1, 0.5, r) * (1. - smoothstep(0.6, 0.95, r)) * (0.4 + 0.6 * uK);
  float core = pow(max(0., 1. - r), 2.) * (0.25 + 0.6 * uK);
  float pulse = 0.75 + 0.25 * sin(uT * 10. * (0.5 + uK));
  vec3 col = mix(vec3(0.85, 0.95, 1.0), vec3(0.25, 0.5, 1.0), smoothstep(0.35, 1.0, r));
  float a = (edge * 1.15 + ring2 * 0.8 + spokes * 0.75 + core) * pulse * uA;
  if (a < 0.01) discard;
  gl_FragColor = vec4(col * a * 1.7, a);
}`;

interface Sigil { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; age: number; dur: number; hold: number; on: boolean }
interface Column { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; age: number; delay: number; h: number; r: number; on: boolean }
interface Active { attack: string; clip: Exclude<WolfAction, 'none'>; seconds: number; t: number; timing: ClipTiming; radius: number; struck: boolean; lock: number; slideTo: { x: number; z: number } | null }
interface Roar { t: number; dur: number; timing: ClipTiming; shock: boolean; fired: boolean; kind: 'intro' | 'phase' }
type Pt = { x: number; z: number };

export class MoonfangView {
  readonly group = new THREE.Group();
  readonly anchor = new THREE.Vector3();
  private floor = 0; private roof = 10;
  private root = new THREE.Group();
  private asset: THREE.Object3D | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private acts: Partial<Record<WolfClip, THREE.AnimationAction>> = {};
  private table: ClipTable = WEREWOLF_CLIPS;
  private idleT = 0; private actionWeight = 0; private lastAction: WolfAction = 'none';
  private mats: THREE.MeshStandardMaterial[] = [];
  private fx: DustFx;
  private sigils: Sigil[] = []; private columns: Column[] = [];
  private owned: { dispose(): void }[] = [];
  private light: THREE.PointLight | null = null; private flash: THREE.PointLight | null = null; private flashK = 0;
  private eyes: THREE.Sprite[] = []; private eyeMat: THREE.SpriteMaterial | null = null;
  private trail = new BladeTrail(TRAIL_CAP, 0.3); private trailMesh: THREE.Mesh | null = null; private trailGeo: THREE.BufferGeometry | null = null; private trailPos = new Float32Array(TRAIL_CAP * 2 * 3); private trailMat: THREE.MeshBasicMaterial | null = null;
  private pos = new THREE.Vector3(); private yaw = 0;
  private follow = new BossFollower(); private hitFlash = new HitFlash(0.12); private hitK = 0; private hpSeen = false;
  private walkW = 0; private walkT = 0; private ownPos: { x: number; z: number } | null = null;
  private lanceFx: { t: number; dur: number; spikes: ReturnType<typeof lanceSpikes>; i: number } | null = null; private beam: THREE.Mesh | null = null; private beamMat: THREE.MeshBasicMaterial | null = null; private beamT = -1; private beamLen = 1;
  private engaged = false; private clock = 0; private phase = 1; private hp = 1; private lastHurt = -9;
  private act: Active | null = null; private roar: Roar | null = null; private dying = -1; private dustSettled = false;
  private glow = 1; private frenzy = 0; private slide = { from: 0, x: 0, z: 0 };
  private shakeQ: { age: number; peak: number; dur: number }[] = [];
  private rakeFx: { t: number; dur: number; marks: Pt[] } | null = null;
  private unsub: (() => void) | null = null; private disposed = false;
  private tmp = new THREE.Vector3(); private tmp2 = new THREE.Vector3(); private tmp3 = new THREE.Vector3();
  /** The camera shake the world applies (amplitude 0..1 at the viewer); set by the cave layer. */
  shake: ((amp: number) => void) | null = null;
  /** Last effects (tests / debugging). */
  readonly look = { action: 'none' as WolfAction, clipT: 0, heat: 0, shakeNow: 0, trail: 0, slide: 0, speed: 0, walk: 0, hit: 0 };

  constructor(readonly cave: CaveDef, private quality: Quality, subscribe?: (cb: (m: unknown) => void) => () => void, shake?: (amp: number) => void) {
    this.group.name = 'moonfang';
    this.shake = shake ?? null;
    const an = arenaAnchors(cave);
    const cx = an?.centre.x ?? cave.arena?.x ?? 0, cz = an?.centre.z ?? cave.arena?.z ?? 0;
    this.floor = an?.centre.y ?? 0;
    this.roof = caveRoofY(cave, cx, cz);
    this.anchor.set(cx, this.floor, cz);
    this.pos.copy(this.anchor);
    this.follow.place(cx, cz);
    // he faces the way in (away from the throne) until somebody comes
    if (an) this.yaw = Math.atan2(cx - an.throne.x, cz - an.throne.z); else this.yaw = 0;
    this.follow.yaw = this.yaw;
    this.group.add(this.root);
    const tier = MOONFANG_TIERS[quality];
    this.fx = new DustFx(tier.dust, 5); this.group.add(this.fx.group);
    const pg = new THREE.PlaneGeometry(2, 2); this.owned.push(pg);
    for (let i = 0; i < tier.sigils; i++) {
      const mat = new THREE.ShaderMaterial({ vertexShader: SIGIL_VERT, fragmentShader: SIGIL_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uK: { value: 0 }, uT: { value: 0 }, uA: { value: 0 } } });
      const mesh = new THREE.Mesh(pg, mat); mesh.rotation.x = -Math.PI / 2; mesh.visible = false; mesh.renderOrder = 4; mesh.frustumCulled = false; this.group.add(mesh); this.owned.push(mat);
      this.sigils.push({ mesh, mat, age: 0, dur: 1, hold: 0, on: false });
    }
    const cg = new THREE.CylinderGeometry(0.75, 1, 1, 14, 1, true); cg.translate(0, 0.5, 0); this.owned.push(cg);
    for (let i = 0; i < tier.columns; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x6fa8ff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, opacity: 0 });
      const mesh = new THREE.Mesh(cg, mat); mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 5; this.group.add(mesh); this.owned.push(mat);
      this.columns.push({ mesh, mat, age: 0, delay: 0, h: 6, r: 2, on: false });
    }
    if (tier.trail) {
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(this.trailPos, 3).setUsage(THREE.DynamicDrawUsage));
      const col = new Float32Array(TRAIL_CAP * 2 * 4); geo.setAttribute('color', new THREE.BufferAttribute(col, 4).setUsage(THREE.DynamicDrawUsage));
      const idx: number[] = []; for (let k = 0; k < TRAIL_CAP - 1; k++) { const a = k * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } geo.setIndex(idx);
      geo.setDrawRange(0, 0);
      const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
      mat.onBeforeCompile = (s) => { s.vertexShader = s.vertexShader.replace('#include <color_pars_vertex>', 'attribute vec4 color;\nvarying vec4 vColor4;').replace('#include <color_vertex>', 'vColor4 = color;'); s.fragmentShader = s.fragmentShader.replace('#include <color_pars_fragment>', 'varying vec4 vColor4;').replace('#include <color_fragment>', 'diffuseColor *= vec4(vColor4.rgb, vColor4.a);'); };
      const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = 6; mesh.visible = false; this.group.add(mesh); this.owned.push(geo, mat);
      this.trailMesh = mesh; this.trailGeo = geo; this.trailMat = mat;
    }
    { // the moon lance's strip of light on the floor (one pooled quad)
      const bg = new THREE.PlaneGeometry(1, 1); bg.rotateX(-Math.PI / 2); this.owned.push(bg);
      const bm = new THREE.MeshBasicMaterial({ color: 0x9cc8ff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, opacity: 0 }); this.owned.push(bm);
      const mesh = new THREE.Mesh(bg, bm); mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 4; this.group.add(mesh); this.beam = mesh; this.beamMat = bm;
    }
    if (tier.light) { this.light = new THREE.PointLight(FIRE, 0, 26, 1.7); this.light.castShadow = false; this.group.add(this.light); this.flash = new THREE.PointLight(0x9cc0ff, 0, 30, 1.8); this.flash.castShadow = false; this.group.add(this.flash); }
    const em = new THREE.SpriteMaterial({ map: softTexture(), color: 0x7fb0ff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }); this.eyeMat = em; this.owned.push(em);
    for (let i = 0; i < 2; i++) { const s = new THREE.Sprite(em); s.visible = false; this.group.add(s); this.eyes.push(s); }
    if (typeof window !== 'undefined' && typeof fetch !== 'undefined') void this.load();
    this.unsub = subscribe ? subscribe(m => this.onMessage(m)) : null;
  }

  private async load(): Promise<void> {
    const a = await loadMoonfangAsset(this.quality);
    if (!a || this.disposed) return;
    this.build(a);
  }
  /** Attach the model (also called directly by tests with a synthetic asset). */
  build(a: Asset, table: ClipTable = WEREWOLF_CLIPS): void {
    this.asset = a.scene; this.table = table;
    this.root.add(a.scene);
    a.scene.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.frustumCulled = false; m.castShadow = this.quality === 'high'; const s = m.material as THREE.MeshStandardMaterial; if (s && 'emissive' in s) { const c = s.clone(); this.mats.push(c); m.material = c; } } });
    this.mixer = new THREE.AnimationMixer(a.scene);
    for (const clip of a.clips) {
      const name = clip.name as WolfClip;
      if (!(name in FALLBACK_NAMES)) continue;
      const act = this.mixer.clipAction(clip);
      const looped = name === 'idle' || name === 'walk';
      act.setLoop(looped ? THREE.LoopRepeat : THREE.LoopOnce, looped ? Infinity : 1); act.clampWhenFinished = true;
      act.play(); act.paused = true; act.setEffectiveWeight(0); this.acts[name] = act;
    }
    this.applyHeat();
  }
  private timing(c: Exclude<WolfAction, 'none'>): ClipTiming { return timingOfClip(this.table, c); }

  // ───────── messages ─────────
  /** Feed an `isl_boss` message (anything else is ignored). */
  onMessage(m: unknown): void {
    const r = m as IslandsRuntimeS2C;
    if (!r || r.t !== 'isl_boss' || r.boss !== MOONFANG_ID) return;
    if (!this.engaged) this.engaged = true;
    const frac = r.maxHp > 0 ? r.hp / r.maxHp : 1;
    this.follow.feed(r);
    if (this.follow.snapped) { this.pos.set(this.follow.x, this.floor, this.follow.z); this.trail.clear(); }
    // a successful hit: a short white flash, never a stagger
    if (this.hpSeen && this.dying < 0 && frac > 0 && tookHit(this.hp, frac, r.maxHp)) this.hitFlash.trigger();
    this.hpSeen = true; this.hp = frac; if (r.phase) this.phase = r.phase;
    if (r.event && (r.event as { t?: string }).t !== 'pos') this.handle(r.event as never);
  }
  handle(ev: { t: string; attack?: string; seconds?: number; radius?: number; marks?: Pt[]; rMark?: number; chained?: boolean; phase?: number; landing?: { x: number; z: number; radius: number }; knock?: number; yaw?: number }): void {
    if (ev.t === 'defeated') { this.dying = 0; this.act = null; this.roar = null; this.rakeFx = null; this.lanceFx = null; this.flashK = 1; this.quake(wolfShake('defeated'), 1.2); return; }
    if (this.dying >= 0) return;
    if (ev.t === 'phase') {
      this.phase = ev.phase ?? this.phase; this.act = null;
      this.roar = { t: 0, dur: 2.8, timing: this.timing('howl'), shock: this.phase >= 2, fired: false, kind: 'phase' };
      return;
    }
    const attack = ev.attack ?? '';
    if (ev.t === 'telegraph') {
      if (attack === 'intro') { this.roar = { t: 0, dur: Math.max(1, ev.seconds ?? 4), timing: this.timing('howl'), shock: false, fired: false, kind: 'intro' }; return; }
      const clip = wolfClipFor(attack); if (!clip) return;
      this.roar = null;
      const seconds = Math.max(0.2, ev.seconds ?? 1);
      const marks = ev.marks ?? [];
      this.act = { attack, clip, seconds, t: 0, timing: this.timing(clip), radius: ev.radius ?? 6, struck: false, lock: seconds - 0.2, slideTo: attack === 'moon_leap' ? (ev.landing ?? marks[marks.length - 1] ?? null) : null };
      if (SIGIL_ATTACKS.includes(attack)) for (const mk of marks) this.sigil(mk.x, mk.z, (ev.rMark ?? ev.radius ?? 2.4), seconds + 0.6, seconds);
      if (attack === 'moon_leap' && ev.landing) this.sigil(ev.landing.x, ev.landing.z, ev.landing.radius, seconds + 0.6, seconds);
      this.flashK = Math.max(this.flashK, 0.4);
    } else if (ev.t === 'strike') {
      if (this.act && this.act.attack === attack) { this.act.struck = true; this.act.t = Math.max(this.act.t, this.act.seconds); }
      this.strikeFx(attack, ev);
    }
  }

  // ───────── effects ─────────
  private quake(peak: number, dur = 0.7): void { this.shakeQ.push({ age: 0, peak, dur }); }
  private fwd(out: THREE.Vector3, d: number): THREE.Vector3 { return out.set(this.pos.x + Math.sin(this.yaw) * d, this.floor, this.pos.z + Math.cos(this.yaw) * d); }
  private sigil(x: number, z: number, r: number, dur: number, hold: number): void {
    const s = this.sigils.find(q => !q.on) ?? this.sigils[0]; if (!s) return;
    s.on = true; s.age = 0; s.dur = dur; s.hold = hold; s.mesh.position.set(x, this.floor + 0.09, z); s.mesh.scale.setScalar(r * 1.12); s.mesh.visible = true;
  }
  /** A pillar of fire rising at (x, z): radius r, height h, after `delay` s. */
  private pillar(x: number, z: number, r: number, h: number, delay = 0): void {
    const c = this.columns.find(q => !q.on); if (!c) return;
    c.on = true; c.age = 0; c.delay = delay; c.h = h; c.r = r; c.mesh.position.set(x, this.floor - 0.05, z); c.mesh.scale.set(r * 0.4, 0.01, r * 0.4); c.mesh.visible = false;
  }
  /** World position of a bone of the model (or `fallback`). */
  private bone(name: string, out: THREE.Vector3, fallback: () => THREE.Vector3): THREE.Vector3 {
    const b = this.asset?.getObjectByName(name); if (b) return b.getWorldPosition(out);
    return fallback();
  }
  /** The point in front of his fists (the middle of the two hands, a little lower): where claws and fists land. */
  private tipPos(out: THREE.Vector3): THREE.Vector3 {
    const r = this.asset?.getObjectByName(WEREWOLF_BONES.rightHand), l = this.asset?.getObjectByName(WEREWOLF_BONES.leftHand);
    if (r && l) { r.getWorldPosition(out); l.getWorldPosition(this.tmp3); return out.add(this.tmp3).multiplyScalar(0.5); }
    return this.fwd(out, 3.5).setY(this.floor + 1);
  }
  private mouthPos(out: THREE.Vector3): THREE.Vector3 { return this.bone(WEREWOLF_BONES.mouth, out, () => this.fwd(out, 1.2).setY(this.floor + WEREWOLF_HEIGHT_M * 0.88)); }
  private strikeFx(attack: string, ev: { radius?: number; marks?: Pt[]; rMark?: number; landing?: { x: number; z: number; radius: number }; knock?: number }): void {
    const kind = wolfFxOf(attack); if (!kind) return;
    const tier = MOONFANG_TIERS[this.quality], p = this.pos, y = this.floor, seed = p.x * 0.7 + p.z + this.clock, radius = ev.radius ?? 6, marks = ev.marks ?? [];
    this.quake(wolfShake(attack), kind === 'leap' ? 1.1 : 0.75);
    if (kind === 'claw') {
      this.fx.arc(p.x, y, p.z, this.yaw, radius * 0.25, radius, 0.45, 0x9cc4ff, 0.75); this.fx.arc(p.x, y, p.z, this.yaw, radius * 0.15, radius * 0.85, 0.55, 0xe6f1ff, 0.5);
      const t = this.tipPos(this.tmp); if (tier.embers) this.fx.embers(t.x, Math.max(y + 0.3, t.y), t.z, tier.embers * 2, seed);
      this.flashK = Math.max(this.flashK, 0.7); if (this.flash) this.flash.position.set(t.x, y + 2, t.z);
    } else if (kind === 'maul') {
      const t = this.tipPos(this.tmp), at = this.tmp2.set(t.x, y, t.z);
      this.fx.ring(at.x, y, at.z, 1, radius * 0.95, 0.7, 0x7fb0ff, 0.85, true); this.fx.ring(at.x, y, at.z, 0.6, radius * 0.6, 0.5, 0xb9b6c8, 0.5);
      this.fx.puff(at.x, y, at.z, { count: 16, spread: 4.5, size: 1.7, life: 1.5 }, seed);
      if (tier.chips) this.fx.chips(at.x, y, at.z, tier.chips, 8, seed);
      if (tier.embers) this.fx.embers(at.x, y + 0.2, at.z, tier.embers * 3, seed);
      this.pillar(at.x, at.z, 1.6, 7, 0); this.sigil(at.x, at.z, radius * 0.55, 1.6, 0);
      this.flashK = 1; if (this.flash) this.flash.position.set(at.x, y + 1.8, at.z);
    } else if (kind === 'whirl') {
      this.fx.ring(p.x, y, p.z, 1.5, radius, 0.8, 0x6aa0ff, 0.85, true); this.fx.ring(p.x, y, p.z, 1, radius * 0.8, 0.55, 0xcfe3ff, 0.6, true);
      this.fx.arc(p.x, y, p.z, this.yaw, radius * 0.3, radius, 0.5, 0xdccfb4, 0.55); this.fx.arc(p.x, y, p.z, this.yaw + Math.PI, radius * 0.3, radius, 0.5, 0xdccfb4, 0.55);
      if (tier.embers) this.fx.embers(p.x, y + 0.5, p.z, tier.embers * 3, seed);
      this.flashK = Math.max(this.flashK, 0.8);
    } else if (kind === 'barrage' || kind === 'ring') {
      marks.forEach((m, i) => this.markBurst(m, ev.rMark ?? ev.radius ?? 2.4, columnDelay(i, marks.length), seed + i, tier));
      if (marks.length && this.flash) this.flash.position.set(marks[marks.length - 1]!.x, y + 1.6, marks[marks.length - 1]!.z);
    } else if (kind === 'rake') {
      this.rakeFx = { t: 0, dur: 1.1, marks };
      marks.forEach((m, i) => this.markBurst(m, ev.rMark ?? ev.radius ?? 2.4, 0.08 * i + 0.1, seed + i, tier));
    } else if (kind === 'lance') {
      // moonlight spikes erupt along the marks from his claws outward; the first at the strike itself
      const o = this.tipPos(this.tmp), origin = { x: o.x, z: o.z }, spikes = lanceSpikes(origin, marks, 0.3), bm = lanceBeam(origin, marks);
      this.lanceFx = { t: 0, dur: 0.4, spikes, i: 0 };
      this.fx.ring(origin.x, y, origin.z, 0.8, (ev.rMark ?? 1.8) * 2.2, 0.5, 0xbfdcff, 0.8, true);
      if (bm && this.beam && this.beamMat) { this.beam.position.set(bm.x, y + 0.1, bm.z); this.beam.rotation.y = bm.yaw; this.beamLen = bm.len; this.beam.scale.set(1.5, 1, bm.len); this.beam.visible = true; this.beamT = 0; this.beamMat.opacity = 0.55; }
      this.flashK = 1;
    } else if (kind === 'leap') {
      const L = ev.landing ?? marks[marks.length - 1] ?? null;
      marks.forEach((m, i) => this.markBurst(m, ev.rMark ?? ev.radius ?? 2.6, 0.05 * i, seed + i, tier));
      if (L) {
        const lr = (ev as { landing?: { radius?: number } }).landing?.radius ?? 6.5;
        this.fx.ring(L.x, y, L.z, 1.5, lr * 1.05, 0.8, 0x6aa0ff, 0.9, true); this.fx.ring(L.x, y, L.z, 1, lr * 0.7, 0.6, 0xb9b6c8, 0.55);
        this.fx.puff(L.x, y, L.z, { count: 18, spread: 5, size: 2, life: 1.7 }, seed);
        if (tier.chips) this.fx.chips(L.x, y, L.z, tier.chips, 9, seed);
        this.pillar(L.x, L.z, 2.4, 8, 0); this.flashK = 1; if (this.flash) this.flash.position.set(L.x, y + 2, L.z);
      }
    }
  }
  private markBurst(m: Pt, r: number, delay: number, seed: number, tier: { chips: number; embers: number }): void {
    const y = this.floor;
    this.pillar(m.x, m.z, r * 0.85, 6.5, delay);
    this.fx.ring(m.x, y, m.z, r * 0.3, r, 0.5, 0x7fb0ff, 0.8, true);
    this.fx.puff(m.x, y, m.z, { count: 6, spread: 2.2, size: 1.1, life: 1.1 }, seed);
    if (tier.embers) this.fx.embers(m.x, y + 0.2, m.z, tier.embers, seed);
    if (tier.chips) this.fx.chips(m.x, y, m.z, Math.ceil(tier.chips / 2), 5, seed);
    for (const s of this.sigils) if (s.on && Math.hypot(s.mesh.position.x - m.x, s.mesh.position.z - m.z) < 0.3) { s.hold = 0; s.age = Math.max(s.age, s.dur - 0.7); }
  }

  // ───────── per frame ─────────
  /** Per frame while the cave is shown. `own` = the local player (he turns to face them). */
  update(t: number, dt: number, own: { x: number; z: number } | null, _camera?: THREE.Camera, _daylight = 0): void {
    void t;
    if (this.disposed) return;
    dt = Math.min(0.1, Math.max(0, dt)); this.clock += dt;
    const frenzyOn = this.phase >= 3 && this.dying < 0;
    this.frenzy += ((frenzyOn ? 1 : 0) - this.frenzy) * Math.min(1, dt * (frenzyOn ? 1.2 : 2));
    this.ownPos = own;
    // roaming: glide to the server's position (critically damped, extrapolated by the 5 Hz speed / yaw), stand on the floor there
    if (this.dying < 0) { this.follow.update(dt, 5); this.pos.x = this.follow.x; this.pos.z = this.follow.z; }
    const fy = this.floorAt(this.pos.x, this.pos.z); this.floor += (fy - this.floor) * Math.min(1, dt * 8); this.pos.y = this.floor;
    const speed = this.dying < 0 ? this.follow.speed : 0; this.look.speed = speed;
    // facing: the server's heading when it sends one, else turn to the local player (slow while idle, quick during a swing until just before the strike)
    if (this.dying < 0 && !this.roar && this.follow.wanted !== null) this.yaw = this.follow.yaw;
    else if (own && this.dying < 0 && !(this.act && (this.act.struck || this.act.t >= this.act.lock)) && !this.roar) {
      const rate = this.act ? 2.6 + 0.6 * this.frenzy : this.engaged ? 1.3 + 0.8 * this.frenzy : 0.35;
      this.yaw = turn(this.yaw, Math.atan2(own.x - this.pos.x, own.z - this.pos.z), rate, dt);
    }
    // action: dead > roar > swing
    let action: WolfAction = 'none', clipT = 0;
    if (this.dying >= 0) {
      this.dying += dt; const tm = this.timing('death'); action = 'death'; clipT = Math.min(this.dying, tm.duration);
      this.glow = Math.max(0, 1 - this.dying / 4);
      if (!this.dustSettled && this.dying >= tm.impact) { this.dustSettled = true; this.fx.puff(this.pos.x, this.floor, this.pos.z, { count: 16, spread: 6, size: 3.4, life: 6.5, opacity: 0.32, up: 0.45, gravity: -0.04 }, 9); this.fx.ring(this.pos.x, this.floor, this.pos.z, 1, 11, 1.1); this.quake(0.5, 1.1); }
      if (this.dying > 2.6 && this.dying < 7 && this.tick(this.dying, dt, 5)) this.fx.embers(this.pos.x + Math.sin(this.dying * 3) * 3, this.floor + 0.3, this.pos.z + Math.cos(this.dying * 2) * 3, 2, this.dying);
    } else if (this.roar) {
      const r = this.roar; r.t += dt; action = 'howl';
      // the intro stretches the roar over the whole rise; a phase roar plays at its own pace
      clipT = r.kind === 'intro' ? Math.min(r.timing.duration, (r.t / r.dur) * r.timing.duration) : Math.min(r.t, r.timing.duration);
      const peakT = r.kind === 'intro' ? (r.timing.impact / r.timing.duration) * r.dur : r.timing.impact;
      if (!r.fired && r.t >= peakT - 1e-3) {
        r.fired = true; const m = this.mouthPos(this.tmp);
        this.fx.puff(this.pos.x, this.floor, this.pos.z, { count: 12, spread: 5, size: 1.7, life: 1.6 }, 5);
        this.fx.embers(m.x, m.y, m.z, 8, 4);
        if (r.kind === 'phase') { this.fx.ring(this.pos.x, this.floor, this.pos.z, 1.5, 17, 0.9, 0x9cc4ff, 0.85, true); this.fx.ring(this.pos.x, this.floor, this.pos.z, 1, 10, 0.7); this.quake(wolfShake('phase'), 1.6); this.rain(PEBBLES[this.quality]); this.flashK = 1; }
        else { this.quake(0.45, 1.2); this.flashK = Math.max(this.flashK, 0.6); }
      }
      if (r.t >= r.dur) this.roar = null;
    } else if (this.act) {
      const a = this.act; a.t += dt; action = a.clip; clipT = actionClipTime(a.t, a.seconds, a.timing);
      if (actionFinished(a.t, a.seconds, a.timing) || a.t > a.seconds + a.timing.duration) { this.act = null; this.slide.from = 0; }
    }
    // a leap carries him toward the landing mark, then back (the server keeps his body at the arena centre)
    const slideK = this.act && this.act.clip === 'leap' && this.act.slideTo ? leapSlideFrac(clipT, this.table) : 0;
    let ox = 0, oz = 0;
    if (slideK > 0 && this.act?.slideTo) {
      const dx = this.act.slideTo.x - this.pos.x, dz = this.act.slideTo.z - this.pos.z, d = Math.hypot(dx, dz) || 1, s = Math.min(5, d * 0.4) * slideK;
      ox = (dx / d) * s; oz = (dz / d) * s;
      if (this.act.struck) this.yaw = turn(this.yaw, Math.atan2(dx, dz), 5, dt);
    }
    this.look.slide = slideK;
    this.look.action = action; this.look.clipT = clipT;
    // the shudder of a dying giant
    const shudder = this.dying >= 0 ? Math.sin(this.clock * 40) * 0.1 * Math.max(0, 1 - Math.abs(this.dying - 1.4) / 1.1) * (this.dying > 0.4 ? 1 : 0) : 0;
    const bob = !this.acts.walk && this.look.walk > 0.05 ? Math.abs(Math.sin(this.clock * 4.2)) * 0.16 * this.look.walk : 0;   // no walk clip in the model: a plain stride bob
    this.root.position.set(this.pos.x + ox + shudder, this.floor + bob, this.pos.z + oz + shudder * 0.6);
    this.root.rotation.y = this.yaw;
    this.root.updateMatrixWorld(true);
    this.poseMixer(action, clipT, dt);
    this.updateFx(dt, action, clipT);
  }
  private floorAt(x: number, z: number): number {
    try { const y = caveFloorY(this.cave, x, z); return Number.isFinite(y) ? y : this.anchor.y; } catch { return this.anchor.y; }
  }
  private tick(t: number, dt: number, rate: number): boolean { return Math.floor(t * rate) !== Math.floor((t - dt) * rate); }
  /** Weights and times of every action, set by hand (the windup is stretched, so the mixer's own clock is not used). */
  private poseMixer(action: WolfAction, clipT: number, dt: number): void {
    if (!this.mixer) return;
    const idle = this.acts.idle, walk = this.acts.walk;
    if (idle) { const d = idle.getClip().duration; this.idleT = (this.idleT + dt) % Math.max(0.1, d); idle.time = this.idleT; }
    // locomotion: the walk clip fades in with the ground speed (only while no attack / roar plays) and runs at speed / stride
    const moving = action === 'none' && this.dying < 0 ? walkBlend(this.follow.speed, 2.2) : 0;
    this.walkW += (moving - this.walkW) * Math.min(1, dt * 7); if (Math.abs(moving - this.walkW) < 0.01) this.walkW = moving;
    this.look.walk = this.walkW;
    if (walk) { const d = walk.getClip().duration; this.walkT = (this.walkT + dt * walkRate(this.follow.speed, this.table.walk?.stride ?? 3)) % Math.max(0.1, d); walk.time = this.walkT; }
    // weight of the current action: fades in at the start and out over the last part (death and the dead hold stay at 1)
    let w = 0;
    if (action !== 'none') {
      const tm = this.timing(action), end = tm.duration;
      const fadeIn = Math.min(1, clipT / Math.max(0.05, WOLF_FADE.in)), fadeOut = action === 'death' ? 1 : Math.min(1, (end - clipT) / WOLF_FADE.out);
      w = Math.max(0, Math.min(1, Math.min(fadeIn, fadeOut)));
      if (action !== this.lastAction && action === 'howl') w = Math.max(w, 0.2);
    }
    this.actionWeight += (w - this.actionWeight) * Math.min(1, dt * 18); if (Math.abs(w - this.actionWeight) < 0.01) this.actionWeight = w;
    for (const [name, act] of Object.entries(this.acts) as [WolfClip, THREE.AnimationAction][]) {
      const free = 1 - (action !== 'none' ? this.actionWeight : 0);
      if (name === 'idle') { act.setEffectiveWeight(free * (walk ? 1 - this.walkW : 1)); continue; }
      if (name === 'walk') { act.setEffectiveWeight(free * this.walkW); continue; }
      if (name === action) { act.time = Math.min(clipT, act.getClip().duration - 1e-3); act.setEffectiveWeight(this.actionWeight); } else act.setEffectiveWeight(0);
    }
    this.lastAction = action;
    this.mixer.update(0);
  }
  private applyHeat(): void {
    const casting = this.look.action === 'howl';
    const k = wolfHeat(this.phase, this.frenzy, casting) * this.glow * (0.5 + 0.5 * Math.min(1, this.look.heat + 0.4));
    const c = this.tmp3.set(0.2 + 0.8 * this.frenzy, 0.34 * (1 - this.frenzy) + 0.05, 0.9 * (1 - this.frenzy) + 0.04).multiplyScalar(k * 0.8);
    const f = this.hitK * 0.9;   // successful hit: a short white pulse over the glow
    for (const m of this.mats) { m.emissive.setRGB(Math.min(1, c.x + f), Math.min(1, c.y + f), Math.min(1, c.z + f)); m.emissiveIntensity = 1 + this.hitK * 0.6; }
  }
  private rain(count: number): void {
    if (!count) return;
    const R = (this.cave.arena?.r ?? 30) * 0.8;
    this.fx.fall(this.anchor.x, Math.min(this.roof - 0.3, this.floor + 16), this.anchor.z, R, count, this.clock, this.floor);
    this.fx.puff(this.anchor.x, this.floor + 4, this.anchor.z, { count: 6, spread: R * 0.5, size: 3, life: 2.5, opacity: 0.2, up: -0.2, gravity: -0.1 }, 2);
  }
  private updateFx(dt: number, action: WolfAction, clipT: number): void {
    const tier = MOONFANG_TIERS[this.quality], t = this.clock;
    // camera shake: the strongest of the queued jolts
    let amp = 0; for (const q of this.shakeQ) { q.age += dt; amp = Math.max(amp, shakeAmp(q.age, q.peak, q.dur)); }
    this.shakeQ = this.shakeQ.filter(q => q.age < q.dur);
    if (this.ownPos) amp *= Math.max(0.35, shakeFalloff(Math.hypot(this.ownPos.x - this.pos.x, this.ownPos.z - this.pos.z), 10, 50));   // a blow far from the viewer shakes less
    this.look.shakeNow = amp; if (amp > 0.005) this.shake?.(amp);
    this.hitK = this.hitFlash.update(dt); this.look.hit = this.hitK;
    let heat = 0;
    // sigils
    for (const s of this.sigils) {
      if (!s.on) continue;
      s.age += dt; const u = s.age / s.dur;
      if (u >= 1) { s.on = false; s.mesh.visible = false; continue; }
      const k = s.hold > 0 ? 0.25 + 0.6 * smooth01(s.age / s.hold) : 1;
      s.mat.uniforms.uT.value = t; s.mat.uniforms.uK.value = k;
      s.mat.uniforms.uA.value = Math.min(1, s.age / 0.25) * (u > 0.75 ? (1 - u) / 0.25 : 1);
      heat = Math.max(heat, k * 0.8);
    }
    // pillars of fire: shoot up, hold a moment, burn out
    for (const c of this.columns) {
      if (!c.on) continue;
      c.age += dt; const a = c.age - c.delay;
      if (a < 0) continue;
      c.mesh.visible = true;
      const up = a < 0.14 ? smooth01(a / 0.14) : 1, out = smooth01((a - 0.5) / 0.55);
      if (a > 1.1) { c.on = false; c.mesh.visible = false; continue; }
      const wob = 1 + 0.1 * Math.sin(t * 30 + c.mesh.position.x);
      c.mesh.scale.set(c.r * (0.55 + 0.5 * (1 - out)) * wob, Math.max(0.01, c.h * up * (1 - 0.35 * out)), c.r * (0.55 + 0.5 * (1 - out)) * wob);
      c.mat.opacity = 0.85 * (1 - out); heat = Math.max(heat, c.mat.opacity);
    }
    // the rake: a stream of dust and gouges from his claws toward the marks
    if (this.rakeFx) {
      const b = this.rakeFx; b.t += dt;
      if (b.t >= b.dur) this.rakeFx = null;
      else {
        const m = this.tipPos(this.tmp), end = b.marks[b.marks.length - 1] ?? { x: m.x + Math.sin(this.yaw) * 12, z: m.z + Math.cos(this.yaw) * 12 };
        const ang = Math.atan2(end.x - m.x, end.z - m.z), len = Math.hypot(end.x - m.x, end.z - m.z);
        if (this.tick(b.t, dt, 28)) for (const q of breathPoints(tier.embers ? 5 : 3, len, 0.22, Math.floor(this.clock * 30))) {
          const aa = ang + q.a, x = m.x + Math.sin(aa) * q.d, z = m.z + Math.cos(aa) * q.d, yy = m.y + (this.floor + 0.6 - m.y) * Math.min(1, q.d / Math.max(2, len * 0.55));
          this.fx.puff(x, yy, z, { count: 1, spread: 0.5, size: 0.9 + q.d * 0.05, up: 0.3, life: 0.55, color: q.d > len * 0.5 ? 0x5a90ff : 0xa9cdff, opacity: 0.5, gravity: -0.05 }, t + q.d);
          if (tier.embers && q.d > len * 0.3) this.fx.embers(x, yy, z, 1, t + q.a);
        }
        heat = Math.max(heat, 1);
      }
    }
    // the moon lance: spikes erupt along the floor one after another; a light runs with them, the strip of moonlight fades behind
    if (this.lanceFx) {
      const L = this.lanceFx; L.t += dt;
      while (L.i < L.spikes.length && L.spikes[L.i]!.delay <= L.t) {
        const sp = L.spikes[L.i++]!, y = this.floor;
        this.pillar(sp.x, sp.z, 0.55, 4.6, 0); this.fx.ring(sp.x, y, sp.z, 0.4, 2.2, 0.45, 0xbfdcff, 0.8, true);
        this.fx.puff(sp.x, y, sp.z, { count: 3, spread: 1.4, size: 0.9, life: 0.9, color: 0xcfe3ff, opacity: 0.45 }, t + sp.d);
        if (tier.embers) this.fx.embers(sp.x, y + 0.2, sp.z, tier.embers, t + sp.x);
        this.flashK = Math.max(this.flashK, 0.9); if (this.flash) this.flash.position.set(sp.x, y + 1.6, sp.z);
        heat = Math.max(heat, 1);
      }
      if (L.i >= L.spikes.length && L.t > L.dur) this.lanceFx = null;
    }
    if (this.beam && this.beamMat) {
      if (this.beamT >= 0) {
        this.beamT += dt; const k = this.beamT / 0.9;
        if (k >= 1) { this.beamT = -1; this.beam.visible = false; this.beamMat.opacity = 0; }
        else { this.beamMat.opacity = 0.55 * (1 - smooth01(k)) * Math.min(1, this.beamT / 0.06); this.beam.scale.set(1.5 * (1 + 0.6 * k), 1, this.beamLen); }
      }
    }
    // the blade trail
    this.updateTrail(dt, action, clipT);
    // rage: eyes, embers from the helm
    const eyeOn = (this.frenzy > 0.05 || this.engaged) && this.asset !== null && this.dying < 0;
    const eyeK = (0.55 + 0.45 * this.frenzy) * this.glow * (this.engaged ? 1 : 0.35);
    if (this.eyeMat) { this.eyeMat.opacity = eyeK * (0.85 + 0.15 * Math.sin(t * 9)); this.eyeMat.color.copy(FIRE).lerp(RAGE, this.frenzy); }
    if (eyeOn) {
      const h = this.bone(WEREWOLF_BONES.head, this.tmp, () => this.tmp.set(this.pos.x, this.floor + WEREWOLF_HEIGHT_M * 0.88, this.pos.z)), s = WEREWOLF_HEIGHT_M / 7.4, fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
      this.eyes.forEach((e, i) => { e.visible = true; e.position.set(h.x + fx * 0.55 * s + fz * (i ? -1 : 1) * 0.22 * s, h.y + 0.12 * s, h.z + fz * 0.55 * s - fx * (i ? -1 : 1) * 0.22 * s); e.scale.setScalar(0.32 * s); });
      if (this.frenzy > 0.3 && tier.embers && this.tick(t, dt, 6)) this.fx.embers(h.x + fx * 0.6, h.y, h.z + fz * 0.6, 1, t);
    } else for (const e of this.eyes) e.visible = false;
    this.look.heat = heat; this.applyHeat();
    // the two lights: the ember glow follows the heat, the flash follows impacts
    this.flashK = Math.max(0, this.flashK - dt * 3.2);
    if (this.flash) this.flash.intensity = this.flashK * 34;
    if (this.light) {
      const h = this.bone(WEREWOLF_BONES.head, this.tmp2, () => this.tmp2.set(this.pos.x, this.floor + WEREWOLF_HEIGHT_M * 0.8, this.pos.z));
      this.light.position.set(h.x, h.y - 1.5, h.z); this.light.color.copy(FIRE).lerp(RAGE, this.frenzy);
      this.light.intensity = (7 + 8 * this.frenzy + 18 * heat) * this.glow * (this.engaged ? 1 : 0.5);
    }
    this.fx.update(dt);
  }
  private updateTrail(dt: number, action: WolfAction, clipT: number): void {
    if (!this.trailMesh || !this.trailGeo) return;
    const win = trailWindow(action, this.act ? this.act.timing : this.timing(action === 'none' ? 'claw' : action));
    const strength = action === 'none' ? 0 : trailStrength(clipT, win);
    this.look.trail = strength;
    // the ribbon runs between the two hands, each end pushed a little outward so it reads as the claws' sweep
    const lh = this.asset?.getObjectByName(WEREWOLF_BONES.leftHand), rh = this.asset?.getObjectByName(WEREWOLF_BONES.rightHand);
    if (lh && rh) {
      const a = lh.getWorldPosition(this.tmp), b = rh.getWorldPosition(this.tmp2), ex = (b.x - a.x) * 0.25, ey = (b.y - a.y) * 0.25, ez = (b.z - a.z) * 0.25;
      this.trail.push([a.x - ex, a.y - ey, a.z - ez], [b.x + ex, b.y + ey, b.z + ez], dt, strength > 0.05);
    } else this.trail.push([0, 0, 0], [0, 0, 0], dt, false);
    const n = Math.min(TRAIL_CAP, this.trail.samples.length), col = this.trailGeo.getAttribute('color') as THREE.BufferAttribute, pos = this.trailGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < n; i++) {
      const s = this.trail.samples[i]!, f = this.trail.fade(i) * Math.max(0.35, strength);
      pos.setXYZ(i * 2, s.bx, s.by, s.bz); pos.setXYZ(i * 2 + 1, s.tx, s.ty, s.tz);
      col.setXYZW(i * 2, 0.3 * f, 0.5 * f, 1.0 * f, f * 0.55); col.setXYZW(i * 2 + 1, 0.8 * f, 0.92 * f, 1.0 * f, f);
    }
    pos.needsUpdate = true; col.needsUpdate = true;
    this.trailGeo.setDrawRange(0, Math.max(0, (n - 1) * 6)); this.trailMesh.visible = n > 1;
  }

  dispose(): void {
    this.disposed = true;
    this.unsub?.(); this.unsub = null;
    this.mixer?.stopAllAction(); this.mixer = null;
    this.asset?.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry?.dispose?.(); });
    this.asset = null;
    for (const m of this.mats) m.dispose();
    for (const o of this.owned) o.dispose();
    this.fx.dispose();
    this.group.removeFromParent();
  }
}

const FALLBACK_NAMES: Record<WolfClip, true> = { idle: true, walk: true, claw: true, maul: true, whirl: true, howl: true, leap: true, rake: true, hurt: true, death: true };

/** Fraction (0..1) of the slide toward the landing at leap-clip time `t`: out through the jump (takeoff to impact), back over the recovery. */
export function leapSlideFrac(t: number, table: ClipTable = WEREWOLF_CLIPS): number {
  const c = table.leap; if (!c) return 0;
  const take = c.takeoff ?? (c.impact ?? 1.6) * 0.45, imp = c.impact ?? take + 0.7, dur = c.duration;
  if (t <= take) return 0;
  if (t < imp) return smooth01((t - take) / Math.max(1e-6, imp - take));
  return 1 - smooth01((t - imp) / Math.max(1e-6, dur - imp));
}

function turn(yaw: number, target: number, rate: number, dt: number): number {
  let d = (target - yaw) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2;
  const step = rate * Math.max(0, dt);
  return Math.abs(d) <= step ? yaw + d : yaw + Math.sign(d) * step;
}

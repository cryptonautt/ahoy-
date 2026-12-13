// Island night life: when the light fades (daylight < 0.4) the villages light up. Lamp posts along the dirt paths and on the
// pier, a bonfire in the plaza, glowing tavern windows, and fireflies drifting through the forest at dusk and after dark
// (not in rain or a gale). Almost everything is emissive sprites and meshes; only a handful of REAL point lights exist
// (LIGHT_BUDGET per quality), created once in a pool and moved to the lamps nearest the camera, so the number of lights in
// the scene (and with it every material's shader) never changes while playing.
import * as THREE from 'three';
import { groundY, islandLayout, pushOutOfStructures, type IslandDef } from '@ahoy/shared';
import type { Quality } from '../state/store';
import { FIREFLY_CAP, LIGHT_BUDGET, lampLevel, fireflyLevel } from './islandlife';
import { glowTexture } from './settlements';
import { hashStr } from './mesher';

export interface LampSpot { x: number; y: number; z: number; kind: 'post' | 'pier' | 'bonfire' | 'tavern' }

/** The most lamp posts one island gets. */
const MAX_POSTS = 26;

/** Walk a polyline, dropping a point every `step` metres, `side` metres to the right of the direction of travel. */
export function alongPath(points: readonly { x: number; z: number }[], step: number, side: number): { x: number; z: number }[] {
  const out: { x: number; z: number }[] = [];
  let carry = step * 0.5;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i], b = points[i + 1];
    const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    const ux = dx / len, uz = dz / len;
    let d = carry;
    while (d <= len) {
      out.push({ x: a.x + ux * d + uz * side, z: a.z + uz * d - ux * side });
      d += step;
    }
    carry = d - len;
  }
  return out;
}

/** Every lamp of an island in world coordinates (pure: from the shared layout). */
export function lampSpots(def: IslandDef): LampSpot[] {
  const lay = islandLayout(def);
  const village = lay.settlements[0];
  const out: LampSpot[] = [];
  // Posts along the dirt paths, alternating sides.
  lay.paths.forEach((p, pi) => {
    alongPath(p.points, pi === 0 ? 10 : 14, p.width * 0.5 + 1.1).forEach((q, k) => {
      if (out.filter(o => o.kind === 'post').length >= MAX_POSTS) return;
      const x = q.x, z = q.z;
      const y = groundY(x, z);
      if (y < 0.6) return;
      const pushed = pushOutOfStructures(x, z, 0.6);
      if (pushed.blocked) return;
      if (k % 2 === 1 && pi !== 0) return;
      out.push({ x, y, z, kind: 'post' });
    });
  });
  // The pier: a lamp at every third of its length on both rails.
  const dock = village.buildings.find(b => b.kind === 'dock');
  if (dock) {
    const fx = Math.sin(dock.yaw), fz = Math.cos(dock.yaw), rx = Math.cos(dock.yaw), rz = -Math.sin(dock.yaw);
    for (const along of [-dock.d * 0.33, 0, dock.d * 0.33]) for (const side of [-1, 1]) {
      out.push({ x: dock.x + fx * along + rx * side * (dock.w / 2 - 0.15), y: dock.y + 0.4, z: dock.z + fz * along + rz * side * (dock.w / 2 - 0.15), kind: 'pier' });
    }
  }
  // The plaza bonfire, off the well.
  const bf = pushOutOfStructures(village.x + 4.2, village.z - 1.6, 0.9);
  out.push({ x: bf.x, y: groundY(bf.x, bf.z), z: bf.z, kind: 'bonfire' });
  // Tavern windows.
  const tavern = village.buildings.find(b => b.kind === 'tavern');
  if (tavern) {
    const fx = Math.sin(tavern.yaw), fz = Math.cos(tavern.yaw), rx = Math.cos(tavern.yaw), rz = -Math.sin(tavern.yaw);
    for (const side of [-0.3, 0.3]) out.push({ x: tavern.x + fx * (tavern.d / 2 + 0.25) + rx * side * tavern.w, y: Math.max(tavern.y, 0.4) + 1.7, z: tavern.z + fz * (tavern.d / 2 + 0.25) + rz * side * tavern.w, kind: 'tavern' });
  }
  return out;
}

// ───────── Real lights (pooled) ─────────

export interface PooledSpot { x: number; y: number; z: number; strength: number }

/** The `n` spots nearest to (fx, fz) within `range` metres. Pure. */
export function nearestSpots(spots: readonly PooledSpot[], fx: number, fz: number, n: number, range = 90): PooledSpot[] {
  return spots
    .map(s => ({ s, d: Math.hypot(s.x - fx, s.z - fz) }))
    .filter(p => p.d <= range)
    .sort((a, b) => a.d - b.d)
    .slice(0, n)
    .map(p => p.s);
}

export class LightPool {
  private lights: THREE.PointLight[] = [];
  constructor(private scene: THREE.Scene, quality: Quality) {
    const n = LIGHT_BUDGET[quality];
    for (let i = 0; i < n; i++) {
      const l = new THREE.PointLight('#ffb15a', 0, 24, 2);
      l.castShadow = false; l.userData.skipAutoShadow = true;
      scene.add(l);
      this.lights.push(l);
    }
  }
  get size(): number { return this.lights.length; }
  /** Place the lights on the nearest spots and set their glow (`level` 0..1 from lampLevel, `t` flickers fires). */
  update(spots: readonly PooledSpot[], fx: number, fz: number, level: number, t: number): void {
    const pick = nearestSpots(spots, fx, fz, this.lights.length);
    this.lights.forEach((l, i) => {
      const s = pick[i];
      const target = s && level > 0.02 ? level * s.strength * (0.9 + 0.1 * Math.sin(t * 9 + i * 2.4) * Math.sin(t * 5.3 + i)) : 0;
      if (s) l.position.set(s.x, s.y + 2.2, s.z);
      l.intensity += (target * 16 - l.intensity) * 0.15;
    });
  }
  get intensities(): number[] { return this.lights.map(l => l.intensity); }
  dispose(): void { for (const l of this.lights) { l.removeFromParent(); l.dispose(); } this.lights = []; }
}

// ───────── The island's lamps ─────────

const FIREFLY_VERT = /* glsl */ `
attribute vec3 aBase; attribute float aPhase;
uniform float uTime; uniform float uSize; uniform float uLevel;
varying float vGlow;
void main() {
  float t = uTime;
  vec3 p = aBase + vec3(cos(t * 0.6 + aPhase) * 1.7, sin(t * 1.3 + aPhase * 2.0) * 0.7, sin(t * 0.55 + aPhase) * 1.7);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float blink = smoothstep(0.25, 0.9, sin(t * 2.0 + aPhase * 5.0) * 0.5 + 0.5);
  vGlow = blink * uLevel;
  gl_PointSize = uSize * (260.0 / max(1.0, -mv.z)) * (0.4 + 0.6 * blink);
}`;
const FIREFLY_FRAG = /* glsl */ `
varying float vGlow;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = pow(max(0.0, 1.0 - d), 2.0) * vGlow;
  if (a < 0.01) discard;
  gl_FragColor = vec4(1.0, 0.95, 0.45, a);
}`;

export interface NightStats { posts: number; sprites: number; fireflies: number; spots: number }

export class NightLife {
  readonly group = new THREE.Group();
  readonly spots: LampSpot[];
  private lampMat: THREE.MeshBasicMaterial;
  private glowMat: THREE.SpriteMaterial;
  private fireMat: THREE.SpriteMaterial;
  private bigGlowMat: THREE.SpriteMaterial;
  private fire: THREE.Sprite[] = [];
  private bonfireGlow: THREE.Sprite;
  private glows: THREE.Sprite[] = [];
  private flies: THREE.Points | null = null;
  private flyMat: THREE.ShaderMaterial | null = null;
  private owned: { dispose(): void }[] = [];
  private level = 0;
  private fireLevel = 0;
  private bonfire: LampSpot;

  constructor(private def: IslandDef, private quality: Quality) {
    this.group.name = `nightlife:${def.id}`;
    this.spots = lampSpots(def);
    const tex = glowTexture();
    this.lampMat = new THREE.MeshBasicMaterial({ color: '#3a3328' });
    this.glowMat = new THREE.SpriteMaterial({ map: tex, color: '#ffd27a', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 });
    this.fireMat = new THREE.SpriteMaterial({ map: tex, color: '#ff8a2a', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 });
    this.bigGlowMat = new THREE.SpriteMaterial({ map: tex, color: '#ff9a4a', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 });
    this.owned.push(this.lampMat, this.glowMat, this.fireMat, this.bigGlowMat);

    // Posts and lamp heads (instanced).
    const posts = this.spots.filter(s => s.kind === 'post' || s.kind === 'pier');
    if (posts.length) {
      const postGeo = new THREE.CylinderGeometry(0.06, 0.09, 1, 5).translate(0, 0.5, 0);
      const postMat = new THREE.MeshStandardMaterial({ color: '#4a3524', roughness: 1 });
      const headGeo = new THREE.BoxGeometry(0.3, 0.34, 0.3);
      const pm = new THREE.InstancedMesh(postGeo, postMat, posts.length), hm = new THREE.InstancedMesh(headGeo, this.lampMat, posts.length);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion();
      posts.forEach((s, i) => {
        const h = s.kind === 'pier' ? 1.1 : 2.4;
        const baseY = s.kind === 'pier' ? s.y - 0.4 : s.y - 0.05;
        m.compose(new THREE.Vector3(s.x - def.x, baseY, s.z - def.z), q, new THREE.Vector3(1, h, 1)); pm.setMatrixAt(i, m);
        m.compose(new THREE.Vector3(s.x - def.x, baseY + h + 0.14, s.z - def.z), q, new THREE.Vector3(1, 1, 1)); hm.setMatrixAt(i, m);
        const g = new THREE.Sprite(this.glowMat);
        g.position.set(s.x - def.x, baseY + h + 0.14, s.z - def.z); g.scale.setScalar(s.kind === 'pier' ? 2.4 : 3.4); g.visible = false;
        g.userData.skipAutoShadow = true;
        this.glows.push(g); this.group.add(g);
      });
      for (const o of [pm, hm]) { o.frustumCulled = false; o.userData.skipAutoShadow = true; this.group.add(o); }
      this.owned.push(postGeo, postMat, headGeo, { dispose: () => { pm.dispose(); hm.dispose(); } });
    }
    // Tavern window glow.
    for (const s of this.spots.filter(x => x.kind === 'tavern')) {
      const g = new THREE.Sprite(this.glowMat);
      g.position.set(s.x - def.x, s.y, s.z - def.z); g.scale.setScalar(3.6); g.visible = false; g.userData.skipAutoShadow = true;
      this.glows.push(g); this.group.add(g);
    }
    // Bonfire: crossed logs, two flames, a big warm glow.
    this.bonfire = this.spots.find(s => s.kind === 'bonfire')!;
    const logGeo = new THREE.CylinderGeometry(0.1, 0.1, 1.3, 5).rotateZ(Math.PI / 2);
    const logMat = new THREE.MeshStandardMaterial({ color: '#3b2a1c', roughness: 1 });
    this.owned.push(logGeo, logMat);
    for (let i = 0; i < 3; i++) {
      const log = new THREE.Mesh(logGeo, logMat);
      log.position.set(this.bonfire.x - def.x, this.bonfire.y + 0.12, this.bonfire.z - def.z);
      log.rotation.y = (i / 3) * Math.PI; log.userData.skipAutoShadow = true;
      this.group.add(log);
    }
    for (let i = 0; i < 2; i++) {
      const f = new THREE.Sprite(this.fireMat);
      f.position.set(this.bonfire.x - def.x + (i - 0.5) * 0.25, this.bonfire.y + 0.8, this.bonfire.z - def.z); f.scale.setScalar(2.2); f.visible = false;
      this.fire.push(f); this.group.add(f);
    }
    this.bonfireGlow = new THREE.Sprite(this.bigGlowMat);
    this.bonfireGlow.position.set(this.bonfire.x - def.x, this.bonfire.y + 1.4, this.bonfire.z - def.z); this.bonfireGlow.scale.setScalar(14); this.bonfireGlow.visible = false;
    this.group.add(this.bonfireGlow);
    this.buildFireflies();
  }

  private buildFireflies(): void {
    const cap = FIREFLY_CAP[this.quality];
    const trees = islandLayout(this.def).trees.filter(t => t.kind === 'broadleaf' || t.kind === 'bush' || t.kind === 'palm');
    if (cap === 0 || trees.length === 0) return;
    const n = Math.min(cap, trees.length);
    const base = new Float32Array(n * 3), phase = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = trees[Math.floor(hashStr(`${this.def.id}.ff${i}`) * trees.length) % trees.length];
      base[i * 3] = t.x - this.def.x; base[i * 3 + 1] = t.y + Math.max(1.2, t.h * 0.45); base[i * 3 + 2] = t.z - this.def.z;
      phase[i] = hashStr(`${this.def.id}.fp${i}`) * 20;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('aBase', new THREE.BufferAttribute(base, 3));
    g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    this.flyMat = new THREE.ShaderMaterial({
      vertexShader: FIREFLY_VERT, fragmentShader: FIREFLY_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uSize: { value: 0.55 }, uLevel: { value: 0 } },
    });
    this.flies = new THREE.Points(g, this.flyMat);
    this.flies.frustumCulled = false; this.flies.visible = false; this.flies.userData.skipAutoShadow = true;
    this.owned.push(g, this.flyMat);
    this.group.add(this.flies);
  }

  /** Lamp spots with their glow strength, in world coordinates, for the shared light pool. */
  lightSpots(): PooledSpot[] {
    return this.spots.filter(s => s.kind === 'bonfire' || s.kind === 'tavern' || s.kind === 'post').map(s => ({ x: s.x, y: s.y, z: s.z, strength: s.kind === 'bonfire' ? 1.6 : s.kind === 'tavern' ? 0.9 : 0.6 }));
  }

  get stats(): NightStats { return { posts: this.spots.filter(s => s.kind === 'post' || s.kind === 'pier').length, sprites: this.glows.length + this.fire.length + 1, fireflies: this.flies ? (this.flies.geometry.attributes.aBase.count) : 0, spots: this.spots.length }; }
  get lampGlow(): number { return this.level; }

  update(t: number, dt: number, near: boolean, daylight: number, rain: number, wind: number): void {
    if (!near) { for (const g of this.glows) g.visible = false; if (this.flies) this.flies.visible = false; for (const f of this.fire) f.visible = false; this.bonfireGlow.visible = false; this.level = 0; return; }
    const target = lampLevel(daylight);
    // Smooth, so lamps come on over a few seconds rather than snapping.
    this.level += (target - this.level) * Math.min(1, dt * 1.2);
    const on = this.level > 0.02;
    this.lampMat.color.set('#3a3328').lerp(new THREE.Color('#ffe08a'), this.level);
    this.glowMat.opacity = this.level * 0.85;
    for (const g of this.glows) g.visible = on;
    // Wind and rain gutter the open flames.
    const gutter = 1 - 0.45 * Math.min(1, rain * 1.2 + wind * 0.5);
    this.fireLevel += (target * gutter - this.fireLevel) * Math.min(1, dt * 1.5);
    this.fireMat.opacity = this.fireLevel; this.bigGlowMat.opacity = this.fireLevel * 0.55;
    this.bonfireGlow.visible = this.fireLevel > 0.02;
    this.fire.forEach((f, i) => {
      f.visible = this.fireLevel > 0.02;
      const k = 0.8 + 0.25 * Math.sin(t * 12 + i * 2.7) * Math.sin(t * 7.1 + i);
      f.scale.set(1.7 * k, 2.6 * k, 1);
    });
    this.bonfireGlow.scale.setScalar(12 + 2.5 * Math.sin(t * 8));
    if (this.flies && this.flyMat) {
      const lvl = fireflyLevel(daylight, rain, wind);
      this.flies.visible = lvl > 0.02;
      this.flyMat.uniforms.uTime.value = t;
      this.flyMat.uniforms.uLevel.value = lvl;
    }
  }

  dispose(): void {
    for (const o of this.owned) o.dispose();
    this.group.removeFromParent();
  }
}

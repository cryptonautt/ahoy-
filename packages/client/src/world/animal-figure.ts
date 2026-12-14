// Procedural combat wildlife (snake, boar), standing in for the humanoid Character where an enemy archetype is an animal. It
// implements only the slice of Character that EnemyViews uses (root, height, play/stopPlay/playing, setPose, setWeapon, update,
// dispose), so enemies-view treats both alike. Snake: one scaled, tapering lofted body re-skinned every frame along a slithering
// path (travelling lateral wave; raised head and a lunge when it guards or strikes), with a wedge head, glossy eyes and a flicking
// forked tongue. Boar: the island boar model (sculpted, jointed, gait driven by distance) scaled up, lunging when it gores.
// Facing is +Z (like Character).
import * as THREE from 'three';
import type { Pose } from './characters';
import { body, coat, eye, make, rgb, shade, smoothstep, st } from './animal-models';
import { createSkinMaterial } from './animal-skins';
import { advanceStride, snakeWave } from './animal-motion';
import { animateModel, buildAnimalModel, disposeAnimalModel, tintModel, type AnimalModel } from './animals';

/** Centre line of the snake's body: `n` points from the head (index 0, +Z end) trailing back along -Z. Pure; `out` has 3 floats per point. */
export function snakePath(out: Float32Array, n: number, t: number, speed: number, amp: number, raise: number, lunge: number, length = 1.15): void {
  for (let i = 0; i < n; i++) {
    const s = n <= 1 ? 0 : i / (n - 1);
    const rear = smoothstep(0.42, 0, s);                         // the front of the body that rears up
    out[i * 3] = snakeWave(i, n, t, amp, speed);
    out[i * 3 + 1] = raise * 0.3 * rear * (0.55 + 0.45 * Math.sin(Math.min(1, s / 0.42) * Math.PI * 0.5 + 0.2));
    out[i * 3 + 2] = -s * length * (1 - 0.18 * raise * rear) + lunge * 0.5 * smoothstep(0.5, 0, s) + length * 0.2;
  }
}
/** Body radius (m) at position s (0 head .. 1 tail tip): slim neck, thick middle, long taper. */
export function snakeRadius(s: number): number { return 0.034 * (0.62 + 0.38 * smoothstep(0, 0.28, s)) * (1 - 0.93 * Math.pow(smoothstep(0.55, 1, s), 1.3)) + 0.002; }

export type AnimalKind = 'snake' | 'boar';
interface Shot { pose: Pose; t: number; dur: number; hold: boolean; base: Pose }

const STRIKE = new Set<Pose>(['slash', 'stab', 'lunge', 'shoot']);
const RINGS = 30, SIDES = 9;

export class AnimalFigure {
  readonly root = new THREE.Group();
  readonly height: number;
  private pose: Pose = 'idle';
  private shot: Shot | null = null;
  private mats: THREE.Material[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private clock = 0;
  private fallen = 0;
  // Snake.
  private snakeGeo: THREE.BufferGeometry | null = null;
  private head: THREE.Object3D | null = null;
  private tongue: THREE.Mesh | null = null;
  private path = new Float32Array(RINGS * 3);
  private slither = 0;
  // Boar.
  private model: AnimalModel | null = null;
  private stride = 0;
  private move = 0;

  constructor(readonly kind: AnimalKind, seed = 0) {
    this.clock = (seed % 97) * 0.37;
    if (kind === 'snake') { this.height = 0.45; this.buildSnake(seed); } else { this.height = 1.0; this.buildBoar(seed); }
  }

  private track<T extends THREE.BufferGeometry>(g: T): T { this.geos.push(g); return g; }

  private buildSnake(seed: number): void {
    const green = rgb('#5a6b2e'), dark = rgb('#2a3418'), pale = rgb('#c9c08a');
    const scales = createSkinMaterial('scale'); scales.color.setScalar(1.5); scales.roughness = 0.5; this.mats.push(scales);
    // Body: a tube of SIDES+1 x RINGS vertices re-positioned every frame; colours carry the diamond back pattern and the pale belly.
    const g = this.track(new THREE.BufferGeometry());
    const w = SIDES + 1, pos = new Float32Array(RINGS * w * 3), col = new Float32Array(RINGS * w * 3), uv = new Float32Array(RINGS * w * 2), idx: number[] = [];
    const coatC = coat(green, { belly: pale, bellyAmt: 0.95, mottle: dark, mottleAmt: 0.8, mottleScale: 9, seed: seed * 0.01 });
    for (let i = 0; i < RINGS; i++) for (let j = 0; j <= SIDES; j++) {
      const ang = (j / SIDES) * Math.PI * 2, s = i / (RINGS - 1), o = i * w + j;
      let c = coatC({ s, ang, p: [Math.sin(ang) * 3 + s * 9, Math.cos(ang), s * 14], out: [Math.sin(ang), Math.cos(ang), 0] });
      // Diamond saddles down the back.
      const d = Math.abs(((s * 22) % 1) - 0.5) * 2, back = Math.max(0, Math.cos(ang));
      if (back > 0.45 && d < 0.55) c = shade(c, 0.45 + 0.9 * d);
      col.set(c, o * 3); uv[o * 2] = (j / SIDES) * 1.6; uv[o * 2 + 1] = s * 9;
    }
    for (let i = 0; i < RINGS - 1; i++) for (let j = 0; j < SIDES; j++) { const a = i * w + j; idx.push(a, a + 1, a + w, a + 1, a + w + 1, a + w); }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    this.snakeGeo = g;
    const bodyMesh = new THREE.Mesh(g, scales); bodyMesh.castShadow = true; bodyMesh.frustumCulled = false;
    this.root.add(bodyMesh);
    // Head: a wedge with brow ridges and eyes, plus the tongue.
    const hg = this.track(make(mb => {
      body(mb, [st(0, 0, -0.06, 0.03, 0.022), st(0, 0.002, -0.01, 0.036, 0.026), st(0, 0, 0.035, 0.026, 0.02), st(0, -0.003, 0.07, 0.013, 0.012)], { lod: 0 }, a => (a.out[1] < -0.3 ? pale : shade(green, 1.05)), { rings: 8, sides: 8 });
      for (const sd of [-1, 1]) eye(mb, sd * 0.026, 0.012, 0.024, 0.006, sd, rgb('#e8c43a'));
    }));
    const head = new THREE.Mesh(hg, scales); head.castShadow = true; head.frustumCulled = false;
    this.root.add(head); this.head = head;
    const tg = this.track(new THREE.BufferGeometry());
    tg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, -0.004, 0, 0.002, 0.004, 0, 0.002, 0, 0, 0.05, -0.007, 0, 0.065, 0.0, 0, 0.05, 0, 0, 0.05, 0.007, 0, 0.065, 0.0, 0, 0.056, -0.004, 0, 0.002, 0, 0, 0.05, 0.004, 0, 0.002], 3));
    tg.setIndex([0, 1, 2, 1, 3, 2, 3, 4, 5, 6, 7, 8, 1, 3, 9, 2, 10, 3]);
    const tm = new THREE.MeshBasicMaterial({ color: 0xb02a30, side: THREE.DoubleSide }); this.mats.push(tm);
    const tongue = new THREE.Mesh(tg, tm); tongue.position.set(0, -0.004, 0.068); head.add(tongue); this.tongue = tongue;
    this.slither = (seed % 13) * 0.4;
    snakePath(this.path, RINGS, 0, 0, 0, 0, 0); this.skin();
  }

  private buildBoar(seed: number): void {
    const m = buildAnimalModel('boar');
    tintModel(m, ((seed * 37) % 100) / 100);
    m.root.scale.setScalar(1.35 * m.spec.scale);
    for (const p of m.parts) { p.mesh.castShadow = p.spec.skin !== 'eye'; }
    this.root.add(m.root);
    this.model = m;
    this.stride = (seed % 7) / 7;
  }

  /** Write the current centre line into the body tube and refresh its normals. */
  private skin(): void {
    const g = this.snakeGeo!, pos = g.getAttribute('position') as THREE.BufferAttribute, w = SIDES + 1;
    const T = new THREE.Vector3(), N = new THREE.Vector3(), B = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
    for (let i = 0; i < RINGS; i++) {
      const p = this.path, ia = Math.max(0, i - 1), ib = Math.min(RINGS - 1, i + 1);
      a.set(p[ia * 3], p[ia * 3 + 1], p[ia * 3 + 2]); b.set(p[ib * 3], p[ib * 3 + 1], p[ib * 3 + 2]);
      T.subVectors(a, b).normalize();              // pointing toward the head (+Z): rings run head -> tail, so flip below
      T.negate();
      N.set(0, 1, 0).addScaledVector(T, -T.y).normalize();
      B.crossVectors(T, N);
      const r = snakeRadius(i / (RINGS - 1)), cx = p[i * 3], cy = p[i * 3 + 1] + r, cz = p[i * 3 + 2];
      for (let j = 0; j <= SIDES; j++) {
        const ang = (j / SIDES) * Math.PI * 2, ca = Math.cos(ang) * r * 0.92, sa = Math.sin(ang) * r;
        pos.setXYZ(i * w + j, cx + N.x * ca + B.x * sa, cy + N.y * ca + B.y * sa, cz + N.z * ca + B.z * sa);
      }
    }
    pos.needsUpdate = true;
    g.computeVertexNormals();
    const n = g.getAttribute('normal') as THREE.BufferAttribute;
    for (let i = 0; i < RINGS; i++) { // weld the seam so the shading has no crease
      const o0 = i * w, o1 = i * w + SIDES;
      const x = n.getX(o0) + n.getX(o1), y = n.getY(o0) + n.getY(o1), z = n.getZ(o0) + n.getZ(o1), l = Math.hypot(x, y, z) || 1;
      n.setXYZ(o0, x / l, y / l, z / l); n.setXYZ(o1, x / l, y / l, z / l);
    }
    n.needsUpdate = true;
    // Head sits on the first ring, looking along the neck.
    const h = this.head!, p = this.path, r0 = snakeRadius(0);
    a.set(p[0], p[1] + r0 + 0.004, p[2]); b.set(p[3], p[4] + snakeRadius(1 / (RINGS - 1)) + 0.004, p[5]);
    T.subVectors(a, b).normalize();
    h.position.copy(a); h.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), T);
  }

  setPose(pose: Pose): void { if (this.shot) { this.shot.base = pose; return; } this.pose = pose; }
  setWeapon(): void { /* animals carry nothing */ }
  play(pose: Pose, durationSec: number, hold = false): void {
    this.shot = { pose, t: 0, dur: Math.max(0.05, Number.isFinite(durationSec) ? durationSec : 0.5), hold, base: this.shot ? this.shot.base : this.pose };
  }
  stopPlay(): void { if (this.shot) { this.pose = this.shot.base; this.shot = null; } }
  playing(): Pose | null { return this.shot ? this.shot.pose : null; }

  update(dt: number, _t: number): void {
    this.clock += dt;
    if (this.shot) { this.shot.t += dt; if (this.shot.t >= this.shot.dur && !this.shot.hold) { this.pose = this.shot.base; this.shot = null; } }
    const active = this.shot?.pose ?? this.pose;
    const dead = active === 'fall';
    this.fallen = THREE.MathUtils.clamp(this.fallen + (dead ? dt * 4 : -dt * 4), 0, 1);
    const u = this.shot ? Math.min(1, this.shot.t / this.shot.dur) : 0;
    const strike = STRIKE.has(active) ? Math.sin(Math.min(1, u / 0.45) * Math.PI * 0.5) * (u < 0.6 ? 1 : 1 - (u - 0.6) / 0.4) : 0;
    if (this.kind === 'snake') this.animSnake(active, strike, dt); else this.animBoar(active, strike, dt);
    this.root.rotation.z = this.fallen * (this.kind === 'snake' ? 0 : Math.PI / 2 * 0.9);
  }

  private animSnake(active: Pose, strike: number, dt: number): void {
    const moving = active === 'walk' || active === 'run';
    const alive = 1 - this.fallen;
    const speed = this.fallen > 0.5 ? 0 : moving ? (active === 'run' ? 9 : 5) : 1.4;
    const amp = (moving ? 0.1 : 0.04) * alive;
    const raise = (active === 'guard' || active === 'aim' ? 1 : 0.15) * alive;
    this.slither += dt * speed;
    snakePath(this.path, RINGS, this.slither, 1, amp, raise, strike);
    if (this.fallen > 0.5) for (let i = 0; i < RINGS; i++) this.path[i * 3 + 1] = 0;
    this.skin();
    if (this.tongue) { const fl = Math.max(0, Math.sin(this.clock * 7)) ** 3; this.tongue.scale.set(1, 1, this.fallen > 0.5 ? 0.001 : 0.05 + fl); }
  }

  private animBoar(active: Pose, strike: number, dt: number): void {
    const m = this.model!;
    const moving = active === 'walk' || active === 'run';
    this.move += ((moving ? 1 : 0) - this.move) * (1 - Math.exp(-8 * dt));
    this.stride = advanceStride(this.stride, dt * (active === 'run' ? 3.4 : 1.0) * (moving ? 1 : 0), 0.62);
    animateModel(m, { t: this.clock, state: moving ? 'walk' : 'idle', seed: 0.37, near: active === 'guard' ? 0.9 : 0, look: 0, stride: this.stride, move: this.move });
    // Lowers the head and gores forward.
    m.rig.position.z += strike * 0.22; m.rig.rotation.x += strike * 0.28 - (active === 'guard' ? 0.04 : 0);
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    if (this.model) disposeAnimalModel(this.model);
    this.root.clear();
  }
}

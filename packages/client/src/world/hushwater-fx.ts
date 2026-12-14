// Small pooled ground effects shared by the Killer Croc guards (enemies-view) and Gorgath (gorgath-view): dust puffs, stone chips, flat shock rings,
// wide arc streaks and slowly settling dust. One Sprite pool (soft round data texture, no assets), a handful of ring meshes. No lights, nothing
// per frame once everything has faded. The caller owns `group` and calls update(dt).
import * as THREE from 'three';

let softTex: THREE.DataTexture | null = null;
/** Soft round alpha blob (shared). */
export function softTexture(): THREE.DataTexture {
  if (softTex) return softTex;
  const n = 32, d = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const r = Math.hypot(x - 15.5, y - 15.5) / 16, a = Math.pow(Math.max(0, 1 - r), 1.6); d.set([255, 255, 255, Math.round(a * 255)], (y * n + x) * 4); }
  softTex = new THREE.DataTexture(d, n, n, THREE.RGBAFormat); softTex.needsUpdate = true; return softTex;
}

interface Particle { s: THREE.Sprite; mat: THREE.SpriteMaterial; vx: number; vy: number; vz: number; g: number; drag: number; life: number; age: number; size0: number; size1: number; a0: number; on: boolean }
interface Flat { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; age: number; dur: number; r0: number; r1: number; a0: number; on: boolean; pivot: THREE.Object3D }

export interface PuffOpts { count?: number; spread?: number; up?: number; size?: number; grow?: number; life?: number; color?: number; opacity?: number; gravity?: number }

export class DustFx {
  readonly group = new THREE.Group();
  private parts: Particle[] = [];
  private rings: Flat[] = [];
  private arcs: Flat[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private cursor = 0;
  private rc = 0; private ac = 0;
  private disposed = false;
  /** `max` particles, `flat` ring meshes and as many arc meshes. */
  constructor(max = 64, flat = 4) {
    this.group.name = 'hushwater-dust';
    const tex = softTexture();
    for (let i = 0; i < max; i++) {
      const mat = new THREE.SpriteMaterial({ map: tex, color: 0x8a7a64, transparent: true, depthWrite: false, opacity: 0 });
      const s = new THREE.Sprite(mat); s.visible = false; this.group.add(s);
      this.parts.push({ s, mat, vx: 0, vy: 0, vz: 0, g: 0, drag: 1, life: 1, age: 0, size0: 1, size1: 1, a0: 1, on: false });
    }
    const ringG = new THREE.RingGeometry(0.86, 1, 40), arcG = new THREE.RingGeometry(0.8, 1, 28, 1, -Math.PI / 2 - 1.15, 2.3);
    this.geos.push(ringG, arcG);
    const mk = (g: THREE.BufferGeometry, list: Flat[]): void => {
      const mat = new THREE.MeshBasicMaterial({ color: 0xcdbfa4, transparent: true, depthWrite: false, opacity: 0, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(g, mat); mesh.rotation.x = -Math.PI / 2; mesh.renderOrder = 5; mesh.frustumCulled = false;
      const pivot = new THREE.Group(); pivot.add(mesh); pivot.visible = false; this.group.add(pivot);
      list.push({ mesh, mat, age: 0, dur: 1, r0: 1, r1: 2, a0: 1, on: false, pivot });
    };
    for (let i = 0; i < flat; i++) { mk(ringG, this.rings); mk(arcG, this.arcs); }
  }
  private next(): Particle {
    for (let i = 0; i < this.parts.length; i++) { const p = this.parts[(this.cursor + i) % this.parts.length]; if (!p.on) { this.cursor = (this.cursor + i + 1) % this.parts.length; return p; } }
    const p = this.parts[this.cursor]; this.cursor = (this.cursor + 1) % this.parts.length; return p;   // all busy: recycle the next one
  }
  /** Brownish dust billowing out of (x, y, z): deterministic spread from `seed`. */
  puff(x: number, y: number, z: number, o: PuffOpts = {}, seed = 1): void {
    const n = o.count ?? 8, sp = o.spread ?? 2.2, up = o.up ?? 0.9, size = o.size ?? 0.9, life = o.life ?? 1.1;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + seed * 1.3, k = 0.55 + 0.45 * Math.abs(Math.sin(i * 12.9898 + seed * 78.233));
      const p = this.next();
      p.on = true; p.age = 0; p.life = life * (0.7 + 0.5 * k); p.vx = Math.cos(a) * sp * k; p.vz = Math.sin(a) * sp * k; p.vy = up * (0.5 + 0.7 * k); p.g = o.gravity ?? -0.6; p.drag = 2.2;
      p.size0 = size * 0.5 * (0.7 + 0.5 * k); p.size1 = size * (o.grow ?? 2.2) * (0.7 + 0.5 * k); p.a0 = o.opacity ?? 0.55;
      p.mat.color.setHex(o.color ?? 0x8f7f68); p.mat.blending = THREE.NormalBlending;
      p.s.position.set(x, y + 0.1, z); p.s.visible = true;
    }
  }
  /** Small dark stone chips thrown up and falling back. */
  chips(x: number, y: number, z: number, count = 8, speed = 4.5, seed = 1): void {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + seed * 2.1, k = 0.4 + 0.6 * Math.abs(Math.sin(i * 7.77 + seed * 31.7));
      const p = this.next();
      p.on = true; p.age = 0; p.life = 0.8 + 0.5 * k; p.vx = Math.cos(a) * speed * k * 0.6; p.vz = Math.sin(a) * speed * k * 0.6; p.vy = speed * (0.7 + 0.6 * k); p.g = -16; p.drag = 0.2;
      p.size0 = p.size1 = 0.09 + 0.08 * k; p.a0 = 0.95; p.mat.color.setHex(0x4a423a); p.mat.blending = THREE.NormalBlending;
      p.s.position.set(x, y + 0.15, z); p.s.visible = true;
    }
  }
  /** Embers / sparks: additive, rising, orange. */
  embers(x: number, y: number, z: number, count = 6, seed = 1, color = 0xff8a30): void {
    for (let i = 0; i < count; i++) {
      const a = i * 2.4 + seed, k = 0.3 + 0.7 * Math.abs(Math.sin(i * 5.3 + seed * 17.1));
      const p = this.next();
      p.on = true; p.age = 0; p.life = 0.9 + 0.9 * k; p.vx = Math.cos(a) * 0.8 * k; p.vz = Math.sin(a) * 0.8 * k; p.vy = 1.2 + 1.8 * k; p.g = 0.2; p.drag = 0.8;
      p.size0 = 0.16 * k + 0.05; p.size1 = 0.02; p.a0 = 1; p.mat.color.setHex(color); p.mat.blending = THREE.AdditiveBlending;
      p.s.position.set(x, y, z); p.s.visible = true;
    }
  }
  /** Pebbles and grit shaken loose from the roof: `count` bits dropped inside a disc of `radius` m from height `y`, falling to `floor`. */
  fall(cx: number, y: number, cz: number, radius: number, count: number, seed = 1, floor = 0): void {
    for (let i = 0; i < count; i++) {
      const a = i * 2.399 + seed, r = radius * Math.sqrt(Math.abs(Math.sin(i * 12.9898 + seed * 4.1)));
      const p = this.next(), h = Math.max(0.5, y - floor);
      p.on = true; p.age = 0; p.life = Math.sqrt(2 * h / 14) * (0.9 + 0.3 * Math.abs(Math.sin(i * 3.3 + seed))); p.vx = 0; p.vz = 0; p.vy = 0; p.g = -14; p.drag = 0;
      p.size0 = p.size1 = 0.07 + 0.09 * Math.abs(Math.sin(i * 5.1 + seed)); p.a0 = 0.95; p.mat.color.setHex(0x59504a); p.mat.blending = THREE.NormalBlending;
      p.s.position.set(cx + Math.cos(a) * r, y, cz + Math.sin(a) * r); p.s.visible = true;
    }
  }
  /** A flat ring on the floor expanding from r0 to r1 (m) while it fades. */
  ring(x: number, y: number, z: number, r0: number, r1: number, dur = 0.6, color = 0xcdbfa4, opacity = 0.7, additive = false): void {
    const f = this.rings[this.rc++ % this.rings.length];
    f.on = true; f.age = 0; f.dur = dur; f.r0 = r0; f.r1 = r1; f.a0 = opacity; f.mat.color.setHex(color); f.mat.blending = additive ? THREE.AdditiveBlending : THREE.NormalBlending;
    f.pivot.position.set(x, y + 0.06, z); f.pivot.rotation.y = 0; f.pivot.visible = true;
  }
  /** A wide arc (a 130 degree swathe of dust) sweeping outward in front of `yaw` (forward = (sin, cos)). */
  arc(x: number, y: number, z: number, yaw: number, r0: number, r1: number, dur = 0.45, color = 0xdccfb4, opacity = 0.65): void {
    const f = this.arcs[this.ac++ % this.arcs.length];
    f.on = true; f.age = 0; f.dur = dur; f.r0 = r0; f.r1 = r1; f.a0 = opacity; f.mat.color.setHex(color);
    f.pivot.position.set(x, y + 0.08, z); f.pivot.rotation.y = yaw; f.pivot.visible = true;
  }
  /** Number of live particles / flat effects (tests). */
  live(): number { return this.parts.filter(p => p.on).length + this.rings.filter(r => r.on).length + this.arcs.filter(r => r.on).length; }

  update(dt: number): void {
    if (this.disposed) return;
    for (const p of this.parts) {
      if (!p.on) continue;
      p.age += dt;
      if (p.age >= p.life) { p.on = false; p.s.visible = false; continue; }
      const k = p.age / p.life, d = Math.exp(-p.drag * dt);
      p.vx *= d; p.vz *= d; p.vy = p.vy * d + p.g * dt;
      p.s.position.x += p.vx * dt; p.s.position.y += p.vy * dt; p.s.position.z += p.vz * dt;
      p.s.scale.setScalar(p.size0 + (p.size1 - p.size0) * Math.sqrt(k));
      p.mat.opacity = p.a0 * (1 - k) * Math.min(1, p.age / 0.06);
    }
    for (const f of [...this.rings, ...this.arcs]) {
      if (!f.on) continue;
      f.age += dt;
      if (f.age >= f.dur) { f.on = false; f.pivot.visible = false; continue; }
      const k = f.age / f.dur;
      f.mesh.scale.setScalar(f.r0 + (f.r1 - f.r0) * (1 - Math.pow(1 - k, 2.4)));
      f.mat.opacity = f.a0 * (1 - k) * (1 - k);
    }
  }
  dispose(): void {
    this.disposed = true;
    for (const p of this.parts) p.mat.dispose();
    for (const f of [...this.rings, ...this.arcs]) f.mat.dispose();
    for (const g of this.geos) g.dispose();
    this.group.removeFromParent();
  }
}

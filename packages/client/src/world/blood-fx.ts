// A small pooled droplet spray for enemy hits: one Points object with a ring-buffer pool, gravity, ~0.5 s life, fading out;
// droplets that reach the ground vanish (nothing is left behind). The caller adds `group` to the scene and calls update(dt).
import * as THREE from 'three';
import { BLOOD_COLOR, dropletPlan, type BloodKind } from './hit-fx-plan';
import { softTexture } from './hushwater-fx';

interface P { x: number; y: number; z: number; vx: number; vy: number; vz: number; age: number; life: number; size: number; r: number; g: number; b: number; on: boolean }

export class BloodFx {
  readonly group = new THREE.Group();
  private parts: P[] = [];
  private geo = new THREE.BufferGeometry();
  private mat: THREE.PointsMaterial;
  private pts: THREE.Points;
  private cursor = 0;
  private disposed = false;
  constructor(private readonly max = 96, private readonly groundY: (x: number, z: number) => number = () => 0) {
    this.group.name = 'blood-fx';
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.PointsMaterial({ size: 0.075, map: softTexture(), vertexColors: true, transparent: true, depthWrite: false, sizeAttenuation: true, alphaTest: 0.02 });
    this.pts = new THREE.Points(this.geo, this.mat); this.pts.frustumCulled = false; this.pts.visible = false; this.pts.renderOrder = 4; this.group.add(this.pts);
    for (let i = 0; i < max; i++) this.parts.push({ x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 1, size: 1, r: 0, g: 0, b: 0, on: false });
  }
  /** Droplets spraying from (x, y, z) along the unit direction (dx, dz). */
  splash(x: number, y: number, z: number, dx: number, dz: number, kind: BloodKind, count: number, seed: number): void {
    if (this.disposed || count <= 0) return;
    const c = new THREE.Color(BLOOD_COLOR[kind]);
    for (const d of dropletPlan(count, dx, dz, seed)) {
      const p = this.parts[this.cursor]; this.cursor = (this.cursor + 1) % this.max;
      p.on = true; p.age = 0; p.life = d.life; p.size = d.size; p.x = x; p.y = y; p.z = z; p.vx = d.vx; p.vy = d.vy; p.vz = d.vz; p.r = c.r; p.g = c.g; p.b = c.b;
    }
    this.pts.visible = true;
  }
  /** Live droplets (tests / budget). */
  active(): number { let n = 0; for (const p of this.parts) if (p.on) n++; return n; }
  update(dt: number): void {
    if (this.disposed || !this.pts.visible) return;
    const pos = this.geo.getAttribute('position') as THREE.BufferAttribute, col = this.geo.getAttribute('color') as THREE.BufferAttribute;
    let any = false;
    this.parts.forEach((p, i) => {
      if (p.on) {
        p.age += dt; p.vy -= 9 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
        if (p.age >= p.life || p.y < this.groundY(p.x, p.z)) p.on = false; else any = true;
      }
      const f = p.on ? Math.min(1, 2.2 * (1 - p.age / p.life)) : 0;
      pos.setXYZ(i, p.x, p.on ? p.y : -999, p.z); col.setXYZW(i, p.r, p.g, p.b, f);
    });
    pos.needsUpdate = true; col.needsUpdate = true;
    if (!any) this.pts.visible = false;
  }
  dispose(): void { this.disposed = true; this.geo.dispose(); this.mat.dispose(); this.group.remove(this.pts); }
}

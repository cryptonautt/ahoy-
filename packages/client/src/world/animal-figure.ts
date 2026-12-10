// Procedural combat wildlife (snake, boar): a handful of meshes with a tiny pose animator, standing in for the humanoid
// Character where an enemy archetype is an animal. It implements only the slice of Character that EnemyViews uses
// (root, height, play/stopPlay/playing, setPose, setWeapon, update, dispose), so enemies-view treats both alike.
// Snake: 12 segments undulating along +Z. Boar: body, head, tusks and four swinging legs. Facing is +Z (like Character).
import * as THREE from 'three';
import type { Pose } from './characters';

export type AnimalKind = 'snake' | 'boar';
interface Shot { pose: Pose; t: number; dur: number; hold: boolean; base: Pose }

const STRIKE = new Set<Pose>(['slash', 'stab', 'lunge', 'shoot']);

export class AnimalFigure {
  readonly root = new THREE.Group();
  readonly height: number;
  private pose: Pose = 'idle';
  private shot: Shot | null = null;
  private parts: THREE.Mesh[] = [];
  private mats: THREE.Material[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private seg: THREE.Mesh[] = [];
  private legs: THREE.Mesh[] = [];
  private head: THREE.Object3D | null = null;
  private clock = 0;
  private fallen = 0;

  constructor(readonly kind: AnimalKind, seed = 0) {
    this.clock = (seed % 97) * 0.37;
    if (kind === 'snake') { this.height = 0.45; this.buildSnake(); } else { this.height = 1.0; this.buildBoar(); }
  }

  private mesh(geo: THREE.BufferGeometry, color: string, rough = 0.85): THREE.Mesh {
    const mat = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0 });
    const m = new THREE.Mesh(geo, mat); m.castShadow = true;
    this.geos.push(geo); this.mats.push(mat); this.parts.push(m);
    return m;
  }

  private buildSnake(): void {
    const N = 12;
    for (let i = 0; i < N; i++) {
      const r = i === 0 ? 0.075 : 0.06 * (1 - (i / N) * 0.6);
      const m = this.mesh(new THREE.SphereGeometry(r, 8, 6), i % 3 === 0 ? '#5a6b2e' : '#4a5a26');
      this.seg.push(m); this.root.add(m);
    }
    this.head = this.seg[0];
    for (const s of [-1, 1]) { const e = this.mesh(new THREE.SphereGeometry(0.014, 5, 4), '#f0d040'); e.position.set(0.04 * s, 0.03, 0.04); this.seg[0].add(e); }
  }

  private buildBoar(): void {
    const body = this.mesh(new THREE.SphereGeometry(0.42, 10, 8), '#4b3a30'); body.scale.set(0.8, 0.75, 1.3); body.position.y = 0.6; this.root.add(body);
    const head = new THREE.Group(); head.position.set(0, 0.62, 0.52); this.root.add(head); this.head = head;
    const skull = this.mesh(new THREE.SphereGeometry(0.22, 8, 6), '#43332a'); skull.scale.set(0.9, 0.9, 1.1); head.add(skull);
    const snout = this.mesh(new THREE.CylinderGeometry(0.07, 0.1, 0.22, 8), '#6a5446'); snout.rotation.x = Math.PI / 2; snout.position.set(0, -0.03, 0.26); head.add(snout);
    for (const s of [-1, 1]) {
      const tusk = this.mesh(new THREE.ConeGeometry(0.025, 0.14, 5), '#eadfc4'); tusk.position.set(0.09 * s, -0.08, 0.28); tusk.rotation.x = -0.5; head.add(tusk);
      const ear = this.mesh(new THREE.ConeGeometry(0.06, 0.12, 4), '#3a2c24'); ear.position.set(0.12 * s, 0.17, -0.02); head.add(ear);
    }
    for (const [x, z] of [[-0.2, 0.32], [0.2, 0.32], [-0.2, -0.32], [0.2, -0.32]] as const) {
      const leg = this.mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.4, 6), '#3a2c24'); leg.geometry.translate(0, -0.2, 0); leg.position.set(x, 0.4, z); this.legs.push(leg); this.root.add(leg);
    }
    const tail = this.mesh(new THREE.CylinderGeometry(0.015, 0.02, 0.2, 4), '#3a2c24'); tail.position.set(0, 0.75, -0.62); tail.rotation.x = -0.7; this.root.add(tail);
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
    if (this.kind === 'snake') this.animSnake(active, strike); else this.animBoar(active, strike);
    this.root.rotation.z = this.fallen * (this.kind === 'snake' ? 0 : Math.PI / 2 * 0.9);
  }

  private animSnake(active: Pose, strike: number): void {
    const moving = active === 'walk' || active === 'run';
    const speed = this.fallen > 0.5 ? 0 : moving ? (active === 'run' ? 9 : 5) : 1.4;
    const amp = (moving ? 0.1 : 0.05) * (1 - this.fallen);
    const raise = active === 'guard' || active === 'aim' ? 0.2 : 0;
    const lunge = strike * 0.55;
    for (let i = 0; i < this.seg.length; i++) {
      const s = this.seg[i];
      const k = i * 0.09;
      const wob = Math.sin(this.clock * speed - i * 0.9) * amp * (0.3 + i / this.seg.length);
      // Head forward (+Z), body trailing behind; a raised head lifts the first segments (alert coil), a strike throws it forward.
      const lift = Math.max(0, 1 - i / 4) * raise;
      s.position.set(wob, 0.06 + lift, k * -1 + lunge * Math.max(0, 1 - i / 6));
    }
    if (this.fallen > 0.5) for (const s of this.seg) s.position.y = 0.04;
  }

  private animBoar(active: Pose, strike: number): void {
    const moving = active === 'walk' || active === 'run';
    const f = moving ? (active === 'run' ? 14 : 7) : 0;
    for (let i = 0; i < this.legs.length; i++) this.legs[i].rotation.x = f ? Math.sin(this.clock * f + (i % 2 ? Math.PI : 0) + (i > 1 ? Math.PI / 2 : 0)) * 0.6 : 0;
    if (this.head) {
      const guard = active === 'guard' ? -0.25 : 0;
      this.head.rotation.x = guard + strike * 0.55;      // lowers and gores
      this.head.position.z = 0.52 + strike * 0.18;
    }
  }

  dispose(): void { for (const g of this.geos) g.dispose(); for (const m of this.mats) m.dispose(); this.root.clear(); }
}

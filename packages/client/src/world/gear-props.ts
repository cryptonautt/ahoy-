// Visuals for the voyage-loop gear gates: the storm wall around Lone Palm (gone for ships whose captain holds the Stormcaller's
// sail) and the fallen-rock barrier at Rumour Rock's forge ridge (removed once an Ember breaching cannon has broken it).
// Budget: 1 open cylinder + 5 boxes, built lazily when the camera first comes near, hidden otherwise. No per-frame allocation.
import * as THREE from 'three';
import { GATES, VOYAGE_GATE, VOYAGE_GATE_FLAG, VOYAGE, canPassStormWall, gatePos, groundY, stormWall } from '@ahoy/shared';
import type { Quality } from '../state/store';
import type { QuestWorld } from './quest-world';

const WALL_SHOW_EXTRA = 420;   // m beyond the wall rim before the wall is built/drawn
const WALL_HEIGHT = 70;
const ROCK_SHOW_DIST = 260;

export class GearPropsLayer {
  readonly group = new THREE.Group();
  private wall: THREE.Mesh | null = null;
  private rocks: THREE.Group | null = null;
  private owned: { dispose(): void }[] = [];

  constructor(scene: THREE.Scene, private readonly getWorld: () => QuestWorld | null) {
    this.group.name = 'gear-props';
    scene.add(this.group);
  }

  get wallVisible(): boolean { return !!this.wall && this.wall.visible; }
  get barrierVisible(): boolean { return !!this.rocks && this.rocks.visible; }

  update(dt: number, focus: { x: number; z: number }, quality: Quality): void {
    const w = this.getWorld();
    const sw = stormWall();
    const nearWall = VOYAGE.stormWall.enabled && Math.hypot(focus.x - sw.x, focus.z - sw.z) < sw.radius + WALL_SHOW_EXTRA;
    const open = !!w && canPassStormWall(w.progress.items);
    if (nearWall && !this.wall) this.buildWall(quality);
    if (this.wall) {
      this.wall.visible = nearWall && !open;
      if (this.wall.visible) this.wall.rotation.y += dt * 0.04;
    }
    const gate = GATES.find(g => g.id === VOYAGE_GATE.rumourBarrier)!;
    const gp = gatePos(gate)!;
    const nearRocks = Math.hypot(focus.x - gp.x, focus.z - gp.z) < ROCK_SHOW_DIST;
    if (nearRocks && !this.rocks) this.buildRocks(gp);
    if (this.rocks) this.rocks.visible = nearRocks && !(w?.isFlag(VOYAGE_GATE_FLAG.rumourBarrier) ?? false);
  }

  private buildWall(quality: Quality): void {
    const sw = stormWall();
    const geo = new THREE.CylinderGeometry(sw.radius, sw.radius, WALL_HEIGHT, quality === 'low' ? 24 : 48, 1, true);
    const mat = new THREE.MeshBasicMaterial({ color: 0x27384a, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false, fog: true });
    this.wall = new THREE.Mesh(geo, mat);
    this.wall.position.set(sw.x, WALL_HEIGHT / 2 - 8, sw.z);
    this.wall.frustumCulled = false;
    this.group.add(this.wall);
    this.owned.push(geo, mat);
  }

  private buildRocks(at: { x: number; z: number }): void {
    const mat = new THREE.MeshStandardMaterial({ color: 0x4a4540, roughness: 0.95, flatShading: true });
    const geo = new THREE.DodecahedronGeometry(1, 0);
    const g = new THREE.Group();
    const spec: [number, number, number, number][] = [[0, 0, 2.2, 1.6], [2.2, 0.4, 1.7, 1.3], [-2.0, -0.3, 1.9, 1.4], [0.8, 1.6, 1.5, 1.1], [-0.8, 1.4, 1.3, 1.0]];
    for (const [dx, dz, s, h] of spec) {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(at.x + dx, groundY(at.x + dx, at.z + dz) + h * 0.5, at.z + dz);
      m.scale.set(s, h, s);
      m.rotation.y = dx * 1.3;
      m.castShadow = true;
      g.add(m);
    }
    this.rocks = g;
    this.group.add(g);
    this.owned.push(geo, mat);
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const o of this.owned) o.dispose();
    this.owned = []; this.wall = null; this.rocks = null;
  }
}

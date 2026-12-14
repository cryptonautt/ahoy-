// A farmer's cattle: three highland cows that follow the farmer out to the pasture, graze about them while they work, and are
// driven into the pen behind the house at dusk. Pure positions in `herdTargets` (testable); `Herd` draws them from the world model.
import * as THREE from 'three';
import { groundY, farmerPen, type Settlement, type Villager } from '@ahoy/shared';
import { createFolk, type FolkFigure } from './folk';
import { canLoadWorldModels, loadWorldModels } from './model-library';

export const COWS_PER_FARMER = 3;
const COW_SPEED = 1.0;

/** Where each cow wants to be: round the farmer while they are out (a loose graze that drifts), in the pen while they are not. Pure. */
export function herdTargets(s: Settlement, v: Villager, farmer: { x: number; z: number }, out: boolean, t: number, n = COWS_PER_FARMER): { x: number; z: number }[] {
  const pen = farmerPen(s, v);
  const c = out ? farmer : pen;
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 + 0.7 + Math.sin(t * 0.02 + i * 2.1) * 0.5;
    const r = (out ? 3.2 : 1.8) + (i % 2) * 1.4 + Math.sin(t * 0.03 + i) * 0.6;
    return { x: c.x + Math.cos(a) * r, z: c.z + Math.sin(a) * r };
  });
}

interface Cow { fig: FolkFigure; x: number; z: number; yaw: number; moving: boolean }

export class Herd {
  private cows: Cow[] = [];
  constructor(private group: THREE.Group, private origin: { x: number; z: number }, private seed: number) {}
  get count(): number { return this.cows.length; }

  /** Create the cows once the model is ready (a no-op until then). */
  ensure(at: { x: number; z: number }): void {
    if (this.cows.length || !canLoadWorldModels()) return;
    for (let i = 0; i < COWS_PER_FARMER; i++) {
      const fig = createFolk('highland_cattle', this.seed + i * 0.17);
      if (!fig) { for (const c of this.cows) c.fig.dispose(); this.cows = []; void loadWorldModels(['highland_cattle']); return; }
      this.group.add(fig.root);
      this.cows.push({ fig, x: at.x + i, z: at.z + 1, yaw: 0, moving: false });
    }
  }

  update(dt: number, t: number, targets: { x: number; z: number }[]): void {
    this.cows.forEach((c, i) => {
      const g = targets[i % targets.length];
      const dx = g.x - c.x, dz = g.z - c.z, d = Math.hypot(dx, dz);
      c.moving = d > 0.4;
      if (d > 60) { c.x = g.x; c.z = g.z; }                                  // far behind (or first sighting): snap
      else if (c.moving) { const step = Math.min(d, COW_SPEED * dt); c.x += (dx / d) * step; c.z += (dz / d) * step; c.yaw = Math.atan2(dx, dz); }
      c.fig.setAct(c.moving ? 'walk' : (Math.floor(t / 7 + i * 1.7) % 3 === 0 ? 'look' : 'idle'));
      c.fig.root.position.set(c.x - this.origin.x, Math.max(groundY(c.x, c.z), 0.2), c.z - this.origin.z);
      c.fig.root.rotation.y = c.yaw;
      c.fig.update(dt, t);
    });
  }

  dispose(): void { for (const c of this.cows) c.fig.dispose(); this.cows = []; }
}

// The wolves INSIDE Turtle Cove's boss cave (crescent_bay.moonfang_den): a pack that patrols the way in, between the mouth and the squeeze, and keeps well
// away from the boss arena at the back. Client-only scenery like the island's pack (wolves.ts): the same two models (the scan wolf and the lesser wolf), the
// same size multipliers (wolf-plan.ts WOLF_SIZE), the same behaviour toward the player (they walk, stop and look about; they back away from you and
// never attack). The pure parts (who stands where, where they walk) are in cave-wolf-plan.ts and unit tested.
import * as THREE from 'three';
import { caveConstrain, caveDepth, caveFloorY, type CaveDef } from '@ahoy/shared';
import type { Quality } from '../state/store';
import { ClipCanineRig } from './canine-rig';
import { WOLF_SPECS, loadWolfAsset, wolfLoaderFor } from './wolves';
import { WOLF_SIZE, wolfRadius, type WolfKind } from './wolf-plan';
import { CaveWolfBrain, caveWolfSlots, type CaveWolfSlot } from './cave-wolf-plan';
import { rng, seedOf } from './tiger-plan';

interface Walker { slot: CaveWolfSlot; brain: CaveWolfBrain; rig: ClipCanineRig; scale: number }

export class CaveWolves {
  readonly group = new THREE.Group();
  readonly walkers: Walker[] = [];
  private disposed = false;
  constructor(private readonly cave: CaveDef, quality: Quality, shadows = quality === 'high') {
    this.group.name = 'cave-wolves';
    void this.load(quality, shadows);
  }
  private async load(quality: Quality, shadows: boolean): Promise<void> {
    if (typeof window === 'undefined') return;
    const [a, lesser] = await Promise.all([loadWolfAsset(), loadWolfAsset(wolfLoaderFor('lesser'), 'lesser')]);
    if (this.disposed || !a) return;
    this.spawn(a, lesser, quality, shadows);
  }
  /** Build the walkers from loaded assets (also used directly by tests). */
  spawn(a: { scene: THREE.Object3D; clips: THREE.AnimationClip[] }, lesser: { scene: THREE.Object3D; clips: THREE.AnimationClip[] } | null, quality: Quality, shadows = false): void {
    for (const slot of caveWolfSlots(this.cave, quality)) {
      const kind: WolfKind = slot.kind === 'lesser' && lesser ? 'lesser' : 'alpha';
      const own = kind === 'lesser' && lesser ? lesser : a;
      const seed = seedOf(`${this.cave.id}:cave-wolf:${slot.index}`);
      const rig = new ClipCanineRig(own.scene, own.clips, WOLF_SPECS[kind], shadows, seed, 0.9 + rng(seed)() * 0.2);
      const scale = WOLF_SIZE[kind] * slot.variation;
      rig.root.scale.setScalar(scale);
      this.group.add(rig.root);
      const brain = new CaveWolfBrain(this.cave, slot, seed);
      this.walkers.push({ slot, brain, rig, scale });
      this.place(this.walkers[this.walkers.length - 1]!, 0);
    }
  }
  private place(w: Walker, dt: number): void {
    const b = w.brain, c = this.cave;
    w.rig.apply({ x: b.x, y: caveFloorY(c, b.x, b.z), z: b.z, yaw: b.yaw, pitch: 0, roll: 0, speed: b.speed / w.scale, howl: b.howling, act: b.sitting ? 'sit' : undefined }, dt);
  }
  /** Per frame while the cave is shown; `own` is the local player (they back away from them). */
  update(dt: number, own: { x: number; z: number } | null): void {
    if (this.disposed) return;
    dt = Math.min(0.1, Math.max(0, dt));
    for (const w of this.walkers) {
      w.brain.step(dt, own, (x, z, r) => caveDepth(this.cave, x, z).d >= r);
      const q = caveConstrain(this.cave, w.brain.x, w.brain.z, wolfRadius(w.slot.kind) * w.scale);
      w.brain.x = q.x; w.brain.z = q.z;
      this.place(w, dt);
    }
  }
  dispose(): void {
    this.disposed = true;
    for (const w of this.walkers) w.rig.dispose();
    this.walkers.length = 0;
    this.group.removeFromParent();
  }
}

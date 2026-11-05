// Per-object opacity fading for entities entering/leaving interest range (W5).
// Most world materials are cached and shared (per faction / per prop type), so fading one object by touching its
// material would fade every object of that kind. Instead, while an object is partially faded we swap its materials for
// private transparent clones and restore the shared originals once it is fully visible again.
// Objects whose material is animated by their owner (glints, halos, pulsing rings) set `userData.selfFade = true`;
// the fader leaves them alone and the owner multiplies its own opacity by the fade value.
import * as THREE from 'three';

type Renderable = THREE.Mesh | THREE.Sprite | THREE.Points | THREE.Line;

interface Swap { obj: Renderable; original: THREE.Material | THREE.Material[]; clone: THREE.Material | THREE.Material[] }

function isRenderable(o: THREE.Object3D): o is Renderable {
  return (o as THREE.Mesh).isMesh === true || (o as THREE.Sprite).isSprite === true || (o as THREE.Points).isPoints === true || (o as THREE.Line).isLine === true;
}

function cloneMat(m: THREE.Material): THREE.Material {
  const c = m.clone();
  c.transparent = true;
  c.userData.baseOpacity = m.opacity;
  return c;
}

export class MaterialFader {
  private swaps: Swap[] = [];
  private value = 1;

  constructor(private root: THREE.Object3D) {}

  get alpha(): number { return this.value; }

  /** Set the object's overall opacity (0..1). Cheap when unchanged. */
  set(alpha: number): void {
    const a = Math.max(0, Math.min(1, alpha));
    if (a === this.value && (a < 1 ? this.swaps.length > 0 : this.swaps.length === 0)) return;
    this.value = a;
    if (a >= 1) { this.restore(); this.root.visible = true; return; }
    if (this.swaps.length === 0) this.swapIn();
    for (const s of this.swaps) {
      const list = Array.isArray(s.clone) ? s.clone : [s.clone];
      for (const m of list) m.opacity = (m.userData.baseOpacity as number) * a;
    }
    this.root.visible = a > 0.001;
  }

  private swapIn(): void {
    this.root.traverse((o) => {
      if (!isRenderable(o) || o.userData.selfFade) return;
      const original = o.material as THREE.Material | THREE.Material[];
      const clone = Array.isArray(original) ? original.map(cloneMat) : cloneMat(original);
      o.material = clone;
      this.swaps.push({ obj: o, original, clone });
    });
  }

  private restore(): void {
    for (const s of this.swaps) {
      s.obj.material = s.original;
      const list = Array.isArray(s.clone) ? s.clone : [s.clone];
      for (const m of list) m.dispose();
    }
    this.swaps.length = 0;
  }

  /** Release any private clones (call when the object is disposed). */
  dispose(): void { this.restore(); }
}

/** Seconds for an entity to fade in / out when it enters or leaves the snapshot (interest range). */
export const FADE_SEC = 0.5;

/** Fade state shared by every snapshot entity: `dir` +1 = fading in / visible, -1 = leaving. */
export class FadeState {
  value: number;
  dir: 1 | -1 = 1;
  constructor(startVisible: boolean) { this.value = startVisible ? 1 : 0; }
  step(dt: number): number {
    this.value = Math.max(0, Math.min(1, this.value + (this.dir * dt) / FADE_SEC));
    return this.value;
  }
  get gone(): boolean { return this.dir < 0 && this.value <= 0; }
  /** Smoothed 0..1 for visuals. */
  get eased(): number { const v = this.value; return v * v * (3 - 2 * v); }
}

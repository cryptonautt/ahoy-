// White hit flash for figures that have no setFlash of their own (the humanoid Character and AnimalFigure). While the flash is
// on, every mesh under the figure root whose material has an emissive colour is switched to a per-figure clone of that material
// with a white emissive; when it ends the original is put back. The shared character material is never mutated.
import * as THREE from 'three';

type Emissive = THREE.Material & { emissive: THREE.Color; emissiveIntensity: number };
const hasEmissive = (m: THREE.Material): m is Emissive => 'emissive' in m && (m as Emissive).emissive instanceof THREE.Color;

export class MaterialFlash {
  private clones = new Map<THREE.Material, Emissive>();
  private swapped = new Map<THREE.Mesh, { orig: THREE.Material; flash: Emissive }>();
  /** `amount` 0..1 (0 restores). */
  set(root: THREE.Object3D, amount: number): void {
    if (amount <= 0) { this.restore(); return; }
    if (!this.swapped.size) {
      root.traverse((o) => {
        const m = o as THREE.Mesh; if (!m.isMesh || Array.isArray(m.material) || !hasEmissive(m.material)) return;
        let c = this.clones.get(m.material);
        if (!c) { c = m.material.clone() as Emissive; this.clones.set(m.material, c); }
        this.swapped.set(m, { orig: m.material, flash: c }); m.material = c;
      });
    }
    const k = Math.min(1, amount / 0.12);
    for (const { flash } of this.swapped.values()) { flash.emissive.setRGB(0.85, 0.85, 0.85); flash.emissiveIntensity = k; }
  }
  /** True while the original materials are swapped out. */
  get on(): boolean { return this.swapped.size > 0; }
  restore(): void {
    for (const [m, s] of this.swapped) if (m.material === s.flash) m.material = s.orig;   // a fade that re-assigned the material wins
    this.swapped.clear();
  }
  dispose(): void { this.restore(); for (const c of this.clones.values()) c.dispose(); this.clones.clear(); }
}

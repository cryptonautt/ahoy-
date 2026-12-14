// A faint mist that hangs low over Hushwater's pool and the guards' porch in front of the waterfall cave: a few big soft flat layers (planes lying just above the water) drifting slowly on
// the water, thicker at dawn and dusk. Island-local coordinates (the group is a child of the island's group). Cheap: no texture file (the shared soft
// blob), no light, 2 / 5 / 8 layers by quality.
import * as THREE from 'three';
import { HUSHWATER_ID, hushwaterGuardPost, waterfallOf, type IslandDef } from '@ahoy/shared';
import type { Quality } from '../state/store';
import { softTexture } from './hushwater-fx';

export const MIST_COUNT: Record<Quality, number> = { low: 2, medium: 5, high: 8 };
/** Opacity factor for the time of day: 1 at the dim ends of the day, a little thinner at noon, thin at night (the moon would not light it). */
export const mistDensity = (daylight: number): number => 0.35 + 0.65 * (1 - Math.abs(2 * Math.min(1, Math.max(0, daylight)) - 0.6)) * 0.9;

export interface Mist { group: THREE.Group; update(t: number, daylight: number): void; dispose(): void }
export function buildPoolMist(def: IslandDef, quality: Quality): Mist | null {
  if (def.id !== HUSHWATER_ID) return null;
  const f = waterfallOf(def), post = hushwaterGuardPost();
  const group = new THREE.Group(); group.name = 'hushwater-mist';
  const n = MIST_COUNT[quality], mats: THREE.MeshBasicMaterial[] = [], geo = new THREE.PlaneGeometry(1, 1), sprites: { s: THREE.Mesh; cx: number; cz: number; r: number; ph: number; size: number; base: number }[] = [];
  for (let i = 0; i < n; i++) {
    const mat = new THREE.MeshBasicMaterial({ map: softTexture(), color: 0xc9d8e0, transparent: true, depthWrite: false, opacity: 0, side: THREE.DoubleSide }); mats.push(mat);
    const s = new THREE.Mesh(geo, mat); s.renderOrder = 2; s.rotation.x = -Math.PI / 2; s.frustumCulled = false; group.add(s);
    // the first two sit over the porch, the rest ring the pool
    const porch = i < 2 && n > 2 || n === 2 && i === 1, a = (i / Math.max(1, n)) * Math.PI * 2 + 0.7;
    const cx = (porch ? post.x : f.pool.x + Math.cos(a) * f.pool.r * 0.45) - def.x, cz = (porch ? post.z : f.pool.z + Math.sin(a) * f.pool.r * 0.45) - def.z;
    sprites.push({ s, cx, cz, r: 2.5 + 1.5 * ((i * 37) % 5) / 5, ph: i * 1.9, size: 9 + 5 * ((i * 53) % 7) / 7, base: 0.1 + 0.05 * ((i * 29) % 3) / 3 });
  }
  return {
    group,
    update(t, daylight) {
      const d = mistDensity(daylight);
      for (const m of sprites) {
        m.s.position.set(m.cx + Math.cos(t * 0.05 + m.ph) * m.r, f.pool.y + 0.9 + 0.25 * Math.sin(t * 0.13 + m.ph), m.cz + Math.sin(t * 0.04 + m.ph * 1.3) * m.r);
        m.s.scale.set(m.size * (1 + 0.06 * Math.sin(t * 0.2 + m.ph)), m.size * (0.8 + 0.1 * Math.sin(t * 0.17 + m.ph)), 1);
        (m.s.material as THREE.MeshBasicMaterial).opacity = m.base * d;
      }
    },
    dispose() { geo.dispose(); for (const m of mats) m.dispose(); group.removeFromParent(); },
  };
}

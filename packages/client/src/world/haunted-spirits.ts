// More haunting for Whisper Steps: pale hooded figures that stand among the graves and ruins at dusk and night, turning slowly
// to face whoever walks near; sickly green grave-lights that pulse low in the grass; and a low canopy of dark cloud that
// smothers the island's sky. Island-local coordinates; additive/translucent only (no real lights); seeded by hash, no
// Math.random; every geometry/material is released by dispose().
import * as THREE from 'three';
import { groundY, hash as ihash, type IslandDef } from '@ahoy/shared';
import type { Quality } from '../state/store';

export interface Haunt { x: number; z: number; r: number; w: number }
export interface SpiritTier { figures: number; graveLights: number; clouds: number }
export const SPIRIT_TIERS: Record<Quality, SpiritTier> = {
  low: { figures: 0, graveLights: 0, clouds: 0 },
  medium: { figures: 4, graveLights: 10, clouds: 8 },
  high: { figures: 7, graveLights: 22, clouds: 14 },
};

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

/** A hooded, tattered shroud about 1.9 m tall; vertex colour fades from a pale head to black at the hem (additive: black = gone). */
function shroudGeometry(): THREE.BufferGeometry {
  const rings = 14, seg = 10, pos: number[] = [], col: number[] = [], idx: number[] = [];
  // profile: [height, radius] — hood, shoulders, long hanging robe flaring out at the foot
  const prof = (v: number): [number, number] => {
    const y = v * 1.9;
    const r = v > 0.86 ? 0.16 * Math.sin((1 - v) / 0.14 * Math.PI * 0.5 + 0.2) + 0.02 : v > 0.74 ? 0.17 + (0.86 - v) * 0.5 : 0.23 + (0.74 - v) * 0.45;
    return [y, r];
  };
  for (let i = 0; i <= rings; i++) {
    const v = i / rings, [y, r] = prof(v);
    for (let j = 0; j <= seg; j++) {
      const a = (j / seg) * Math.PI * 2;
      // ragged hem: the lowest rings are cut into long tatters
      const tat = v < 0.2 ? 1 - 0.55 * (0.5 + 0.5 * Math.sin(a * 5 + 1.3)) * (1 - v / 0.2) : 1;
      const yy = y + (v < 0.2 ? -0.18 * (1 - tat) : 0);
      pos.push(Math.cos(a) * r, yy, Math.sin(a) * r);
      const b = Math.pow(clamp01(v * 1.25), 0.8);
      col.push(0.62 * b, 0.82 * b, 1 * b);
    }
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < seg; j++) {
    const a = i * (seg + 1) + j, b = a + seg + 1;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

export interface Spirits {
  group: THREE.Group;
  figures: THREE.Mesh[];
  update(t: number, night: number, cam: THREE.Vector3, defX: number, defZ: number, rain: number): void;
  dispose(): void;
}

export function buildSpirits(def: IslandDef, quality: Quality, haunts: Haunt[], glow: THREE.Texture, seedKey = 'spirits'): Spirits {
  const tier = SPIRIT_TIERS[quality];
  const group = new THREE.Group(); group.name = 'haunted-spirits';
  const owned: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(o: T): T => { owned.push(o); return o; };
  const sd = def.id.length * 4099 + seedKey.length;
  const h = (k: number, salt: number): number => ihash(k, salt, sd);
  const places = haunts.length ? haunts : [{ x: 0, z: 0, r: 12, w: 1 }];
  const total = places.reduce((a, p) => a + p.w, 0);
  const pick = (u: number): Haunt => { let a = u * total; for (const p of places) { a -= p.w; if (a <= 0) return p; } return places[places.length - 1]!; };

  // ── Figures ──
  const figures: THREE.Mesh[] = [];
  const fig: { mesh: THREE.Mesh; x: number; z: number; ph: number; drift: number; ang: number; r: number }[] = [];
  if (tier.figures) {
    const geo = own(shroudGeometry());
    const mat = own(new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, opacity: 1 }));
    for (let i = 0; i < tier.figures; i++) {
      const p = pick(h(i, 1)), a = h(i, 2) * Math.PI * 2, r = h(i, 3) * Math.max(2, p.r);
      const m = new THREE.Mesh(geo, mat);
      m.userData.skipAutoShadow = true; m.frustumCulled = false; m.visible = false;
      fig.push({ mesh: m, x: p.x + Math.cos(a) * r, z: p.z + Math.sin(a) * r, ph: h(i, 4) * 40, drift: h(i, 5) < 0.4 ? 1 : 0, ang: a, r });
      figures.push(m); group.add(m);
    }
  }

  // ── Grave lights ──
  let lights: THREE.Points | null = null, lightPos: Float32Array | null = null, lightCol: Float32Array | null = null;
  const lightData: { x: number; z: number; ph: number; s: number }[] = [];
  if (tier.graveLights) {
    for (let i = 0; i < tier.graveLights; i++) {
      const p = pick(h(i, 11)), a = h(i, 12) * Math.PI * 2, r = Math.sqrt(h(i, 13)) * (p.r + 2);
      lightData.push({ x: p.x + Math.cos(a) * r, z: p.z + Math.sin(a) * r, ph: h(i, 14) * 60, s: 0.7 + h(i, 15) * 0.8 });
    }
    lightPos = new Float32Array(tier.graveLights * 3); lightCol = new Float32Array(tier.graveLights * 3);
    const g = own(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(lightPos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(lightCol, 3).setUsage(THREE.DynamicDrawUsage));
    const m = own(new THREE.PointsMaterial({ map: glow, size: 2.4, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true }));
    lights = new THREE.Points(g, m); lights.frustumCulled = false; lights.userData.skipAutoShadow = true; lights.visible = false;
    lightData.forEach((l, i) => { lightPos![i * 3] = l.x; lightPos![i * 3 + 1] = Math.max(groundY(def.x + l.x, def.z + l.z), 0) + 0.35; lightPos![i * 3 + 2] = l.z; });
    group.add(lights);
  }

  // ── Cloud canopy ──
  const clouds: { s: THREE.Sprite; bx: number; bz: number; ph: number }[] = [];
  let cloudMat: THREE.SpriteMaterial | null = null;
  if (tier.clouds) {
    cloudMat = own(new THREE.SpriteMaterial({ map: glow, color: '#1b2226', transparent: true, depthWrite: false, opacity: 0.4 }));
    for (let i = 0; i < tier.clouds; i++) {
      const a = h(i, 21) * Math.PI * 2, r = Math.sqrt(h(i, 22)) * def.radius * 0.8;
      const s = new THREE.Sprite(cloudMat);
      s.position.set(Math.cos(a) * r, 52 + h(i, 23) * 28, Math.sin(a) * r);
      s.scale.set(110 + 90 * h(i, 24), 38 + 24 * h(i, 25), 1); s.userData.skipAutoShadow = true;
      clouds.push({ s, bx: s.position.x, bz: s.position.z, ph: h(i, 26) * 30 }); group.add(s);
    }
  }

  return {
    group, figures,
    update(t, night, cam, defX, defZ, rain): void {
      const dusk = clamp01((night - 0.12) / 0.5);
      for (const f of fig) {
        const m = f.mesh;
        m.visible = dusk > 0.02;
        if (!m.visible) continue;
        const a = f.ang + (f.drift ? t * 0.03 : 0);
        const x = f.x + (f.drift ? Math.cos(a) * 3 - Math.cos(f.ang) * 3 : 0), z = f.z + (f.drift ? Math.sin(a) * 3 - Math.sin(f.ang) * 3 : 0);
        m.position.set(x, Math.max(groundY(defX + x, defZ + z), 0) + 0.05 + 0.12 * Math.sin(t * 0.6 + f.ph), z);
        // Always turned slowly to watch the player; swaying a little.
        const want = Math.atan2(cam.x - (defX + x), cam.z - (defZ + z));
        let d = want - m.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d));
        m.rotation.y += d * 0.02;
        m.rotation.z = Math.sin(t * 0.7 + f.ph) * 0.03; m.rotation.x = Math.sin(t * 0.5 + f.ph * 1.3) * 0.025;
        m.scale.set(1, 1 + 0.03 * Math.sin(t * 1.1 + f.ph), 1);
      }
      if (fig.length) {
        // One shared material: breathe in and out together, with a rare stutter.
        const mat = fig[0]!.mesh.material as THREE.MeshBasicMaterial;
        const stutter = Math.sin(t * 13.1) * Math.sin(t * 2.3) > 0.93 ? 0.35 : 1;
        mat.opacity = dusk * (0.28 + 0.2 * Math.sin(t * 0.4)) * stutter * (1 - 0.4 * clamp01(rain));
      }
      if (lights && lightPos && lightCol) {
        const b = 0.25 + 0.75 * clamp01(night * 1.4);
        lights.visible = true;
        lightData.forEach((l, i) => {
          const f = b * (0.3 + 0.7 * Math.max(0, Math.sin(t * 0.5 * l.s + l.ph))) * (0.88 + 0.12 * Math.sin(t * 5.3 + l.ph));
          lightCol![i * 3] = 0.25 * f; lightCol![i * 3 + 1] = 1.0 * f; lightCol![i * 3 + 2] = 0.55 * f;
          lightPos![i * 3 + 1] = Math.max(groundY(defX + l.x, defZ + l.z), 0) + 0.3 + 0.18 * Math.sin(t * 0.9 + l.ph);
        });
        (lights.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
        (lights.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
      }
      if (cloudMat) {
        cloudMat.opacity = 0.34 + 0.2 * night + 0.1 * clamp01(rain);
        for (const c of clouds) c.s.position.set(c.bx + Math.sin(t * 0.012 + c.ph) * 14, c.s.position.y, c.bz + Math.cos(t * 0.01 + c.ph) * 14);
      }
    },
    dispose(): void { for (const o of owned) o.dispose(); group.removeFromParent(); },
  };
}

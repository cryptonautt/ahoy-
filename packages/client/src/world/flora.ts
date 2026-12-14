// Textured tree species for the islands (public/models/flora/flora.glb, built by scripts/build-flora.mjs from the tree pack
// "27 trees, 3 seasons" and the ponderosa pines of the pine-forest scene). They draw the broadleaf and pine trees of the shared layout
// (the same places and heights as the server's solid trunks); palms and bushes stay with the forest's own models.
//
// Each island grows its own species and season (FLORA_PALETTES). Like the realistic trees, every tree is drawn in the detail tier
// that matches its distance to the viewer (full near, mid, then a light tier), and the leaves sway with the island wind.
import * as THREE from 'three';
import type { IslandDef, Tree, TreeKind } from '@ahoy/shared';
import { hashStr } from './mesher';
import { applyWindSway, type WindUniforms } from './islandweather';
import type { FloraModels, FloraTree } from './env-models';

/** Species (flora.glb ids) per tree kind for one island. */
export interface FloraPalette { broadleaf: readonly string[]; pine: readonly string[] }

/**
 * Who grows what. Saltborn Cay: hardy scrub trees and a few ponderosas on the sand. Lone Palm: orchard and shade trees among the
 * palms. Crescent Bay: the lush bay, beech, oak, birch and ponderosa. Sleeper's Isle: autumn, for its still, mournful water.
 * Whisper Steps (rumour_rock) is desolate and haunted, so its living trees are only bare oaks and dead pines.
 */
export const FLORA_PALETTES: Readonly<Record<string, FloraPalette>> = {
  saltborn_cay: { broadleaf: ['walnut_summer', 'fruit_summer', 'birch_summer', 'oak_summer'], pine: ['pine_summer', 'ponderosa_young', 'tallpine_summer'] },
  lone_palm: { broadleaf: ['fruit_summer', 'plane_summer', 'walnut_summer', 'fruit_spring'], pine: ['cypress_summer', 'pine_summer'] },
  crescent_bay: { broadleaf: ['beech_summer', 'oak_summer', 'birch_summer', 'birch_spring', 'poplar_summer', 'plane_summer'], pine: ['ponderosa_a', 'ponderosa_b', 'ponderosa_c', 'pine_summer', 'tallpine_summer'] },
  sleepers_isle: { broadleaf: ['oak_autumn', 'beech_autumn', 'birch_autumn', 'plane_autumn', 'bare_oak'], pine: ['cypress_summer', 'tallpine_summer', 'dead_pine', 'pine_summer'] },
  rumour_rock: { broadleaf: ['bare_oak'], pine: ['dead_pine'] },
};
export const floraPalette = (islandId: string): FloraPalette | null => FLORA_PALETTES[islandId] ?? null;
/** The kinds the flora draws; everything else (palms, bushes) stays with the forest's own trees. */
export const FLORA_KINDS: readonly TreeKind[] = ['broadleaf', 'pine'];
export const isFloraKind = (k: TreeKind): boolean => FLORA_KINDS.includes(k);

/** The species a tree grows: stable per tree, spread over the palette's species that actually exist in the file. */
export function floraSpecies(t: Pick<Tree, 'x' | 'z' | 'kind'>, palette: FloraPalette, models: FloraModels): FloraTree | null {
  const list = (t.kind === 'pine' ? palette.pine : t.kind === 'broadleaf' ? palette.broadleaf : []).filter(id => models.has(id));
  if (!list.length) return null;
  return models.get(list[Math.min(list.length - 1, Math.floor(hashStr(`${t.x},${t.z}`, 5) * list.length))]!) ?? null;
}

const geoTriangles = (g: THREE.BufferGeometry): number => (g.getIndex() ? g.getIndex()!.count : g.getAttribute('position').count) / 3;
const _col = new THREE.Color();

/**
 * Leaf cards are lit as part of the crown: the back of a card keeps the front's normal instead of flipping, so the underside of a
 * canopy is shaded softly rather than going black (the same treatment as the forest's other leaves).
 */
function noFlip(m: THREE.MeshStandardMaterial): void {
  const prevKey = m.customProgramCacheKey.bind(m), prev = m.onBeforeCompile;
  m.customProgramCacheKey = () => `${prevKey()}|leafnoflip`;
  m.onBeforeCompile = (shader, renderer) => {
    prev.call(m, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'));
  };
}

export interface FloraSet { dispose(): void; readonly triangles: number; update(vx: number, vz: number): void }

/**
 * Draw `trees` (broadleaf and pine only) with the flora species of `palette`. `radii` = metres from the viewer inside which a
 * tree is drawn in full / mid detail (beyond: the light tier). `onMaterial` sees every material made (island wetness).
 */
export function populateFlora(group: THREE.Group, def: IslandDef, trees: readonly Tree[], models: FloraModels, palette: FloraPalette, radii: readonly [number, number], wind: WindUniforms | undefined, onMaterial?: (m: THREE.MeshStandardMaterial) => void): FloraSet {
  const made: THREE.InstancedMesh[] = [], mats: THREE.MeshStandardMaterial[] = [];
  const mine = (src: THREE.MeshStandardMaterial, leaf: boolean): THREE.MeshStandardMaterial => {
    const m = src.clone();
    m.roughness = Math.max(m.roughness, 0.8); m.metalness = 0;
    if (leaf) { m.side = THREE.DoubleSide; noFlip(m); }
    if (wind) applyWindSway(m, wind);
    mats.push(m); onMaterial?.(m);
    return m;
  };
  const barkMats = new Map<string, THREE.MeshStandardMaterial>(), leafMats = new Map<string, THREE.MeshStandardMaterial>();
  const tiers = ['full', 'mid', 'low'] as const;
  interface Group { xs: number[]; zs: number[]; mats: THREE.Matrix4[]; tints: THREE.Color[]; bark: (THREE.InstancedMesh | null)[]; leaves: (THREE.InstancedMesh | null)[] }
  const bySpecies = new Map<string, { sp: FloraTree; list: Tree[] }>();
  for (const t of trees) {
    if (!isFloraKind(t.kind)) continue;
    const sp = floraSpecies(t, palette, models);
    if (!sp) continue;
    const e = bySpecies.get(sp.id) ?? { sp, list: [] };
    e.list.push(t); bySpecies.set(sp.id, e);
  }
  const groups: Group[] = [];
  const q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), e = new THREE.Euler();
  for (const { sp, list } of bySpecies.values()) {
    const g: Group = {
      xs: list.map(t => t.x), zs: list.map(t => t.z), bark: [], leaves: [],
      mats: list.map(t => {
        e.set(0, hashStr(`${t.x},${t.z}`, 1) * Math.PI * 2, 0, 'YXZ'); q.setFromEuler(e);
        p.set(t.x - def.x, t.y - 0.1, t.z - def.z);
        const w = (t.w ?? 1) * (0.92 + 0.16 * hashStr(`${t.x},${t.z}`, 7));
        return new THREE.Matrix4().compose(p, q, s.set(t.h * w, t.h, t.h * w));
      }),
      // a little variety in each crown's green (or gold): the file's own vertex colours carry the season
      tints: list.map(t => { _col.setRGB(1, 1, 1).offsetHSL((hashStr(`${t.x},${t.z}`, 8) - 0.5) * 0.03, 0, (hashStr(`${t.x},${t.z}`, 3) - 0.5) * 0.12); return _col.clone(); }),
    };
    if (sp.barkMat && !barkMats.has(sp.id)) barkMats.set(sp.id, mine(sp.barkMat, false));
    if (sp.leafMat && !leafMats.has(sp.id)) leafMats.set(sp.id, mine(sp.leafMat, true));
    for (const tier of tiers) {
      const T = sp.tiers[tier];
      const make = (geo: THREE.BufferGeometry | null, mat: THREE.Material | undefined, withColor: boolean): THREE.InstancedMesh | null => {
        if (!geo || !mat) return null;
        const im = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
        im.count = 0; im.frustumCulled = false; im.userData.skipAutoShadow = true; im.castShadow = false;
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        if (withColor) { im.setColorAt(0, g.tints[0]!); im.instanceColor!.setUsage(THREE.DynamicDrawUsage); }
        group.add(im); made.push(im);
        return im;
      };
      g.bark.push(make(T.bark, barkMats.get(sp.id), false));
      g.leaves.push(make(T.leaves, leafMats.get(sp.id), true));
    }
    groups.push(g);
  }
  let triangles = 0;
  const r0 = radii[0] * radii[0], r1 = radii[1] * radii[1];
  const update = (vx: number, vz: number): void => {
    triangles = 0;
    for (const g of groups) {
      const n = [0, 0, 0];
      for (let i = 0; i < g.xs.length; i++) {
        const dx = g.xs[i]! - vx, dz = g.zs[i]! - vz, d2 = dx * dx + dz * dz, t = d2 < r0 ? 0 : d2 < r1 ? 1 : 2, k = n[t]!++;
        g.bark[t]?.setMatrixAt(k, g.mats[i]!);
        const lv = g.leaves[t];
        if (lv) { lv.setMatrixAt(k, g.mats[i]!); lv.setColorAt(k, g.tints[i]!); }
      }
      for (let t = 0; t < 3; t++) {
        const b = g.bark[t], l = g.leaves[t];
        if (b) { b.count = n[t]!; b.instanceMatrix.needsUpdate = true; triangles += geoTriangles(b.geometry) * n[t]!; }
        if (l) { l.count = n[t]!; l.instanceMatrix.needsUpdate = true; l.instanceColor!.needsUpdate = true; triangles += geoTriangles(l.geometry) * n[t]!; }
      }
    }
  };
  update(1e9, 1e9);   // until a viewer is known, everything is light
  return {
    get triangles() { return triangles; }, update,
    // the geometries and pictures belong to the shared model cache; only the instances and this forest's material copies are ours
    dispose() { for (const o of made) { group.remove(o); o.dispose(); } for (const m of mats) m.dispose(); },
  };
}

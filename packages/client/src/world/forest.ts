// Island forests: every Tree of the shared layout (shared/src/settlements.ts islandLayout().trees) as instanced meshes,
// one InstancedMesh pair per tree kind (trunk + crown): palms with a leaning trunk and a drooping frond crown, broadleaf
// with a rounded canopy, pines as stacked cones, low bushes. Colours vary per tree from a hash. The server treats the
// same trunks as solid, so the trees you can walk between are the trees you see.
import * as THREE from 'three';
import { islandLayout, type IslandDef, type Tree, type TreeKind } from '@ahoy/shared';
import type { Quality } from '../state/store';
import { hashStr } from './mesher';
import { applyWindSway, type WindUniforms } from './islandweather';

/** Fraction of the layout's trees drawn per quality (the choice is deterministic per tree, so it never flickers). */
/** Same on every quality level: graphics quality only changes how things are drawn, never what is in the world (fairness). Trunks are solid on the server, so every client must see every tree; only mesh detail varies. */
export const FOREST_KEEP: Record<Quality, number> = { low: 1, medium: 1, high: 1 };

export type TreeCounts = Record<TreeKind, number>;
export const emptyCounts = (): TreeCounts => ({ palm: 0, broadleaf: 0, pine: 0, bush: 0 });

/** Which trees are drawn at this quality (stable: tree i is kept if its hash is under the quality's fraction). */
export function forestPlan(def: IslandDef, quality: Quality): Tree[] {
  const trees = islandLayout(def).trees;
  const keep = FOREST_KEEP[quality];
  if (keep >= 1) return trees;
  return trees.filter((t, i) => hashStr(`${def.id}.t${i}`) < keep);
}

export function countByKind(trees: readonly Tree[]): TreeCounts {
  const c = emptyCounts();
  for (const t of trees) c[t.kind]++;
  return c;
}

/** A palm frond crown: seven drooping leaves around the origin. */
function frondGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const leaves = 7;
  for (let k = 0; k < leaves; k++) {
    const a = (k / leaves) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
    const len = 3.0, w = 0.5;
    const mx = ca * len * 0.55, mz = sa * len * 0.55, tx = ca * len, tz = sa * len;
    const px = -sa * w, pz = ca * w;
    pos.push(0, 0, 0, mx + px, 0.4, mz + pz, mx - px, 0.4, mz - pz, mx + px, 0.4, mz + pz, tx, -0.6, tz, mx - px, 0.4, mz - pz);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/** Three stacked cones of unit height and unit base radius (a pine), apex at y = 1. */
function pineGeometry(): THREE.BufferGeometry {
  const parts = [new THREE.ConeGeometry(1, 0.42, 7).translate(0, 0.21 + 0.14, 0), new THREE.ConeGeometry(0.78, 0.4, 7).translate(0, 0.2 + 0.4, 0), new THREE.ConeGeometry(0.52, 0.38, 7).translate(0, 0.19 + 0.66, 0)];
  const pos: number[] = [], idx: number[] = [];
  let base = 0;
  for (const g of parts) {
    const p = g.getAttribute('position'), ix = g.getIndex()!;
    for (let i = 0; i < p.count; i++) pos.push(p.getX(i), p.getY(i), p.getZ(i));
    for (let i = 0; i < ix.count; i++) idx.push(ix.getX(i) + base);
    base += p.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setIndex(idx);
  out.computeVertexNormals();
  return out;
}

const GREENS = {
  palm: ['#3f8a3c', '#4a9a44', '#357a38', '#58a24a'],
  broadleaf: ['#3c7a35', '#4b8a3a', '#5a9a3e', '#336a34', '#6a9a3c'],
  pine: ['#2d5f3a', '#356b40', '#27533a', '#3d7346'],
  bush: ['#5a8a3a', '#6a9a44', '#4c7a36', '#7aa84a'],
};

export interface ForestView {
  group: THREE.Group;
  counts: TreeCounts;
  instances: number;
  /** Standard materials of trunks and foliage (for wetness and wind). */
  materials: THREE.MeshStandardMaterial[];
  dispose(): void;
}

/** Build the forest of one island (island-local coordinates: the caller positions the group at the island centre). */
export function buildForest(def: IslandDef, quality: Quality, wind?: WindUniforms): ForestView {
  const trees = forestPlan(def, quality);
  const counts = countByKind(trees);
  const group = new THREE.Group();
  group.name = `forest:${def.id}`;
  const disposables: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(o: T): T => { disposables.push(o); return o; };
  const seg = quality === 'high' ? 7 : quality === 'medium' ? 6 : 5;

  const trunkGeo = own(new THREE.CylinderGeometry(0.1, 0.18, 1, seg).translate(0, 0.5, 0));
  const mats: THREE.MeshStandardMaterial[] = [];
  // Every foliage material sways with the island wind (instanced vertex shader); trunks too, a little.
  const track = (m: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial => { mats.push(m); if (wind) applyWindSway(m, wind); return own(m); };
  const trunkMat = track(new THREE.MeshStandardMaterial({ color: '#7a5a3a', roughness: 1 }));
  const leafMat = (side: THREE.Side = THREE.FrontSide) => track(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, side }));
  const frondGeo = own(frondGeometry());
  const canopyGeo = own(new THREE.IcosahedronGeometry(1, quality === 'high' ? 1 : 0));
  const pineGeo = own(pineGeometry());
  const bushGeo = own(new THREE.DodecahedronGeometry(1, 0));

  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3();
  const col = new THREE.Color();
  const mk = (geo: THREE.BufferGeometry, mat: THREE.Material, n: number): THREE.InstancedMesh => {
    const im = new THREE.InstancedMesh(geo, mat, Math.max(1, n));
    im.count = n; im.frustumCulled = false; im.userData.skipAutoShadow = true; im.castShadow = false;
    group.add(im); disposables.push({ dispose: () => im.dispose() });
    return im;
  };
  const byKind = (k: TreeKind) => trees.filter(t => t.kind === k);
  const rot = (t: Tree, lean: number): THREE.Quaternion => {
    const yaw = hashStr(`${t.x},${t.z}`, 1) * Math.PI * 2;
    e.set(lean, yaw, 0, 'YXZ'); return q.setFromEuler(e);
  };
  const tint = (k: TreeKind, t: Tree, im: THREE.InstancedMesh, i: number) => {
    col.set(GREENS[k][Math.floor(hashStr(`${t.x},${t.z}`, 2) * GREENS[k].length) % GREENS[k].length]);
    col.offsetHSL(0, 0, (hashStr(`${t.x},${t.z}`, 3) - 0.5) * 0.08);
    im.setColorAt(i, col);
  };

  // Palms: a leaning trunk and a frond crown at its top.
  const palms = byKind('palm');
  if (palms.length) {
    const trunks = mk(trunkGeo, trunkMat, palms.length), crowns = mk(frondGeo, leafMat(THREE.DoubleSide), palms.length);
    palms.forEach((t, i) => {
      const lean = (hashStr(`${t.x},${t.z}`, 4) - 0.5) * 0.45;
      rot(t, lean);
      p.set(t.x - def.x, t.y - 0.1, t.z - def.z);
      m.compose(p, q, s.set(1.2, t.h, 1.2)); trunks.setMatrixAt(i, m);
      // Crown at the trunk top: the lean tilts the trunk toward +Z in its yaw frame.
      const up = new THREE.Vector3(0, t.h, 0).applyQuaternion(q);
      p.add(up);
      m.compose(p, q, s.set(1, 1, 1)); crowns.setMatrixAt(i, m);
      tint('palm', t, crowns, i);
    });
  }
  // Broadleaf: a trunk and a rounded canopy.
  const broad = byKind('broadleaf');
  if (broad.length) {
    const trunks = mk(trunkGeo, trunkMat, broad.length), canopy = mk(canopyGeo, leafMat(), broad.length);
    broad.forEach((t, i) => {
      rot(t, (hashStr(`${t.x},${t.z}`, 4) - 0.5) * 0.12);
      p.set(t.x - def.x, t.y - 0.1, t.z - def.z);
      m.compose(p, q, s.set(1.7, t.h * 0.55, 1.7)); trunks.setMatrixAt(i, m);
      p.y += t.h * 0.5;
      m.compose(p, q, s.set(t.h * 0.34, t.h * 0.3, t.h * 0.34)); canopy.setMatrixAt(i, m);
      tint('broadleaf', t, canopy, i);
    });
  }
  // Pines: a short trunk under three cones.
  const pines = byKind('pine');
  if (pines.length) {
    const trunks = mk(trunkGeo, trunkMat, pines.length), cones = mk(pineGeo, leafMat(), pines.length);
    pines.forEach((t, i) => {
      rot(t, 0);
      p.set(t.x - def.x, t.y - 0.1, t.z - def.z);
      m.compose(p, q, s.set(1.4, t.h * 0.3, 1.4)); trunks.setMatrixAt(i, m);
      p.y += t.h * 0.18;
      m.compose(p, q, s.set(t.h * 0.2, t.h * 0.82, t.h * 0.2)); cones.setMatrixAt(i, m);
      tint('pine', t, cones, i);
    });
  }
  // Bushes.
  const bushes = byKind('bush');
  if (bushes.length) {
    const shrub = mk(bushGeo, leafMat(), bushes.length);
    bushes.forEach((t, i) => {
      rot(t, 0);
      p.set(t.x - def.x, t.y + t.h * 0.2, t.z - def.z);
      m.compose(p, q, s.set(t.h * 0.55, t.h * 0.42, t.h * 0.55)); shrub.setMatrixAt(i, m);
      tint('bush', t, shrub, i);
    });
  }
  for (const o of group.children) if (o instanceof THREE.InstancedMesh) { o.instanceMatrix.needsUpdate = true; if (o.instanceColor) o.instanceColor.needsUpdate = true; }

  return {
    group, counts, instances: trees.length, materials: mats,
    dispose() { for (const d of disposables) d.dispose(); group.removeFromParent(); },
  };
}

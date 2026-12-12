// Island forests: every Tree of the shared layout (shared/src/settlements.ts islandLayout().trees) as instanced meshes,
// one InstancedMesh pair per tree kind (trunk + crown): palms with a leaning trunk and a drooping frond crown, broadleaf
// with a rounded canopy, pines as stacked cones, low bushes. Colours vary per tree from a hash. The server treats the
// same trunks as solid, so the trees you can walk between are the trees you see.
// Optional upgrade: if /models/trees/trees.glb exists (tools/blender/make_trees.py) its tree models are instanced at the
// same places, sizes and tints in place of the code-built shapes; a missing file keeps the shapes below.
import * as THREE from 'three';
import { islandLayout, type IslandDef, type Tree, type TreeKind } from '@ahoy/shared';
import type { Quality } from '../state/store';
import { hashStr } from './mesher';
import { applyWindSway, type WindUniforms } from './islandweather';
import { loadTreeModels, treeModelsNow, type TreeModel, type TreeModels, type TreeTier } from './env-models';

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
  /** True once the Blender tree models are on screen (false = the code-built shapes). */
  readonly usesModels: boolean;
  /** Triangles drawn for this forest right now. */
  readonly triangles: number;
  /**
   * Distance detail: `true` draws the low-detail tree models (built on first use) in place of the quality's own tier,
   * for an island seen from afar. No effect on low quality (already the low tier) or with the code-built shapes.
   */
  setFar(far: boolean): void;
  dispose(): void;
}

/** Which model variant a tree uses: stable per tree, spread evenly over the variants. */
export function treeVariant(t: Pick<Tree, 'x' | 'z'>, variants: number): number {
  return variants <= 1 ? 0 : Math.min(variants - 1, Math.floor(hashStr(`${t.x},${t.z}`, 5) * variants));
}

/** The model tier for a graphics quality: lighter models on medium and low. */
export const treeTier = (quality: Quality): TreeTier => (quality === 'low' ? 'low' : quality === 'medium' ? 'mid' : 'full');

/** How much of the code-built palm lean a palm MODEL gets (its trunk is already curved). */
export const MODEL_PALM_LEAN = 0.35;

interface ForestMaterials {
  trunk: THREE.MeshStandardMaterial;
  /** Trunks of the Blender models: white, coloured by the model's own vertex colours. */
  modelTrunk: THREE.MeshStandardMaterial;
  leaves: Record<TreeKind, THREE.MeshStandardMaterial>;
}

const geoTriangles = (g: THREE.BufferGeometry): number => (g.getIndex() ? g.getIndex()!.count : g.getAttribute('position').count) / 3;

/** Build the forest of one island (island-local coordinates: the caller positions the group at the island centre). */
export function buildForest(def: IslandDef, quality: Quality, wind?: WindUniforms, models: TreeModels | null | undefined = treeModelsNow()): ForestView {
  const trees = forestPlan(def, quality);
  const counts = countByKind(trees);
  const group = new THREE.Group();
  group.name = `forest:${def.id}`;
  const owned: { dispose(): void }[] = [];
  const mats: THREE.MeshStandardMaterial[] = [];
  // Every foliage material sways with the island wind (instanced vertex shader); trunks too, a little.
  const track = (m: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial => { mats.push(m); if (wind) applyWindSway(m, wind); owned.push(m); return m; };
  const leafMat = (side: THREE.Side = THREE.FrontSide) => track(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, side }));
  const fm: ForestMaterials = {
    trunk: track(new THREE.MeshStandardMaterial({ color: '#7a5a3a', roughness: 1 })),
    modelTrunk: track(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, vertexColors: true })),
    leaves: { palm: leafMat(THREE.DoubleSide), broadleaf: leafMat(), pine: leafMat(), bush: leafMat() },
  };

  let current: { dispose(): void; triangles: number } | null = null;
  let farSet: { dispose(): void; triangles: number } | null = null;
  let loaded: TreeModels | null = null;
  let usesModels = false, disposed = false, far = false;
  const near = new THREE.Group(), distant = new THREE.Group();
  near.name = 'forest:near'; distant.name = 'forest:far'; distant.visible = false;
  group.add(near, distant);
  const tier = treeTier(quality);
  const show = (m: TreeModels | null): void => {
    current?.dispose(); farSet?.dispose(); farSet = null;
    const useModels = !!m && (Object.keys(counts) as TreeKind[]).every(k => counts[k] === 0 || m[tier][k].length > 0);
    // Model leaves carry shading in their vertex colours; the code-built shapes have no colour attribute.
    for (const k of Object.keys(fm.leaves) as TreeKind[]) { fm.leaves[k].vertexColors = useModels; fm.leaves[k].needsUpdate = true; }
    current = useModels ? populateModels(near, def, trees, tier, fm, m!) : populateShapes(near, def, trees, quality, fm);
    usesModels = useModels; loaded = useModels ? m : null;
    apply();
  };
  const farUsable = () => !!loaded && tier !== 'low' && (Object.keys(counts) as TreeKind[]).every(k => counts[k] === 0 || loaded!.low[k].length > 0);
  const apply = (): void => {
    const useFar = far && farUsable();
    if (useFar && !farSet) farSet = populateModels(distant, def, trees, 'low', fm, loaded!);
    near.visible = !useFar; distant.visible = useFar;
  };
  show(models ?? null);
  // Models still loading (or never asked for): keep the shapes on screen and swap when the file arrives.
  if (models === undefined) void loadTreeModels().then(m => { if (m && !disposed) show(m); });

  return {
    group, counts, instances: trees.length, materials: mats,
    get usesModels() { return usesModels; },
    get triangles() { return (distant.visible ? farSet?.triangles : current?.triangles) ?? 0; },
    setFar(v: boolean) { if (v === far) return; far = v; apply(); },
    dispose() { disposed = true; current?.dispose(); current = null; farSet?.dispose(); farSet = null; for (const d of owned) d.dispose(); group.removeFromParent(); },
  };
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _col = new THREE.Color();

function instanced(group: THREE.Group, made: THREE.InstancedMesh[], geo: THREE.BufferGeometry, mat: THREE.Material, n: number): THREE.InstancedMesh {
  const im = new THREE.InstancedMesh(geo, mat, Math.max(1, n));
  im.count = n; im.frustumCulled = false; im.userData.skipAutoShadow = true; im.castShadow = false;
  group.add(im); made.push(im);
  return im;
}

const treeRot = (t: Tree, lean: number): THREE.Quaternion => {
  const yaw = hashStr(`${t.x},${t.z}`, 1) * Math.PI * 2;
  _e.set(lean, yaw, 0, 'YXZ'); return _q.setFromEuler(_e);
};
const treeTint = (k: TreeKind, t: Tree, im: THREE.InstancedMesh, i: number): void => {
  _col.set(GREENS[k][Math.floor(hashStr(`${t.x},${t.z}`, 2) * GREENS[k].length) % GREENS[k].length]);
  _col.offsetHSL(0, 0, (hashStr(`${t.x},${t.z}`, 3) - 0.5) * 0.08);
  im.setColorAt(i, _col);
};
const finish = (group: THREE.Group, made: THREE.InstancedMesh[], geos: THREE.BufferGeometry[]): { dispose(): void; triangles: number } => {
  let triangles = 0;
  for (const o of made) {
    o.instanceMatrix.needsUpdate = true; if (o.instanceColor) o.instanceColor.needsUpdate = true;
    triangles += geoTriangles(o.geometry) * o.count;
    // Cull a whole kind/variant when none of its trees can be on screen (bounds padded for the wind sway).
    o.computeBoundingSphere();
    if (o.boundingSphere) { o.boundingSphere.radius += 4; o.frustumCulled = true; }
  }
  return { triangles, dispose() { for (const o of made) { group.remove(o); o.dispose(); } for (const g of geos) g.dispose(); } };
};

/** The Blender models: one InstancedMesh pair (trunk + leaves) per kind and variant, each tree scaled to its height. */
function populateModels(group: THREE.Group, def: IslandDef, trees: readonly Tree[], tier: TreeTier, fm: ForestMaterials, models: TreeModels): { dispose(): void; triangles: number } {
  const made: THREE.InstancedMesh[] = [];
  const set = models[tier];
  for (const kind of Object.keys(set) as TreeKind[]) {
    const variants: TreeModel[] = set[kind];
    if (!variants.length) continue;
    const mine = trees.filter(t => t.kind === kind);
    variants.forEach((model, v) => {
      const list = mine.filter(t => treeVariant(t, variants.length) === v);
      if (!list.length) return;
      const trunks = instanced(group, made, model.trunk, fm.modelTrunk, list.length);
      const leaves = instanced(group, made, model.leaves, fm.leaves[kind], list.length);
      list.forEach((t, i) => {
        const lean = kind === 'palm' ? (hashStr(`${t.x},${t.z}`, 4) - 0.5) * 0.45 * MODEL_PALM_LEAN : 0;
        treeRot(t, lean);
        _p.set(t.x - def.x, t.y - 0.1, t.z - def.z);
        _m.compose(_p, _q, _s.set(t.h * (t.w ?? 1), t.h, t.h * (t.w ?? 1)));
        trunks.setMatrixAt(i, _m); leaves.setMatrixAt(i, _m);
        treeTint(kind, t, leaves, i);
      });
    });
  }
  return finish(group, made, []);   // the geometries belong to the shared model cache
}

/** The code-built shapes: palms with a leaning trunk and a frond crown, broadleaf, pines and bushes. */
function populateShapes(group: THREE.Group, def: IslandDef, trees: readonly Tree[], quality: Quality, fm: ForestMaterials): { dispose(): void; triangles: number } {
  const made: THREE.InstancedMesh[] = [], geos: THREE.BufferGeometry[] = [];
  const own = <T extends THREE.BufferGeometry>(g: T): T => { geos.push(g); return g; };
  const seg = quality === 'high' ? 7 : quality === 'medium' ? 6 : 5;
  const trunkGeo = own(new THREE.CylinderGeometry(0.1, 0.18, 1, seg).translate(0, 0.5, 0));
  const frondGeo = own(frondGeometry());
  const canopyGeo = own(new THREE.IcosahedronGeometry(1, quality === 'high' ? 1 : 0));
  const pineGeo = own(pineGeometry());
  const bushGeo = own(new THREE.DodecahedronGeometry(1, 0));
  const m = _m, q = _q, p = _p, s = _s;
  const mk = (geo: THREE.BufferGeometry, mat: THREE.Material, n: number) => instanced(group, made, geo, mat, n);
  const byKind = (k: TreeKind) => trees.filter(t => t.kind === k);
  const rot = treeRot, tint = treeTint;
  const trunkMat = fm.trunk;

  // Palms: a leaning trunk and a frond crown at its top.
  const palms = byKind('palm');
  if (palms.length) {
    const trunks = mk(trunkGeo, trunkMat, palms.length), crowns = mk(frondGeo, fm.leaves.palm, palms.length);
    palms.forEach((t, i) => {
      const lean = (hashStr(`${t.x},${t.z}`, 4) - 0.5) * 0.45;
      rot(t, lean);
      p.set(t.x - def.x, t.y - 0.1, t.z - def.z);
      m.compose(p, q, s.set(1.2 * (t.w ?? 1), t.h, 1.2 * (t.w ?? 1))); trunks.setMatrixAt(i, m);
      // Crown at the trunk top: the lean tilts the trunk toward +Z in its yaw frame.
      const up = new THREE.Vector3(0, t.h, 0).applyQuaternion(q);
      p.add(up);
      m.compose(p, q, s.set(t.w ?? 1, 1, t.w ?? 1)); crowns.setMatrixAt(i, m);
      tint('palm', t, crowns, i);
    });
  }
  // Broadleaf: a trunk and a rounded canopy.
  const broad = byKind('broadleaf');
  if (broad.length) {
    const trunks = mk(trunkGeo, trunkMat, broad.length), canopy = mk(canopyGeo, fm.leaves.broadleaf, broad.length);
    broad.forEach((t, i) => {
      rot(t, (hashStr(`${t.x},${t.z}`, 4) - 0.5) * 0.12);
      p.set(t.x - def.x, t.y - 0.1, t.z - def.z);
      m.compose(p, q, s.set(1.7 * (t.w ?? 1), t.h * 0.55, 1.7 * (t.w ?? 1))); trunks.setMatrixAt(i, m);
      p.y += t.h * 0.5;
      m.compose(p, q, s.set(t.h * 0.34 * (t.w ?? 1), t.h * 0.3, t.h * 0.34 * (t.w ?? 1))); canopy.setMatrixAt(i, m);
      tint('broadleaf', t, canopy, i);
    });
  }
  // Pines: a short trunk under three cones.
  const pines = byKind('pine');
  if (pines.length) {
    const trunks = mk(trunkGeo, trunkMat, pines.length), cones = mk(pineGeo, fm.leaves.pine, pines.length);
    pines.forEach((t, i) => {
      rot(t, 0);
      p.set(t.x - def.x, t.y - 0.1, t.z - def.z);
      m.compose(p, q, s.set(1.4 * (t.w ?? 1), t.h * 0.3, 1.4 * (t.w ?? 1))); trunks.setMatrixAt(i, m);
      p.y += t.h * 0.18;
      m.compose(p, q, s.set(t.h * 0.2 * (t.w ?? 1), t.h * 0.82, t.h * 0.2 * (t.w ?? 1))); cones.setMatrixAt(i, m);
      tint('pine', t, cones, i);
    });
  }
  // Bushes.
  const bushes = byKind('bush');
  if (bushes.length) {
    const shrub = mk(bushGeo, fm.leaves.bush, bushes.length);
    bushes.forEach((t, i) => {
      rot(t, 0);
      p.set(t.x - def.x, t.y + t.h * 0.2, t.z - def.z);
      m.compose(p, q, s.set(t.h * 0.55 * (t.w ?? 1), t.h * 0.42, t.h * 0.55 * (t.w ?? 1))); shrub.setMatrixAt(i, m);
      tint('bush', t, shrub, i);
    });
  }
  return finish(group, made, geos);
}

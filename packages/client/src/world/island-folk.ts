// Island scenery made from the world models (world/model-library.ts, world/pack-trees.ts), one IslandExtra per island:
//   • landmark trees: a banyan, an old tree, a pine grove and a tree house standing where big trees of the shared layout
//     are (the forest leaves those trees out, so the solid trunk the server knows is the landmark's);
//   • undergrowth: the nature pack's flowers, ferns, mushrooms, reeds and stones scattered between the trees;
//   • creature camps (shared fauna.ts creatureCamps): a fire and a rack of curing meat where the orcs, the houndfolk and
//     the goblins live;
//   • fishermen in rowing boats, riding the swell just off the village shore.
// All of it is cosmetic and loads late: an island is complete without it (and stays so in Node, where nothing loads).
import * as THREE from 'three';
import { creatureCamps, groundY, hash, islandLayout, pushOutOfStructures, shoreRadius, type IslandDef } from '@ahoy/shared';
import type { Quality } from '../state/store';
import type { IslandExtra } from './island-extras';
import { createFolk, type FolkFigure } from './folk';
import { Mesher } from './mesher';
import { canLoadWorldModels, loadWorldModels, worldModelNow, type WorldModelId } from './model-library';
import { landmarkTrees, loadUndergrowth, type UndergrowthKind } from './pack-trees';
import { glowTexture } from './settlements';

const TAU = Math.PI * 2;

/** How many undergrowth pieces an island gets per square metre of its disc (the same on every quality: it is scenery you walk through). */
export const UNDERGROWTH_DENSITY = 0.0065;

export interface UndergrowthSpot { x: number; z: number; y: number; kind: UndergrowthKind; yaw: number; scale: number; pick: number }

/**
 * Where the undergrowth of an island goes (world coordinates). Deterministic and pure: half the pieces sit by a tree
 * (ferns and mushrooms in its shade), the rest are spread over the open ground (flowers and grass on the meadows,
 * reeds and stones low by the shore, succulents on the dry sand). Nothing stands in a building, a fence or the sea.
 */
export function undergrowthPlan(def: IslandDef): UndergrowthSpot[] {
  const lay = islandLayout(def), out: UndergrowthSpot[] = [];
  const want = Math.round(Math.PI * def.radius * def.radius * UNDERGROWTH_DENSITY);
  const trees = lay.trees.filter(t => !t.dead);
  for (let k = 0; out.length < want && k < want * 4; k++) {
    let x: number, z: number, shade = false;
    if (k % 2 === 0 && trees.length) {
      const t = trees[Math.floor(hash(k, 401, def.seed) * trees.length)], a = hash(k, 402, def.seed) * TAU, r = 1.3 + 4 * hash(k, 403, def.seed);
      x = t.x + Math.cos(a) * r; z = t.z + Math.sin(a) * r; shade = true;
    } else {
      const a = hash(k, 404, def.seed) * TAU, r = shoreRadius(def, a) * Math.sqrt(hash(k, 405, def.seed)) * 0.97;
      x = def.x + Math.cos(a) * r; z = def.z + Math.sin(a) * r;
    }
    const y = groundY(x, z);
    if (y < 0.6 || pushOutOfStructures(x, z, 0.5).blocked) continue;
    const h = hash(k, 406, def.seed);
    let kind: UndergrowthKind;
    if (y < 1.5) kind = h < 0.5 ? 'reed' : h < 0.8 ? 'rock' : 'succulent';
    else if (y < 3) kind = h < 0.35 ? 'succulent' : h < 0.6 ? 'rock' : h < 0.85 ? 'grass' : 'flower';
    else if (shade) kind = h < 0.4 ? 'fern' : h < 0.65 ? 'mushroom' : h < 0.85 ? 'flower' : 'rock';
    else kind = h < 0.45 ? 'flower' : h < 0.8 ? 'grass' : h < 0.9 ? 'fern' : 'rock';
    out.push({ x, z, y, kind, yaw: hash(k, 407, def.seed) * TAU, scale: 0.8 + 0.9 * hash(k, 408, def.seed), pick: hash(k, 409, def.seed) });
  }
  return out;
}

export interface FishingBoat { x: number; z: number; yaw: number; model: WorldModelId }

/** The rowing boats off an island's main settlement: in water a boat floats in, a short pull from the shore. Deterministic. */
export function fishingBoats(def: IslandDef): FishingBoat[] {
  const s = islandLayout(def).settlements[0];
  if (!s) return [];
  const toward = Math.atan2(s.z - def.z, s.x - def.x), out: FishingBoat[] = [];
  const crew: WorldModelId[] = ['harbour_cutthroat', 'bounty_hunter', 'sellsword'];
  for (let k = 0; k < 40 && out.length < 3; k++) {
    const a = toward + (hash(k, 501, def.seed) - 0.5) * 1.9, r = shoreRadius(def, a) * (1.06 + 0.16 * hash(k, 502, def.seed));
    const x = def.x + Math.cos(a) * r, z = def.z + Math.sin(a) * r, depth = -groundY(x, z);
    if (depth < 0.9 || depth > 9 || out.some(b => Math.hypot(b.x - x, b.z - z) < 18)) continue;
    out.push({ x, z, yaw: hash(k, 503, def.seed) * TAU, model: crew[out.length % crew.length] });
  }
  return out;
}

let boatGeo: THREE.BufferGeometry | null = null;
/** A clinker rowing boat, bow toward +Z, waterline near y = 0.15, with a thwart, oars shipped and a rod over the side. */
function rowingBoat(): THREE.BufferGeometry {
  if (boatGeo) return boatGeo;
  const m = new Mesher().base(0, 0, 0, 0), wood = '#6b4a2e', dark = '#3f2b1c', pale = '#9a7a52';
  m.box(0, -0.12, 0, 1.25, 0.14, 3.0, dark);                       // bottom boards
  m.box(-0.66, -0.02, 0, 0.1, 0.5, 3.1, wood, pale); m.box(0.66, -0.02, 0, 0.1, 0.5, 3.1, wood, pale); // strakes
  m.box(0, -0.02, -1.55, 1.3, 0.5, 0.1, wood, pale);               // transom
  m.pyramid(0, -0.12, 1.5 + 0.45, 1.3, 0.9, 0.62, wood);           // bow
  m.box(0, 0.2, -0.35, 1.25, 0.06, 0.3, pale); m.box(0, 0.2, 0.75, 1.25, 0.06, 0.26, pale); // thwarts
  m.box(-0.5, 0.36, 0.1, 0.05, 0.05, 2.3, pale); m.box(0.5, 0.36, 0.1, 0.05, 0.05, 2.3, pale); // oars along the gunwales
  m.box(0.78, 0.55, -0.6, 0.03, 0.03, 2.2, '#2a2420');             // the rod, out over the stern quarter
  m.box(0.2, 0.26, -1.1, 0.42, 0.26, 0.42, '#8a6a3a', '#c9b48a');  // a basket for the catch
  boatGeo = m.toGeometry();
  return boatGeo;
}

/** The scenery of one island. Returns null where nothing can load (Node). */
export function buildIslandFolk(def: IslandDef, _quality: Quality): IslandExtra | null {
  if (!canLoadWorldModels()) return null;
  const group = new THREE.Group();
  group.name = `island-folk:${def.id}`;
  const near = new THREE.Group();   // undergrowth, camps and boats: only worth drawing from close by
  near.name = 'island-folk:near';
  group.add(near);
  let disposed = false;
  const owned: { dispose(): void }[] = [];
  const figures: FolkFigure[] = [];
  const mats: THREE.MeshStandardMaterial[] = [];
  const lx = (x: number) => x - def.x, lz = (z: number) => z - def.z;

  // ── Landmark trees (visible from the sea: they belong to the island's silhouette).
  const marks = landmarkTrees(def);
  void loadWorldModels(marks.map(l => l.model)).then(() => {
    if (disposed) return;
    for (const l of marks) {
      const inst = worldModelNow(l.model);
      if (!inst) continue;
      const k = l.height / inst.size.y;
      inst.root.scale.setScalar(k);
      // The tree house is a whole grove on a mound: sink its mound into the hill. Trees sit a touch low so roots bite.
      inst.root.position.set(lx(l.tree.x), l.tree.y - (l.model === 'tree_house' ? 2.2 : 0.35), lz(l.tree.z));
      inst.root.rotation.y = hash(Math.round(l.tree.x), Math.round(l.tree.z), def.seed) * TAU;
      inst.root.traverse(o => { o.userData.skipAutoShadow = true; });
      group.add(inst.root);
    }
  });

  // ── Undergrowth: one instanced mesh per pack model.
  void loadUndergrowth().then(models => {
    if (disposed || !models) return;
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, flatShading: true, side: THREE.DoubleSide });
    mats.push(mat); owned.push(mat);
    const byKind = new Map<UndergrowthKind, typeof models>();
    for (const m of models) byKind.set(m.kind, [...(byKind.get(m.kind) ?? []), m]);
    const lists = new Map<THREE.BufferGeometry, UndergrowthSpot[]>();
    for (const s of undergrowthPlan(def)) {
      const set = byKind.get(s.kind);
      if (!set?.length) continue;
      const g = set[Math.min(set.length - 1, Math.floor(s.pick * set.length))].geometry;
      lists.set(g, [...(lists.get(g) ?? []), s]);
    }
    const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3();
    for (const [geo, spots] of lists) {
      const im = new THREE.InstancedMesh(geo, mat, spots.length);
      im.userData.skipAutoShadow = true; im.receiveShadow = true;
      spots.forEach((s, i) => { q.setFromEuler(e.set(0, s.yaw, 0)); mtx.compose(p.set(lx(s.x), s.y - 0.03, lz(s.z)), q, sc.setScalar(s.scale)); im.setMatrixAt(i, mtx); });
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      near.add(im); owned.push(im);
    }
  });

  // ── Creature camps: a ring of stones, a fire, and curing racks.
  const fires: THREE.Sprite[] = [];
  const camps = creatureCamps(def);
  if (camps.length) {
    const fireMat = new THREE.SpriteMaterial({ map: glowTexture(), color: '#ff8a34', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    owned.push(fireMat);
    const m = new Mesher();
    for (const c of camps) {
      const y = groundY(c.x, c.z);
      m.base(lx(c.x), y, lz(c.z), 0);
      for (let i = 0; i < 7; i++) { const a = (i / 7) * TAU; m.box(Math.cos(a) * 0.75, -0.05, Math.sin(a) * 0.75, 0.32, 0.26, 0.32, '#7d786e', '#96918a'); }
      m.box(0, 0, 0, 0.9, 0.14, 0.16, '#3a2a1c'); m.box(0, 0.02, 0, 0.16, 0.14, 0.9, '#2e2118');
      // Log seats round the fire.
      for (let i = 0; i < 3; i++) { const a = (i / 3) * TAU + 0.6; m.base(lx(c.x) + Math.cos(a) * 2.3, groundY(c.x + Math.cos(a) * 2.3, c.z + Math.sin(a) * 2.3), lz(c.z) + Math.sin(a) * 2.3, -a); m.box(0, 0, 0, 0.5, 0.42, 1.7, '#5a4028', '#7a5a3a'); }
      const s = new THREE.Sprite(fireMat);
      s.position.set(lx(c.x), y + 0.55, lz(c.z)); s.scale.setScalar(2.4);
      fires.push(s); near.add(s);
    }
    const campMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
    const campMesh = new THREE.Mesh(m.toGeometry(), campMat);
    campMesh.userData.skipAutoShadow = true; campMesh.receiveShadow = true;
    near.add(campMesh); mats.push(campMat); owned.push(campMat, campMesh.geometry);
    void loadWorldModels(['meat_rail']).then(() => {
      if (disposed) return;
      for (const c of camps) for (let i = 0; i < (c.kind === 'goblin' ? 1 : 2); i++) {
        const inst = worldModelNow('meat_rail');
        if (!inst) continue;
        const a = hash(i, 601, def.seed + c.x) * TAU, x = c.x + Math.cos(a) * 4.2, z = c.z + Math.sin(a) * 4.2;
        inst.root.position.set(lx(x), groundY(x, z) - 0.05, lz(z));
        inst.root.rotation.y = -a + Math.PI / 2;
        inst.root.traverse(o => { o.userData.skipAutoShadow = true; });
        near.add(inst.root);
      }
    });
  }

  // ── Fishermen in their boats.
  const boats: { g: THREE.Group; fig: FolkFigure | null; x: number; z: number; yaw: number; phase: number }[] = [];
  const plan = fishingBoats(def);
  if (plan.length) {
    const boatMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
    owned.push(boatMat); mats.push(boatMat);
    plan.forEach((b, i) => {
      const g = new THREE.Group();
      const hull = new THREE.Mesh(rowingBoat(), boatMat);
      hull.userData.skipAutoShadow = true;
      g.add(hull);
      g.position.set(lx(b.x), 0.12, lz(b.z)); g.rotation.y = b.yaw;
      near.add(g);
      boats.push({ g, fig: null, x: b.x, z: b.z, yaw: b.yaw, phase: i * 2.1 + def.seed });
    });
    void loadWorldModels(plan.map(b => b.model)).then(() => {
      if (disposed) return;
      plan.forEach((b, i) => {
        const fig = createFolk(b.model, hash(i, 505, def.seed));
        if (!fig) return;
        // Standing amidships, facing the rod.
        fig.root.position.set(0, 0.02, -0.15); fig.root.rotation.y = Math.PI * 0.6; fig.root.scale.setScalar(0.9);
        fig.root.traverse(o => { o.userData.skipAutoShadow = true; });
        boats[i].g.add(fig.root); boats[i].fig = fig; figures.push(fig);
      });
    });
  }

  return {
    name: 'folk', group, wetMaterials: mats,
    update(c) {
      near.visible = c.close;
      if (!c.close) return;
      const night = 1 - Math.min(1, Math.max(0, (c.daylight - 0.12) / 0.5));
      fires.forEach((s, i) => { const f = 0.8 + 0.2 * Math.sin(c.t * 10 + i * 2.3) * Math.sin(c.t * 6.7 + i); s.scale.setScalar(2.4 * f * (0.75 + 0.5 * night)); (s.material as THREE.SpriteMaterial).opacity = 0.6 + 0.4 * night; });
      for (const b of boats) {
        // Ride the swell: heave, a slow roll and pitch, and a lazy swing at anchor. Rougher when the wind is up.
        const k = 0.6 + 1.2 * c.wind, t = c.t + b.phase;
        b.g.position.y = 0.12 + 0.09 * k * Math.sin(t * 1.1);
        b.g.rotation.set(0.04 * k * Math.sin(t * 0.9 + 1), b.yaw + 0.25 * Math.sin(t * 0.13), 0.07 * k * Math.sin(t * 1.3), 'YXZ');
        if (b.fig) {
          // He works the line, looks about, and goes home when the light fails.
          b.fig.root.visible = c.daylight > 0.18;
          b.fig.setAct(Math.sin(t * 0.21) > 0.55 ? 'look' : 'idle');
          b.fig.update(c.dt, c.t);
        }
      }
    },
    dispose() {
      disposed = true;
      for (const f of figures) f.dispose();
      for (const o of owned) o.dispose();
      group.removeFromParent();
    },
  };
}

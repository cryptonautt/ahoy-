// Blender ship models (shared/ship-models.ts registry). Each GLB is fetched and prepared ONCE per design (tints,
// shadows, sail/flag pivots, tatter UVs); every ship instance is a cheap clone that shares its geometry and materials.
// ShipVisual (ships.ts) keeps its procedural hull until the model is ready, and keeps it for good if loading fails.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { ShipDesignId, ShipModelDef } from '@ahoy/shared';
import { shipModel } from '@ahoy/shared';

/** Animated node names: keep in sync with ANIMATED in tools/ships/optimize-ships.mjs. */
const SQUARE_SAIL = /^((Fore|Main|Mizzen)Sail\d|Spritsail)$/;
const FORE_AFT_SAIL = /^(Jib(Inner|Outer)|MizzenGaffSail|MizzenLateen|BonaventureLateen)$/;
const FLAG = /^\w*Flag$/;

export type ModelPartKind = 'square' | 'foreaft' | 'flag';

/** A clone of a ship model, ready to add to a ShipVisual body. */
export interface ShipModelInstance {
  /** Model root, already rotated/offset so the bow faces +Z and the waterline is y = 0; caller sets the scale. */
  root: THREE.Group;
  /** Pivots at the yard / pole: scale (sails) or rotate (flags) these. */
  parts: { pivot: THREE.Object3D; kind: ModelPartKind }[];
  /** Sail meshes (for torn-sail materials). Their geometry has a planar `uv1` (v = 0 at the free bottom edge). */
  sailMeshes: THREE.Mesh[];
}

interface Template { scene: THREE.Group }

const cache = new Map<ShipDesignId, Promise<Template | null>>();
let loader: GLTFLoader | null = null;

function gltfLoader(): GLTFLoader {
  if (!loader) {
    loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
  }
  return loader;
}

/** True where models can load (a browser). Node tests and the server never fetch, so they always see the fallback. */
function canLoad(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined' && typeof fetch !== 'undefined';
}

/** Prepared templates by design: a template, null (no model / failed), or absent while loading. */
const ready = new Map<ShipDesignId, Template | null>();

/** Start (or reuse) the load of a design's model. Resolves to null when the design has no model or loading failed. */
export function loadShipModel(design: ShipDesignId): Promise<Template | null> {
  let p = cache.get(design);
  if (p) return p;
  const def = shipModel(design);
  if (!def || !canLoad()) p = Promise.resolve(null);
  else p = gltfLoader().loadAsync(def.path).then(
    (gltf) => prepare(gltf.scene, def),
    (err: unknown) => {
      console.warn(`[ships] model for "${design}" failed to load (${def.path}); using the procedural ship.`, err);
      return null;
    },
  );
  p = p.then((t) => { ready.set(design, t); return t; });
  cache.set(design, p);
  return p;
}

/** A fresh instance if the model is already loaded, null if there is none (no model / failed), undefined while loading. */
export function shipModelNow(design: ShipDesignId): ShipModelInstance | null | undefined {
  if (!ready.has(design)) return undefined;
  const t = ready.get(design)!;
  return t ? instantiate(t) : null;
}

function prepare(scene: THREE.Group, def: ShipModelDef): Template {
  // Tints: the export left wood and canvas plain white; colour them by material name (one material per name/design).
  const tinted = new Map<THREE.Material, THREE.Material>();
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.castShadow = true;
    o.receiveShadow = true;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const out = mats.map((m) => {
      if (def.wash && m instanceof THREE.MeshStandardMaterial && !m.userData.washed) { m.color.lerp(new THREE.Color(def.wash.color), def.wash.amount); m.userData.washed = true; }
      const hex = def.tints[m.name as keyof ShipModelDef['tints']];
      if (!hex || !(m instanceof THREE.MeshStandardMaterial)) return m;
      let t = tinted.get(m);
      if (!t) { const c = m.clone(); c.color.set(hex); tinted.set(m, c); m.dispose(); t = c; }
      return t;
    });
    o.material = Array.isArray(o.material) ? out : out[0];
  });

  // Pivots for the animated parts: sails hang from their yard (top of the bounding box), flags swing about the pole
  // (their +X edge, toward the bow). Pivots are named so clones can find them.
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const animated: { node: THREE.Object3D; kind: ModelPartKind }[] = [];
  scene.traverse((o) => {
    const kind: ModelPartKind | null = SQUARE_SAIL.test(o.name) ? 'square' : FORE_AFT_SAIL.test(o.name) ? 'foreaft' : FLAG.test(o.name) ? 'flag' : null;
    if (kind) animated.push({ node: o, kind });
  });
  for (const { node, kind } of animated) {
    box.setFromObject(node);
    const pivot = new THREE.Group();
    pivot.name = `pivot:${node.name}`;
    pivot.userData.shipPart = kind;
    pivot.position.set(kind === 'flag' ? box.max.x : (box.min.x + box.max.x) / 2, box.max.y, (box.min.z + box.max.z) / 2);
    node.parent!.add(pivot);
    pivot.attach(node);
    if (kind !== 'flag') node.traverse((m) => { if (m instanceof THREE.Mesh) { m.userData.shipSail = true; addPlanarUv1(m.geometry, kind); } });
  }

  // Bow +X → +Z, hull centred on the origin, waterline at y = 0 (scale is applied by the ShipVisual).
  const holder = new THREE.Group();
  holder.name = 'ship-model';
  const inner = new THREE.Group();
  inner.add(scene);
  const off = def.transform.offset ?? [0, 0, 0];
  scene.position.set(def.transform.keelOffset + off[0], off[1], off[2]);
  holder.add(inner);
  inner.rotation.y = def.transform.rotationY;
  holder.userData.lift = def.transform.lift;
  return { scene: holder };
}

/** Planar UVs (second set) for the torn-sail alpha map: u across the sail, v = 0 at the bottom (free) edge. */
function addPlanarUv1(geo: THREE.BufferGeometry, kind: ModelPartKind): void {
  if (geo.getAttribute('uv1')) return;
  geo.computeBoundingBox();
  const b = geo.boundingBox!;
  const pos = geo.getAttribute('position');
  const across = kind === 'square' ? 2 : 0; // square sails span the beam (z); fore-and-aft sails span the keel (x)
  const lo = b.min.getComponent(across), span = Math.max(1e-6, b.max.getComponent(across) - lo);
  const hy = Math.max(1e-6, b.max.y - b.min.y);
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = ((across === 2 ? pos.getZ(i) : pos.getX(i)) - lo) / span;
    uv[i * 2 + 1] = (pos.getY(i) - b.min.y) / hy;
  }
  geo.setAttribute('uv1', new THREE.BufferAttribute(uv, 2));
}

/** Clone a prepared template (shares geometry and materials). */
export function instantiate(t: Template): ShipModelInstance {
  const root = t.scene.clone(true);
  root.position.y = (t.scene.userData.lift as number) ?? 0;
  const parts: ShipModelInstance['parts'] = [];
  const sailMeshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    const kind = o.userData.shipPart as ModelPartKind | undefined;
    if (kind) parts.push({ pivot: o, kind });
    if (o instanceof THREE.Mesh && o.userData.shipSail) sailMeshes.push(o);
  });
  return { root, parts, sailMeshes };
}

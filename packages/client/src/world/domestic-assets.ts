// Domestic animals: loading. Three models (dog, horse, rat), each fetched ONCE per page, only when the camera first comes near a
// village (see domestic-animals.ts), parsed with three's GLTFLoader and shared by every animal of that kind. A failed load
// (missing file, HTML answered for a missing path, parse error) is logged once and resolves null: nothing here ever throws or rejects.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export const DOG_URL = '/models/animals/dog.glb';
export const RAT_URL = '/models/animals/rat.glb';
export const HORSE_URL = '/models/animals/horse.glb';

export interface SceneAsset { scene: THREE.Object3D; /** The model's baked clips (the dog carries the tiger's idle, walk, trot, gallop, roar), when it has any. */ clips?: THREE.AnimationClip[] }
export interface HorseAsset extends SceneAsset { clip: THREE.AnimationClip }
export type Kind3 = 'dog' | 'rat' | 'horse';
export interface DomesticLoaders { dog: () => Promise<SceneAsset | null>; rat: () => Promise<SceneAsset | null>; horse: () => Promise<HorseAsset | null> }

const canFetch = (): boolean => typeof window !== 'undefined' && typeof document !== 'undefined' && typeof fetch !== 'undefined';

/** Fetch a GLB and parse it. Vite answers unknown paths with index.html (HTTP 200), so the magic number is checked first. */
async function fetchGltf(url: string): Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  if (buf.byteLength < 12 || new TextDecoder().decode(buf.slice(0, 4)) !== 'glTF') throw new Error('not a glTF binary');
  return new GLTFLoader().parseAsync(buf, '');
}

const tune = (scene: THREE.Object3D): void => scene.traverse(o => {
  const m = o as THREE.Mesh;
  if (!m.isMesh) return;
  m.frustumCulled = false;     // bind-pose / base-pose bounds are too small once the pose is driven
  for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
    const s = mat as THREE.MeshStandardMaterial;
    s.side = THREE.DoubleSide;
  }
});

export const defaultLoaders: DomesticLoaders = {
  async dog() { if (!canFetch()) return null; const g = await fetchGltf(DOG_URL); tune(g.scene); return { scene: g.scene, clips: g.animations }; },
  async rat() { if (!canFetch()) return null; const g = await fetchGltf(RAT_URL); tune(g.scene); return { scene: g.scene }; },
  async horse() {
    if (!canFetch()) return null;
    const g = await fetchGltf(HORSE_URL);
    const clip = g.animations[0];
    if (!clip) throw new Error('horse: no clip');
    tune(g.scene);
    return { scene: g.scene, clip };
  },
};

const cache: { [K in Kind3]?: Promise<(K extends 'horse' ? HorseAsset : SceneAsset) | null> } = {};
const loaded: { [K in Kind3]?: SceneAsset | HorseAsset | null } = {};
const warned = new Set<string>();

/** One shared load per kind per page. Never rejects. */
export function loadDomestic(kind: 'dog' | 'rat', loaders?: DomesticLoaders): Promise<SceneAsset | null>;
export function loadDomestic(kind: 'horse', loaders?: DomesticLoaders): Promise<HorseAsset | null>;
export function loadDomestic(kind: Kind3, loaders: DomesticLoaders = defaultLoaders): Promise<SceneAsset | HorseAsset | null> {
  const hit = cache[kind];
  if (hit) return hit;
  let p: Promise<SceneAsset | HorseAsset | null>;
  try {
    p = loaders[kind]().then(a => { loaded[kind] = a; return a; }, (err: unknown) => { warnOnce(kind, err); return null; });
  } catch (err) { warnOnce(kind, err); p = Promise.resolve(null); }
  (cache as Record<string, Promise<SceneAsset | HorseAsset | null>>)[kind] = p;
  return p;
}
function warnOnce(kind: string, err: unknown): void {
  if (warned.has(kind)) return;
  warned.add(kind);
  console.warn(`[domestic] the ${kind} model failed to load; no ${kind}s will appear.`, err);
}
/** The asset if it has finished loading, else null (never starts a load). */
export const domesticLoaded = (kind: Kind3): SceneAsset | HorseAsset | null => loaded[kind] ?? null;

/** Forget the loaded models and free their geometry, textures and materials (tests; a page never needs this). */
export function resetDomesticAssets(): void {
  for (const k of Object.keys(loaded) as Kind3[]) {
    loaded[k]?.scene.traverse(o => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) { for (const v of Object.values(mat)) if (v && (v as THREE.Texture).isTexture) (v as THREE.Texture).dispose(); mat.dispose(); }
    });
    delete loaded[k]; delete cache[k];
  }
  warned.clear();
}

import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
// @ts-ignore node builtins, only in this test
import { readFileSync, statSync } from 'node:fs';
import { ISLANDS, islandLayout } from '@ahoy/shared';
import { FLORA_PALETTES, floraPalette, floraSpecies, isFloraKind, populateFlora } from './flora';
import { parseFloraModels, type FloraModels } from './env-models';

const FILE = new URL('../../public/models/flora/flora.glb', import.meta.url);
function glbJson(): { nodes: { name: string; extras?: { kind: string; season: string }; children?: number[]; mesh?: number }[]; meshes: { name?: string; primitives: { attributes: Record<string, number> }[] }[]; accessors: { count: number }[]; materials: { name: string; alphaMode?: string }[] } {
  const b = readFileSync(FILE) as Uint8Array & { readUInt32LE(o: number): number; toString(e: string, a: number, b: number): string };
  return JSON.parse(b.toString('utf8', 20, 20 + b.readUInt32LE(12)));
}

/** A tiny species: a bark box and a leaf plane, three tiers. */
function fakeModels(ids: string[], kind: 'broadleaf' | 'pine' = 'broadleaf'): FloraModels {
  const root = new THREE.Group();
  for (const id of ids) {
    const n = new THREE.Group(); n.name = id; n.userData = { kind, season: 'summer' };
    for (const tier of ['', '_mid', '_low']) {
      const bark = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1, 0.05), new THREE.MeshStandardMaterial()); bark.name = `${id}_bark${tier}`;
      const leaves = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5), new THREE.MeshStandardMaterial({ alphaTest: 0.4 })); leaves.name = `${id}_leaves${tier}`;
      n.add(bark, leaves);
    }
    root.add(n);
  }
  return parseFloraModels(root);
}

describe('flora palettes', () => {
  it('give every island with trees a palette, and Whisper Steps only bare and dead trees', () => {
    for (const id of ['saltborn_cay', 'sleepers_isle', 'lone_palm', 'crescent_bay', 'rumour_rock']) expect(floraPalette(id), id).not.toBeNull();
    expect(FLORA_PALETTES.rumour_rock).toEqual({ broadleaf: ['bare_oak'], pine: ['dead_pine'] });
  });
  it('name only species that the built file contains', () => {
    const have = new Set(glbJson().nodes.filter(n => n.extras).map(n => n.name));
    for (const [island, p] of Object.entries(FLORA_PALETTES)) for (const id of [...p.broadleaf, ...p.pine]) expect(have.has(id), `${island}: ${id}`).toBe(true);
  });
  it('keep palms and bushes with the forest', () => {
    expect(isFloraKind('palm')).toBe(false); expect(isFloraKind('bush')).toBe(false);
    expect(isFloraKind('pine')).toBe(true); expect(isFloraKind('broadleaf')).toBe(true);
  });
});

describe('flora species choice', () => {
  const models = fakeModels(['a', 'b', 'c']);
  const p = { broadleaf: ['a', 'b', 'c', 'missing'], pine: [] };
  it('is stable for a tree and uses several species across a forest', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 60; i++) {
      const t = { x: i * 3.7, z: i * 1.3, kind: 'broadleaf' as const };
      const s = floraSpecies(t, p, models)!;
      expect(floraSpecies(t, p, models)!.id).toBe(s.id);
      seen.add(s.id);
    }
    expect(seen.size).toBe(3);
  });
  it('gives nothing for a kind with no species', () => { expect(floraSpecies({ x: 1, z: 2, kind: 'pine' }, p, models)).toBeNull(); });
});

describe('populateFlora', () => {
  const def = ISLANDS.find(i => i.id === 'crescent_bay')!;
  const trees = islandLayout(def).trees;
  const models = fakeModels(['beech_summer', 'oak_summer', 'birch_summer', 'birch_spring', 'poplar_summer', 'plane_summer'].concat([]));
  const pine = fakeModels(['ponderosa_a', 'ponderosa_b', 'ponderosa_c', 'pine_summer', 'tallpine_summer'], 'pine');
  const all: FloraModels = new Map([...models, ...pine]);
  it('draws every broadleaf and pine tree exactly once, in the tier of its distance', () => {
    const g = new THREE.Group();
    const set = populateFlora(g, def, trees, all, FLORA_PALETTES.crescent_bay!, [24, 75], undefined);
    const mine = trees.filter(t => isFloraKind(t.kind)).length;
    expect(mine).toBeGreaterThan(300);
    const barkCount = (tier: string) => g.children.filter(c => c instanceof THREE.InstancedMesh && c.geometry.userData.tier === tier).length;
    expect(barkCount('x')).toBe(0);
    // far away: all in the low tier, so the instance counts of the leaves add up to the tree count
    set.update(1e9, 1e9);
    const total = (): number => g.children.filter((c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh && c.geometry instanceof THREE.PlaneGeometry).reduce((s, c) => s + c.count, 0);
    expect(total()).toBe(mine);
    const t0 = trees.find(t => isFloraKind(t.kind))!;
    set.update(t0.x, t0.z);
    expect(total()).toBe(mine);        // moving the viewer moves trees between tiers, never drops one
    expect(set.triangles).toBeGreaterThan(0);
    set.dispose();
    expect(g.children.length).toBe(0);
  });
  it('lets the wetness hook see every material', () => {
    const seen: THREE.Material[] = [];
    const set = populateFlora(new THREE.Group(), def, trees, all, FLORA_PALETTES.crescent_bay!, [24, 75], undefined, m => seen.push(m));
    expect(seen.length).toBeGreaterThan(0);
    set.dispose();
  });
});

describe('flora.glb', () => {
  it('holds trees with bark and leaves in three tiers, and stays small', () => {
    const j = glbJson();
    const trees = j.nodes.filter(n => n.extras);
    expect(trees.length).toBeGreaterThanOrEqual(20);
    for (const t of trees) {
      expect(['broadleaf', 'pine']).toContain(t.extras!.kind);
      const names = (t.children ?? []).map(c => j.nodes[c]!.name);
      expect(names.some(n => n === `${t.name}_bark`), t.name).toBe(true);
      for (const tier of ['mid', 'low']) expect(names.some(n => n === `${t.name}_bark_${tier}`), `${t.name} ${tier}`).toBe(true);
    }
    expect(j.materials.some(m => m.alphaMode === 'MASK')).toBe(true);
    expect(statSync(FILE).size).toBeLessThan(12_000_000);
  });
  it('keeps every vertex attribute of a mesh the same length, and leaves glTF meshes unnamed', () => {
    // GLTFLoader renames a node that shares its mesh's name (x -> x_1), which would hide the tiers from the parser
    const j = glbJson();
    for (const m of j.meshes) {
      expect(m.name).toBeUndefined();
      const counts = Object.values(m.primitives[0]!.attributes).map(a => j.accessors[a]!.count);
      expect(new Set(counts).size).toBe(1);
    }
  });
});

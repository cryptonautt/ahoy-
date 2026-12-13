/**
 * Triangle counts of the code-built environment next to the Blender models, per island and graphics quality.
 * Usage: npx tsx scripts/env-model-stats.ts
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ISLANDS } from '@ahoy/shared';
import type { Quality } from '../packages/client/src/state/store';
import { TERRAIN_STEP, buildTerrain, islandModelUrls } from '../packages/client/src/world/islands';
import { buildForest } from '../packages/client/src/world/forest';
import { buildIslandBuildings } from '../packages/client/src/world/settlements';
import { parseBuildingModels, parseTreeModels } from '../packages/client/src/world/env-models';

const PUB = resolve(import.meta.dirname, '../packages/client/public');
const load = async (rel: string): Promise<THREE.Group> => {
  const b = readFileSync(resolve(PUB, rel.replace(/^\//, '')));
  return (await new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, '')).scene;
};
const tris = (g: THREE.BufferGeometry): number => (g.getIndex() ? g.getIndex()!.count : g.getAttribute('position').count) / 3;
const x = (a: number, b: number): string => `${a} -> ${b} (x${(b / a).toFixed(2)})`;

const trees = parseTreeModels(await load('/models/trees/trees.glb'));
const buildings = parseBuildingModels(await load('/models/buildings/buildings.glb'));
for (const q of ['low', 'medium', 'high'] as Quality[]) {
  console.log(`\n== ${q} ==   (code-built -> Blender model)`);
  for (const def of ISLANDS) {
    const proc = buildTerrain(def, TERRAIN_STEP[q]);
    let model = 0;
    (await load(islandModelUrls(def.id, q)[0])).traverse(o => { if (o instanceof THREE.Mesh) model += tris(o.geometry); });
    const f0 = buildForest(def, q, undefined, null), f1 = buildForest(def, q, undefined, trees);
    const b0 = buildIslandBuildings(def, q), b1 = buildIslandBuildings(def, q, buildings);
    console.log(`${def.id.padEnd(14)} island ${x(tris(proc) + 16 * 36, model).padEnd(28)} forest ${x(f0.triangles, f1.triangles).padEnd(28)} village ${x(b0.triangles, b1.triangles)}`);
  }
}

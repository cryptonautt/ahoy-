/**
 * Dump the shared world rules to JSON for the Blender generators (make_island.py, make_trees.py, make_buildings.py).
 * The heights come straight from groundY(), so the Blender terrain uses the server's own numbers instead of a port
 * of the formula that could drift.
 *
 * Usage: npx tsx tools/blender/export_world_data.ts [outFile]     (default tools/blender/.data/world.json, git-ignored)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { ISLANDS, animalAt, groundY, islandHomes, islandLayout, noise2, shoreRadius } from '@ahoy/shared';
import { REACH, TERRAIN_STEP } from '../../packages/client/src/world/islands';   // the same grid as buildTerrain()
import { floorY, padDepth } from '../../packages/client/src/world/settlements';
import { hashStr } from '../../packages/client/src/world/mesher';

const r3 = (v: number): number => Math.round(v * 1000) / 1000;

const out = resolve(process.argv[2] ?? 'tools/blender/.data/world.json');
const sizes = new Map<string, { kind: string; w: number; d: number; h: number; roof: string; count: number }>();

const islands = ISLANDS.map(def => {
  const grids: Record<string, { half: number; n: number; heights: number[] }> = {};
  for (const [q, step] of Object.entries(TERRAIN_STEP)) {
    // Same grid as buildTerrain() in world/islands.ts.
    const half = def.radius * 1.22 * REACH;
    const n = Math.max(8, Math.ceil((half * 2) / step));
    const size = (half * 2) / n;
    const heights: number[] = [];
    // float32 like buildTerrain(): the model must drop exactly the same sea-floor triangles
    for (let iz = 0; iz <= n; iz++) for (let ix = 0; ix <= n; ix++) heights.push(Math.fround(groundY(def.x - half + ix * size, def.z - half + iz * size)));
    grids[q] = { half, n, heights };
  }
  // The same 16 boulders as IslandLayer.rockInstances().
  const rocks: { x: number; z: number; y: number; s: number }[] = [];
  for (let i = 0; i < 70 && rocks.length < 16; i++) {
    const a = noise2(i * 3.7, 1.3, def.seed) * Math.PI * 2 * 3 % (Math.PI * 2);
    const r = 0.55 + noise2(i * 1.9, 7.7, def.seed) * 0.5;
    const x = def.x + Math.cos(a) * shoreRadius(def, a) * r, z = def.z + Math.sin(a) * shoreRadius(def, a) * r;
    const g = groundY(x, z);
    if (g < 0.1 || g > def.peak * 0.95) continue;
    rocks.push({ x: r3(x - def.x), z: r3(z - def.z), y: r3(g), s: r3(0.6 + noise2(i, 4.1, def.seed) * 1.8) });
  }
  const shore: number[] = [];
  for (let s = 0; s < 360; s++) shore.push(r3(shoreRadius(def, (s / 360) * Math.PI * 2)));
  const lay = islandLayout(def);
  const buildings = lay.settlements.flatMap(s => s.buildings.map(b => {
    const key = `${b.kind}|${b.w}|${b.d}|${b.h}|${b.roof}`;
    const e = sizes.get(key) ?? { kind: b.kind, w: b.w, d: b.d, h: b.h, roof: b.roof, count: 0 };
    e.count++; sizes.set(key, e);
    return { id: b.id, kind: b.kind, x: r3(b.x - def.x), z: r3(b.z - def.z), y: r3(b.y), yaw: b.yaw, w: b.w, d: b.d, h: b.h, roof: b.roof, floorY: r3(floorY(b)), padDepth: r3(padDepth(b)), pick: hashStr(b.id, 9) };   // pick: the model variant choice, as pickBuildingModel()
  }));
  return {
    id: def.id, name: def.name, x: def.x, z: def.z, radius: def.radius, peak: def.peak, seed: def.seed, grids, rocks, shore, buildings,
    settlements: lay.settlements.map(s => ({ id: s.id, kind: s.kind, x: r3(s.x - def.x), z: r3(s.z - def.z), radius: s.radius })),
    paths: lay.paths.map(p => ({ width: p.width, points: p.points.map(q => ({ x: r3(q.x - def.x), z: r3(q.z - def.z) })) })),
    // where each animal is at world time 0 (make_scene.py stands the Blender-made species there)
    animals: islandHomes(def).map(h => { const a = animalAt(h, 0); return { id: h.id, species: h.species, x: r3(a.x - def.x), z: r3(a.z - def.z), y: r3(a.y), heading: a.heading }; }),
    trees: lay.trees.map(t => ({ x: r3(t.x - def.x), z: r3(t.z - def.z), y: r3(t.y), kind: t.kind, h: r3(t.h), r: t.r,
      // the game's own picks (world/forest.ts): model variant, turn about the trunk
      pick: hashStr(`${t.x},${t.z}`, 5), yaw: hashStr(`${t.x},${t.z}`, 1) * Math.PI * 2 })),
  };
});

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ islands, buildingSizes: [...sizes.values()] }));
console.log(`wrote ${out}`);
for (const i of islands) console.log(`  ${i.id}: ${i.buildings.length} buildings, ${i.trees.length} trees, grid high ${i.grids.high.n}x${i.grids.high.n}`);
console.log(`  distinct building sizes: ${sizes.size}`);
for (const s of [...sizes.values()].sort((a, b) => a.kind.localeCompare(b.kind))) console.log(`    ${s.kind} ${s.w}x${s.d}x${s.h} ${s.roof} x${s.count}`);

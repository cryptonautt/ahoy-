import { describe, expect, it } from 'vitest';
import { ANIMALS, CREATURE_ISLANDS, ISLANDS, creatureCamps, groundY, islandHomes, islandLayout, pushOutOfStructures } from '@ahoy/shared';
import { VILLAGER_MODELS, villagerModel } from './folk';
import { buildIslandFolk, fishingBoats, undergrowthPlan, UNDERGROWTH_DENSITY } from './island-folk';
import { WORLD_MODELS, WORLD_MODEL_IDS, worldModelNow } from './model-library';
import { landmarkTrees } from './pack-trees';
import { WORLD_ANIMALS } from './animals';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pub = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public');

describe('world models', () => {
  it('every registered model has its optimised file in the client', () => {
    for (const id of WORLD_MODEL_IDS) expect(existsSync(pub + WORLD_MODELS[id].path), id).toBe(true);
    for (const f of ['nature/trees.glb', 'nature/undergrowth.glb', 'ships/pirate_galleon.glb', 'ships/black_corsair.glb', 'ships/pinnace.glb', 'CREDITS.md']) expect(existsSync(`${pub}/models/world/${f}`), f).toBe(true);
  });
  it('never loads outside a browser: callers keep their built-in shapes', () => {
    expect(worldModelNow('wolf')).toBeNull();
    expect(buildIslandFolk(ISLANDS[0], 'high')).toBeNull();
  });
  it('casts every villager role from the rigged people, stably', () => {
    for (const role of ['villager', 'merchant', 'fisher', 'guard', 'child', 'elder'] as const) {
      const m = villagerModel('saltborn_cay.village.v3', role);
      expect(VILLAGER_MODELS).toContain(m);
      expect(WORLD_MODELS[m]).toHaveProperty('rigged', true);
      expect(villagerModel('saltborn_cay.village.v3', role)).toBe(m);
    }
    expect(villagerModel('x', 'fisher')).toBe('harbour_cutthroat');
  });
  it('draws the big game and every creature from a model', () => {
    for (const id of Object.keys(ANIMALS) as (keyof typeof ANIMALS)[]) if (ANIMALS[id].creature) expect(WORLD_ANIMALS[id], id).toBeTruthy();
    for (const m of Object.values(WORLD_ANIMALS)) expect(WORLD_MODEL_IDS).toContain(m);
  });
});

describe('island scenery plans', () => {
  it('scatters undergrowth on dry, clear ground at the planned density', () => {
    for (const def of ISLANDS) {
      const plan = undergrowthPlan(def);
      expect(plan.length).toBeGreaterThan(Math.PI * def.radius ** 2 * UNDERGROWTH_DENSITY * 0.6);
      for (const s of plan) { expect(s.y).toBeGreaterThanOrEqual(0.6); expect(pushOutOfStructures(s.x, s.z, 0.5).blocked).toBe(false); }
      expect(undergrowthPlan(def)).toEqual(plan);
    }
  });
  it('anchors fishing boats in shallow water off every island', () => {
    for (const def of ISLANDS) {
      const boats = fishingBoats(def);
      expect(boats.length, def.id).toBeGreaterThan(0);
      for (const b of boats) { const depth = -groundY(b.x, b.z); expect(depth).toBeGreaterThan(0.9); expect(depth).toBeLessThan(9); }
    }
  });
  it('turns a few big trees of the shared layout into landmarks, clear of the settlements', () => {
    for (const def of ISLANDS) {
      const marks = landmarkTrees(def), lay = islandLayout(def);
      if (def.id === 'rumour_rock') { expect(marks).toEqual([]); continue; }
      expect(marks.length, def.id).toBeGreaterThanOrEqual(2);
      for (const l of marks) {
        expect(lay.trees).toContain(l.tree);
        for (const s of lay.settlements) expect(Math.hypot(s.x - l.tree.x, s.z - l.tree.z)).toBeGreaterThan(s.radius);
      }
      expect(new Set(marks.map(l => l.tree)).size).toBe(marks.length);
    }
  });
  it('gives every island its own strangers, and a camp where orcs, houndfolk or goblins live', () => {
    for (const def of ISLANDS) {
      const kinds = new Set(islandHomes(def).filter(h => ANIMALS[h.species].creature).map(h => h.species));
      expect([...kinds].sort(), def.id).toEqual([...CREATURE_ISLANDS[def.id]].sort());
    }
    expect(creatureCamps(ISLANDS.find(i => i.id === 'crescent_bay')!).map(c => c.kind)).toEqual(['orc']);
    expect(creatureCamps(ISLANDS.find(i => i.id === 'lone_palm')!).map(c => c.kind)).toEqual(['houndfolk']);
    expect(creatureCamps(ISLANDS.find(i => i.id === 'saltborn_cay')!).map(c => c.kind)).toEqual(['goblin']);
  });
});

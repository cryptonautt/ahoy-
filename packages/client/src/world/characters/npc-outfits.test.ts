import { describe, expect, it } from 'vitest';
import { REFERENCE_CAST, referenceFor, referenceSpec, type ReferenceId } from './reference-cast';
import {
  ARCHETYPE_IDS, ARCHETYPE_SLOTS, archetypeFor, archetypeForVillager, slotFor, variantReferenceId, variantSpec, type ArchetypeId,
} from './archetypes';
import { OUTFIT_ARCHETYPES, hasOutfits, isCaptainCombo, outfitSignature, silhouetteKey } from './npc-outfits';
import { buildReferenceBody, sculptReferenceBody } from './reference-body';
import { buildFarBody } from './lod';
import { createCharacter } from './index';
import { acquireBody, releaseBody } from './body';

const FACTION: ArchetypeId[] = ['boarder', 'gunner', 'marauder', 'saboteur'];
const TOTAL = { low: 5250, medium: 18700, high: 32500 } as const;
const REGION: Record<string, { low: number; medium: number; high: number }> = {
  body: { low: 3050, medium: 9600, high: 16000 }, head: { low: 1050, medium: 3300, high: 6000 }, hands: { low: 380, medium: 2150, high: 4000 },
  hair: { low: 1200, medium: 5200, high: 8800 }, headwear: { low: 320, medium: 1450, high: 2200 },
};

describe('NPC wardrobe', () => {
  it('keeps the total number of distinct variants (cached bodies) bounded', () => {
    expect(ARCHETYPE_IDS.length * ARCHETYPE_SLOTS).toBeLessThanOrEqual(140);
    expect(ARCHETYPE_SLOTS).toBeGreaterThanOrEqual(6);
  });

  it('dresses every archetype except the four faction crews', () => {
    for (const a of ARCHETYPE_IDS) expect(hasOutfits(a), a).toBe(!FACTION.includes(a));
    expect(OUTFIT_ARCHETYPES).toHaveLength(ARCHETYPE_IDS.length - FACTION.length);
  });

  it('gives each archetype at least 6 distinct outfits (6 slots, no two the same)', () => {
    for (const a of ARCHETYPE_IDS) {
      const sigs = new Set<string>(), looks = new Set<string>();
      for (let s = 0; s < ARCHETYPE_SLOTS; s++) {
        const v = variantSpec(a, s);
        if (v.outfit) sigs.add(outfitSignature(v.outfit));
        looks.add([v.build, v.skin, v.hair, v.female, v.outfit ? outfitSignature(v.outfit) : v.coat].join('|'));
      }
      expect(looks.size, `${a} looks`).toBeGreaterThanOrEqual(6);
      if (hasOutfits(a)) expect(sigs.size, `${a} outfits`).toBeGreaterThanOrEqual(6);
    }
  });

  it('is exclusive: only the player captain wears frock coat + tricorn + baldric', () => {
    for (const a of ARCHETYPE_IDS) for (let s = 0; s < ARCHETYPE_SLOTS; s++) {
      const o = variantSpec(a, s).outfit;
      if (o) { expect(isCaptainCombo(o), `${a}:${s}`).toBe(false); expect(o.coat, `${a}:${s}`).not.toBe('frock'); expect(o.baldric).toBe(false); expect(o.hat).not.toBe('tricorn'); }
    }
    // Archetype captains specifically: cut coats and bicornes / felt hats, never the video captain's combination.
    for (let s = 0; s < ARCHETYPE_SLOTS; s++) { const o = variantSpec('captain', s).outfit!; expect(['justaucorps', 'waistcoat', 'jacket']).toContain(o.coat); }
    expect(isCaptainCombo({ ...variantSpec('captain', 0).outfit!, coat: 'frock', hat: 'tricorn', baldric: true })).toBe(true);
    expect(referenceSpec('player-captain').outfit).toBeUndefined();
  });

  it('spreads 40 villagers over at least 10 distinct silhouettes', () => {
    const sil = new Set<string>(), arch = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const id = `villager-${i}`, a = archetypeForVillager('villager', id), o = variantSpec(a, slotFor(a, id)).outfit!;
      arch.add(a); sil.add(silhouetteKey(o));
    }
    expect(sil.size).toBeGreaterThanOrEqual(10);
    expect(arch.size).toBeGreaterThanOrEqual(4);
  });

  it('keeps faction crew colours and old referenceFor outputs untouched', () => {
    for (const a of FACTION) for (let s = 0; s < ARCHETYPE_SLOTS; s++) {
      const v = variantSpec(a, s), b = referenceSpec(v.base);
      expect(v.outfit).toBeUndefined();
      expect(v.coat).toBe(b.coat); expect(v.accent).toBe(b.accent);
    }
    expect(referenceFor('crew', 'tide_reavers', 0)).toBe('tide-reaver-boarder');
    expect(referenceFor('crew', 'ember_fleet', 3)).toBe('ember-fleet-gunner');
    expect(referenceFor('crew', 'saltborn', 3)).toBe('saltborn-marauder');
    expect(referenceFor('crew', 'stormcallers', 3)).toBe('stormcaller-saboteur');
    expect(referenceFor('npc_sailor', 'npc', 1)).toBe('fisher-deckhand');
    expect(referenceFor('npc_sailor', 'npc', 2)).toBe('shipwright-repair-master');
    expect(referenceFor('merchant', 'merchant', 0)).toBe('merchant-captain');
    expect(referenceFor('smuggler', 'npc', 0)).toBe('smuggler-runner');
    expect(referenceFor('captain', 'npc', 0, true)).toBe('player-captain');
    expect(REFERENCE_CAST).toHaveLength(10);
  });

  it('is deterministic per id', () => {
    for (const a of ARCHETYPE_IDS) for (let s = 0; s < ARCHETYPE_SLOTS; s++) expect(variantSpec(a, s)).toEqual(variantSpec(a, s));
    expect(archetypeFor('npc_sailor', 'npc', 'x1')).toBe(archetypeFor('npc_sailor', 'npc', 'x1'));
    expect(variantReferenceId('healer', 2)).toBe(variantReferenceId('healer', 2));
  });

  it('never weights an NPC to the captain-only secondary bones', () => {
    for (const a of OUTFIT_ARCHETYPES) {
      const g = buildReferenceBody(variantReferenceId(a as ArchetypeId, 1), 'low'), idx = g.getAttribute('skinIndex');
      for (let i = 0; i < idx.count; i++) for (let k = 0; k < 4; k++) expect(idx.getComponent(i, k)).toBeLessThan(19);
      g.dispose();
    }
  });

  it.each(['low', 'medium', 'high'] as const)('every archetype variant builds at %s with finite attributes under the triangle budget', (q) => {
    const over: string[] = [];
    for (const a of ARCHETYPE_IDS) for (let s = 0; s < ARCHETYPE_SLOTS; s++) {
      const id = variantReferenceId(a, s) as ReferenceId, sc = sculptReferenceBody(id, q);
      let total = 0;
      for (const [region, tris] of sc.regionTris) { total += tris; const lim = REGION[region]?.[q]; if (lim === undefined || tris > lim) over.push(`${id} ${region}: ${tris} > ${lim}`); }
      if (total > TOTAL[q]) over.push(`${id} total: ${total} > ${TOTAL[q]}`);
      for (const p of sc.parts) { for (const v of p.getAttribute('position').array) if (!Number.isFinite(v)) { over.push(`${id} non-finite`); break; } p.dispose(); }
    }
    expect(over).toEqual([]);
  }, 600000);

  it('far LOD bodies build for every variant, in the outfit colours', () => {
    for (const a of ARCHETYPE_IDS) for (let s = 0; s < ARCHETYPE_SLOTS; s += 2) {
      const id = variantReferenceId(a, s) as ReferenceId, g = buildFarBody(id);
      expect(g.getAttribute('position').count / 3, id).toBeGreaterThan(150);
      expect(g.getAttribute('position').count / 3, id).toBeLessThan(1600);
      expect(Array.from(g.getAttribute('position').array).every(Number.isFinite)).toBe(true);
      g.dispose();
    }
  });

  it('shares one cached body per variant and releases it on dispose', () => {
    const mk = () => createCharacter({ look: 0, role: 'npc_sailor', owner: 'npc', quality: 'low', archetype: 'fisher', npcId: 'wardrobe-1' });
    const a = mk(), b = mk();
    expect(a.root.name).toBe(b.root.name);
    a.setPose('idle'); a.update(.1, 1); a.setPose('walk'); a.update(.1, 2);
    a.dispose(); b.dispose();
    const { key } = acquireBody(0, 'npc_sailor', 'npc', 'low', a.root.name as ReferenceId);
    releaseBody(key);
    expect(buildReferenceBody(a.root.name as ReferenceId, 'low').getAttribute('position').count).toBeGreaterThan(0);
  });
});

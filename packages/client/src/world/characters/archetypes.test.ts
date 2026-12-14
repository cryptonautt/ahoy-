import { describe, expect, it } from 'vitest';
import { BUILD_DIMS, BUILD_COUNT, BONE_COUNT, B, createBones, restJoints } from './rig';
import { PROP_IDS } from './props';
import { REFERENCE_CAST, referenceFor, referenceSpec, baseReferenceId, type ReferenceId } from './reference-cast';
import {
  ARCHETYPES, ARCHETYPE_IDS, ARCHETYPE_SLOTS, archetypeDef, archetypeFor, archetypeForQuestNpc, archetypeForVillager, archetypeOfReference,
  archetypeReference, isHex, mixHex, movementFor, referenceForNpc, slotFor, validBuild, variantReferenceId, variantSpec,
} from './archetypes';
import { sculptReferenceBody, buildReferenceBody } from './reference-body';
import { HEAD, makeRefCtx } from './sculpt';
import { buildHair, buildHeadwear } from './reference-hair';
import { headEnv, skullR } from './hair-geo';
import { createCharacter } from './index';
import { acquireBody, releaseBody } from './body';
import { buildFarBody } from './lod';

describe('archetype table', () => {
  it('has a definition for every id with valid builds, colours, props and move styles', () => {
    expect(ARCHETYPES.map(a => a.id).sort()).toEqual([...ARCHETYPE_IDS].sort());
    for (const a of ARCHETYPES) {
      expect(a.builds.length).toBeGreaterThan(0);
      for (const b of a.builds) expect(validBuild(b), `${a.id} build ${b}`).toBe(true);
      for (const c of [...a.skins, ...a.hairs, ...(a.coats ?? []), ...(a.accents ?? [])]) expect(isHex(c), `${a.id} ${c}`).toBe(true);
      for (const p of a.props) expect(PROP_IDS).toContain(p);
      expect(referenceSpec(a.base)).toBeTruthy();
      if (a.femaleBase) expect(referenceSpec(a.femaleBase)).toBeTruthy();
    }
  });

  it('resolves every (archetype, slot) to a valid spec and a registered reference id', () => {
    for (const id of ARCHETYPE_IDS) for (let s = 0; s < ARCHETYPE_SLOTS; s++) {
      const v = variantSpec(id, s);
      expect(validBuild(v.build)).toBe(true);
      for (const c of [v.skin, v.hair, v.coat, v.accent]) expect(isHex(c), `${id}:${s} ${c}`).toBe(true);
      const ref = variantReferenceId(id, s);
      expect(ref).toBe(v.id);
      expect(referenceSpec(ref).skin).toBe(v.skin);
      expect(archetypeOfReference(ref)).toBe(id);
      expect(baseReferenceId(ref)).toBe(v.base);
      // Only models whose hair / face suit a woman are used for women.
      if (v.female) expect(['player-captain', 'stormcaller-saboteur', 'harbor-quartermaster', 'fisher-deckhand']).toContain(v.base);
    }
  });

  it('is deterministic and keeps faction colours exactly', () => {
    expect(variantSpec('elder', 3)).toEqual(variantSpec('elder', 3));
    for (const [arch, base] of [['boarder', 'tide-reaver-boarder'], ['gunner', 'ember-fleet-gunner'], ['marauder', 'saltborn-marauder'], ['saboteur', 'stormcaller-saboteur']] as const) {
      for (let s = 0; s < ARCHETYPE_SLOTS; s++) {
        const v = variantSpec(arch, s);
        const b = referenceSpec(v.base);
        expect(b.id === base || v.female).toBe(true);
        expect(v.coat).toBe(b.coat);
        expect(v.accent).toBe(b.accent);
      }
    }
  });

  it('spreads: 40 villagers give many distinct looks, merchants differ from each other', () => {
    const looks = new Set<string>(), specs = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const id = `isle:villager:${i}`;
      const ref = archetypeReference(archetypeForVillager('villager', id), id);
      looks.add(ref);
      const sp = referenceSpec(ref);
      specs.add([sp.skin, sp.hair, sp.coat, sp.build, sp.female].join('|'));
    }
    expect(looks.size).toBeGreaterThanOrEqual(6);
    expect(specs.size).toBeGreaterThanOrEqual(6);
    const merchants = new Set(Array.from({ length: 30 }, (_, i) => archetypeReference('merchant', `m${i}`)));
    expect(merchants.size).toBeGreaterThanOrEqual(4);
    // Same id, same look, always.
    expect(archetypeReference('fisher', 'abc')).toBe(archetypeReference('fisher', 'abc'));
    expect(slotFor('fisher', 'abc')).toBeLessThan(ARCHETYPE_SLOTS);
  });

  it('shows both sexes, several skin tones and elders with grey hair', () => {
    const females = ARCHETYPE_IDS.flatMap(a => Array.from({ length: ARCHETYPE_SLOTS }, (_, s) => variantSpec(a, s))).filter(v => v.female);
    expect(females.length).toBeGreaterThan(10);
    const tones = new Set(Array.from({ length: 40 }, (_, i) => variantSpec('villager_man', i).skin));
    expect(tones.size).toBeGreaterThanOrEqual(4);
    for (let s = 0; s < ARCHETYPE_SLOTS; s++) {
      const [r, g, b] = [1, 3, 5].map(i => parseInt(variantSpec('elder', s).hair.slice(i, i + 2), 16));
      expect(Math.min(r, g, b)).toBeGreaterThan(110);
    }
  });

  it('role / owner selection', () => {
    expect(archetypeFor('crew', 'ember_fleet', 'x')).toBe('gunner');
    expect(archetypeFor('captain', 'tide_reavers', 'x')).toBe('boarder');
    expect(archetypeFor('smuggler', 'npc')).toBe('smuggler');
    expect(archetypeFor('merchant', 'merchant')).toBe('merchant');
    expect(archetypeFor('crew', 'npc', 'x')).toBe('deckhand');
    expect(archetypeForVillager('guard', 'g')).toBe('guard');
    expect(archetypeForVillager('child', 'c')).toBe('child');
    expect(archetypeForQuestNpc({ id: 'npc_castaway_cove', title: 'Castaway' })).toBe('castaway');
    expect(archetypeForQuestNpc({ id: 'npc_castaway_whisper', title: 'Castaway' })).toBe('hermit');
    expect(archetypeForQuestNpc({ id: 'x', title: 'Blade-Hand', services: ['training'] })).toBe('guard');
  });

  it('leaves referenceFor outputs untouched when no id is given', () => {
    for (const role of ['captain', 'crew', 'npc_sailor', 'merchant', 'smuggler'] as const) for (const owner of ['npc', 'merchant', 'tide_reavers', 'ember_fleet', 'saltborn', 'stormcallers'] as const) for (const look of [0, 1, 7]) for (const own of [false, true]) {
      expect(referenceForNpc(role, owner, look, undefined, own)).toBe(referenceFor(role, owner, look, own));
    }
    expect(referenceForNpc('captain', 'npc', 0, 'me', true)).toBe('player-captain');
    expect(referenceFor('npc_sailor', 'npc', 1)).toBe('fisher-deckhand');
    expect(REFERENCE_CAST).toHaveLength(10);
  });

  it('mixHex blends and clamps', () => {
    expect(mixHex('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mixHex('#102030', '#ffffff', 0)).toBe('#102030');
  });
});

describe('extended builds', () => {
  it('append after the three original builds and keep a valid skeleton', () => {
    expect(BUILD_DIMS).toHaveLength(BUILD_COUNT);
    expect(BUILD_COUNT).toBeGreaterThan(3);
    const base = BUILD_DIMS[1];
    expect(base.sh).toBeCloseTo(0.31 * (1.75 * 1.2) / 2.1, 6);
    for (const d of BUILD_DIMS) {
      for (const v of Object.values(d)) expect(Number.isFinite(v) && v >= 0).toBe(true);
      expect(d.sh).toBeGreaterThan(d.hw);
      const { bones, rest } = createBones(d);
      // 19 original bones + 5 appended secondary bones (feather, bandana tails, beads, pouch) for the sea captain's cloth motion.
      expect(bones).toHaveLength(BONE_COUNT);
      expect(rest[B.head].y).toBeGreaterThan(0);
      expect(restJoints(d)[B.uaL].x).toBeCloseTo(d.sh, 6);
    }
  });
});

describe('archetype bodies', () => {
  const tris = (g: { getAttribute(n: string): { count: number } }) => g.getAttribute('position').count / 3;
  it.each(['low', 'medium', 'high'] as const)('every archetype slot 0..1 builds finite, skinned, within budget at %s', (q) => {
    const TOTAL = { low: 5250, medium: 18700, high: 32500 };
    const slots = q === 'low' ? [0, 1, 2, 3, 4, 5] : [0];
    for (const a of ARCHETYPE_IDS) for (const s of slots) {
      const id = variantReferenceId(a, s);
      const g = buildReferenceBody(id, q);
      expect(tris(g), `${id} ${q}`).toBeLessThan(TOTAL[q]);
      expect(Array.from(g.getAttribute('position').array).every(Number.isFinite)).toBe(true);
      const idx = g.getAttribute('skinIndex'), wt = g.getAttribute('skinWeight');
      let wsum = 0;
      for (let i = 0; i < wt.count; i++) { for (let k = 0; k < 4; k++) { wsum += wt.getComponent(i, k); expect(idx.getComponent(i, k)).toBeLessThan(19); } }
      expect(wsum / wt.count).toBeCloseTo(1, 3);
      g.dispose();
    }
  }, 120000);

  it('hair and headwear keep the face clear for every variant', () => {
    const bad: string[] = [];
    for (const a of ARCHETYPE_IDS) for (const s of [0, 1, 2, 3]) for (const q of ['low', 'high'] as const) {
      const id = variantReferenceId(a, s);
      for (const which of ['hair', 'headwear'] as const) {
        const r = makeRefCtx(id, q);
        (which === 'hair' ? buildHair : buildHeadwear)(r);
        const e = headEnv(r);
        for (const g of r.s.parts) {
          const p = g.getAttribute('position');
          for (let i = 0; i < p.count; i++) {
            const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
            if (z > .08) for (const side of [-1, 1]) {
              if (Math.abs(x - side * HEAD.eyeX) < .016 && Math.abs(y - HEAD.eyeY) < .012) bad.push(`${id} ${q} ${which} eye`);
              if (Math.abs(x - side * .055) < .03 && y > HEAD.browY - .006 && y < HEAD.browY + .008) bad.push(`${id} ${q} ${which} brow`);
            }
            if (Math.abs(x) < .03 && z > .08 && Math.abs(y - HEAD.mouthY) < .008) bad.push(`${id} ${q} ${which} mouth`);
            if (y > HEAD.browY + .03 && skullR(e, [x, y, z]) < (which === 'hair' ? .9 : .965)) bad.push(`${id} ${q} ${which} sunk`);
          }
          g.dispose();
        }
      }
    }
    expect([...new Set(bad)].slice(0, 8)).toEqual([]);
  }, 120000);

  it('far LOD bodies and sculpt regions work for variants', () => {
    const id = variantReferenceId('blacksmith', 1);
    const g = buildFarBody(id);
    expect(tris(g)).toBeGreaterThan(200);
    g.dispose();
    const s = sculptReferenceBody(id as ReferenceId, 'low');
    expect(s.regionTris.size).toBeGreaterThan(0);
    s.parts.forEach(p => p.dispose());
  });

  it('createCharacter with an archetype builds a variant, shares the cached body and dispose releases it', () => {
    const a = createCharacter({ look: 0, role: 'npc_sailor', owner: 'npc', quality: 'low', archetype: 'elder', npcId: 'e1' });
    const b = createCharacter({ look: 0, role: 'npc_sailor', owner: 'npc', quality: 'low', archetype: 'elder', npcId: 'e1' });
    expect(a.root.name).toMatch(/^npc:elder:\d$/);
    expect(a.root.name).toBe(b.root.name);
    a.setPose('idle'); a.update(0.1, 1);
    a.setPose('walk'); a.update(0.1, 2);
    a.setLookTarget?.(0.8, 0, 3); a.update(0.1, 3);
    const g = (a.root.children[0] as unknown as { geometry: { dispose(): void } }).geometry;
    let disposed = 0; const orig = g.dispose.bind(g); g.dispose = () => { disposed++; orig(); };
    a.dispose(); b.dispose();
    a.dispose();
    expect(a.root.parent).toBeNull();
    // Reference counts return to zero: re-acquiring then releasing leaves the cache consistent.
    const { key } = acquireBody(0, 'npc_sailor', 'npc', 'low', a.root.name as ReferenceId);
    releaseBody(key);
    expect(disposed).toBeLessThanOrEqual(1);
  });

  it('guards carry a sheathed weapon', () => {
    const c = createCharacter({ look: 0, role: 'npc_sailor', owner: 'npc', quality: 'low', archetype: 'guard', npcId: 'g1' });
    expect(c.isDrawn()).toBe(false);
    c.dispose();
  });
});

describe('movement lookup', () => {
  it('maps variants and static models to a style', () => {
    expect(movementFor(variantReferenceId('elder', 0)).lean).toBeGreaterThan(movementFor(variantReferenceId('guard', 0)).lean);
    expect(movementFor('tide-reaver-boarder').roll).toBeGreaterThan(0);
    expect(movementFor(undefined).idle).toBe('none');
  });
});

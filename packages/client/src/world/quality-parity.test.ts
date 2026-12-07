// Fairness guard: graphics quality may change HOW the world is drawn, never WHAT is in it. Players complained that
// high-quality clients were shown more of the game (villagers, animals, trees, sea life, weather, crew, labels) than
// low-quality ones. Every content budget must be identical across levels; only rendering knobs may differ.
import { describe, expect, it } from 'vitest';
import type { Quality } from '../state/store';
import { QUALITY_PRESETS } from './quality';
import { VILLAGER_CAP, DETAIL } from './settlements';
import { FOREST_KEEP } from './forest';
import { ANIMAL_CAP } from './animals';
import { SHALLOWS_CAP } from './underwater';
import { CREATURE_CAP } from './sealife';
import { CREW_BUDGET } from './crew';
import { TERRAIN_STEP } from './islands';
import { LIGHT_BUDGET, FIREFLY_CAP, splashCount, mistSprites } from './islandlife';
import { ATMOSPHERE_QUALITY } from './atmosphere';

const LEVELS: Quality[] = ['low', 'medium', 'high'];
const same = <T>(table: Record<Quality, T>) => { for (const q of LEVELS) expect(table[q], q).toEqual(table.high); };

describe('graphics quality never changes what is in the world', () => {
  it('islands: villagers, settlement props, trees, terrain shape, lights, fireflies, mist, rain', () => {
    same(VILLAGER_CAP); same(DETAIL); same(FOREST_KEEP); same(TERRAIN_STEP); same(LIGHT_BUDGET); same(FIREFLY_CAP);
    for (const q of LEVELS) {
      expect(splashCount(1, q)).toBe(splashCount(1, 'high'));
      for (const id of ['sleepers_isle', 'lone_palm']) expect(mistSprites({ id }, q)).toBe(mistSprites({ id }, 'high'));
    }
  });
  it('wildlife and sea life', () => { same(ANIMAL_CAP); same(SHALLOWS_CAP); same(CREATURE_CAP); });
  it('crew figures on every ship', () => same(CREW_BUDGET));
  it('weather, clouds, birds, backdrop (only the env-map refresh cadence may differ)', () => {
    const content = (q: Quality) => { const { envEvery: _e, ...rest } = ATMOSPHERE_QUALITY[q]; return rest; };
    for (const q of LEVELS) expect(content(q), q).toEqual(content('high'));
  });
  it('effects and labels (smoke can hide a ship, labels identify one)', () => {
    for (const q of LEVELS) {
      const p = QUALITY_PRESETS[q], h = QUALITY_PRESETS.high;
      expect([p.particles, p.glowParticles, p.emitScale, p.labelDist, p.maxLabels], q).toEqual([h.particles, h.glowParticles, h.emitScale, h.labelDist, h.maxLabels]);
    }
  });
});

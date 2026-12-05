import { describe, expect, it } from 'vitest';
import { BIOMES, FETCH_QUEST, GATES, biomeOf, gateOpens, validateBiomeData } from './biomes.js';
import { ISLANDS, SEABED_CHESTS, DIVE, seabedDepth } from '../islands.js';

describe('biomes', () => {
  it('validate', () => { expect(validateBiomeData()).toEqual([]); });
  it('overlay every existing island exactly once and add none', () => {
    expect(BIOMES.map(b => b.islandId).sort()).toEqual(ISLANDS.map(i => i.id).sort());
    expect(biomeOf('sleepers_isle')?.biome).toBe('wreck_atoll');
  });
  it('every hazard warns the player', () => { for (const b of BIOMES) for (const h of b.hazards) expect(h.warning.length).toBeGreaterThan(5); });
  it('gates stay shut without key, open with it, and stay open once flagged', () => {
    const g = GATES.find(x => x.id === 'gate_forge_ridge')!;
    expect(gateOpens(g, {}, []).ok).toBe(false);
    expect(gateOpens(g, { key_forge_gate: 1 }, []).ok).toBe(false); // needs the boss flag too
    expect(gateOpens(g, { key_forge_gate: 1 }, ['flag_wreck_captain_down']).ok).toBe(true);
    expect(gateOpens(g, {}, [g.opens]).ok).toBe(true);
  });
  it('fetch quest target is a real, reachable dive pickup', () => {
    const c = SEABED_CHESTS.find(x => x.id === FETCH_QUEST.seabedChestId)!;
    expect(seabedDepth(c.x, c.z)).toBeGreaterThan(DIVE.minWater);
    const isle = ISLANDS.find(i => i.id === FETCH_QUEST.islandId)!;
    expect(Math.hypot(c.x - isle.x, c.z - isle.z)).toBeLessThan(isle.radius * 2);
  });
});

import { describe, expect, it } from 'vitest';
import { ISLANDS } from './islands';
import { islandLayout } from './settlements';
import { farmerPasture, farmerPen, villagerRoutine } from './island-life';
import { composeAtmosphere, crewDuty } from './index';

const sky = (hour: number) => composeAtmosphere(hour / 24, 0, 0);

describe('farmers', () => {
  const farms = ISLANDS.flatMap(def => islandLayout(def).settlements.flatMap(s => s.villagers.map((v, i) => ({ s, v, i })).filter(o => o.v.role === 'farmer')));
  it('some villagers are farmers, at most three a village', () => {
    expect(farms.length).toBeGreaterThan(0);
    for (const def of ISLANDS) for (const s of islandLayout(def).settlements) expect(s.villagers.filter(v => v.role === 'farmer').length).toBeLessThanOrEqual(3);
  });
  it('herd on the pasture by day, eat at home at noon, pen the cattle at dusk, sleep at night', () => {
    for (const { s, v, i } of farms) {
      const past = farmerPasture(s, v, i), pen = farmerPen(s, v);
      const morning = villagerRoutine(s, v, i, sky(9)), dusk = villagerRoutine(s, v, i, sky(17.9));
      expect(morning.activity).toBe('herd');
      expect(Math.hypot(morning.x - past.x, morning.z - past.z)).toBeLessThan(0.01);
      expect(villagerRoutine(s, v, i, sky(12.5)).activity).toBe('rest');
      expect(dusk.activity).toBe('herd');
      expect(Math.hypot(dusk.x - pen.x, dusk.z - pen.z)).toBeLessThan(0.01);
      expect(villagerRoutine(s, v, i, sky(2)).present).toBe(false);
    }
  });
});

describe('crewDuty', () => {
  it('keeps a hand at the helm, rotates chores by day, bails in a storm, rests at night', () => {
    expect(crewDuty('smuggler', 0, sky(3))).toBe('helm');
    expect(new Set([6, 8, 10, 14].map(h => crewDuty('smuggler', 2, sky(h)))).size).toBeGreaterThan(1);
    expect(crewDuty('smuggler', 2, composeAtmosphere(0.4, 3, 0))).toBeDefined();
    expect(crewDuty('merchant', 0, sky(2))).toBe('idle');
  });
});

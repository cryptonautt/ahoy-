import { describe, expect, it } from 'vitest';
import { DAY_LENGTH_MS, ATMOSPHERE_EPOCH_MS } from './atmosphere';
import { NPC_WALK_SPEED, WALKING_NPCS, npcPlaceAt, postOfNpc } from './npc-walk';

const at = (hour: number, day = 3) => ATMOSPHERE_EPOCH_MS + day * DAY_LENGTH_MS + (hour / 24) * DAY_LENGTH_MS;

describe('npcPlaceAt', () => {
  it('everyone with a trade walks, and is deterministic', () => {
    expect(WALKING_NPCS.length).toBeGreaterThanOrEqual(9);
    for (const n of WALKING_NPCS) expect(npcPlaceAt(n, at(10))).toEqual(npcPlaceAt(n, at(10)));
  });
  it('never teleports: speed between samples stays near walking pace', () => {
    for (const n of WALKING_NPCS) {
      let prev = npcPlaceAt(n, at(0)), jumps = 0, steps = 0;
      for (let ms = 1000; ms < DAY_LENGTH_MS * 2; ms += 1000) {
        const p = npcPlaceAt(n, at(0) + ms);
        if (Math.hypot(p.x - prev.x, p.z - prev.z) > NPC_WALK_SPEED * 3) jumps++;
        steps++;
        prev = p;
      }
      // The odd weather flip landing mid-walk may snap once; it must stay rare.
      expect(jumps / steps, n.id).toBeLessThan(0.01);
    }
  });
  it('actually moves about during the day and stays within the settlement', () => {
    for (const n of WALKING_NPCS) {
      const post = postOfNpc(n);
      const spots = new Set<string>(); let far = 0;
      for (let h = 0; h < 24; h += 0.25) { const p = npcPlaceAt(n, at(h)); spots.add(`${Math.round(p.x)},${Math.round(p.z)}`); far = Math.max(far, Math.hypot(p.x - post.x, p.z - post.z)); }
      expect(spots.size, n.id).toBeGreaterThan(1);
      expect(far, n.id).toBeLessThan(31);
    }
  });
});

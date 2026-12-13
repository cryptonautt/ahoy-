import { describe, expect, it } from 'vitest';
import { composeAtmosphere } from './atmosphere.js';
import { ConversationPlanner, talkContext, type Speaker } from './conversations.js';
import { hourOf, villagerRoutine } from './island-life.js';
import { ISLANDS } from './islands.js';
import { islandLayout } from './settlements.js';

describe('villagers really talk', () => {
  it('in every village, people standing where their routines put them hold conversations through the day', () => {
    for (const def of ISLANDS) {
      const village = islandLayout(def).settlements.find(s => s.kind === 'village');
      if (!village) continue;
      const centre = { x: village.x, z: village.z };
      let lines = 0;
      const hours: number[] = [];
      for (const hour of [7.5, 10, 13, 16, 18.5, 20]) {
        const sky = composeAtmosphere(hour / 24, 0, 0);
        const speakers: Speaker[] = [];
        village.villagers.forEach((v, i) => {
          const r = villagerRoutine(village, v, i, sky);
          if (r.present) speakers.push({ id: `v${i}`, x: r.x, z: r.z, kind: v.role, free: true });
        });
        const p = new ConversationPlanner(`${def.id}:${hour}`);
        let seen = '', n = 0;
        for (let t = 0; t < 120; t += 0.1) {
          p.update(0.1, speakers, talkContext('village', hourOf(sky), sky.rain, sky.storm, def.id), centre);
          const now = p.lines().filter(l => l.age < 0.11).map(l => l.speaker + l.text).join('|');
          if (now && now !== seen) n++;
          seen = now;
        }
        lines += n; if (n) hours.push(hour);
      }
      // Two minutes at each of six hours: talk at most hours, and plenty of it over the day.
      expect(hours.length, `${def.id} talks at ${hours}`).toBeGreaterThanOrEqual(4);
      expect(lines, def.id).toBeGreaterThan(30);
    }
  });
});

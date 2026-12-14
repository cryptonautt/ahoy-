import { describe, expect, it } from 'vitest';
import { ISLANDS } from '@ahoy/shared';
import { buildIslandExtras } from './island-extras';
import { GROUPS, PRIMATE_ISLAND, PRIMATE_ISLANDS, PRIMATE_LOD, PRIMATE_TUNING, PrimateBrain, PrimateGroup, groupSlots, plannedPrimates, primateCount, primateSlots } from './primate-plan';
import { islandTerrain, openTerrain, seedOf, tigerSpotOk, tigerStepOk } from './tiger-plan';

const saltwick = ISLANDS.find(i => i.id === PRIMATE_ISLAND)!;
const QUALITIES = ['high', 'medium', 'low'] as const;

describe('counts', () => {
  it('chimpanzees 4 / 3 / 2 and gorillas 3 / 2 / 1 (a silverback and the rest) on high / medium / low', () => {
    const want = { high: [4, 3], medium: [3, 2], low: [2, 1] };
    for (const q of QUALITIES) {
      const slots = primateSlots(saltwick, q);
      expect(slots.filter(s => s.species === 'chimpanzee')).toHaveLength(want[q][0]);
      expect(slots.filter(s => s.species === 'gorilla')).toHaveLength(want[q][1]);
      expect(slots.filter(s => s.silverback)).toHaveLength(1);
      expect(primateCount(saltwick, q)).toBe(want[q][0] + want[q][1]);
    }
    expect(GROUPS.map(g => g.counts.high)).toEqual([4, 3]);
  });
  it('only Saltwick and Lone Palm plan primates, but the client-only troop is no longer mounted anywhere (the server enemies are the real ones)', () => {
    for (const d of ISLANDS) {
      expect(plannedPrimates(d) > 0, d.id).toBe(PRIMATE_ISLANDS.includes(d.id));
      const ex = buildIslandExtras(d, 'low');
      expect(ex.some(e => e.name === 'primates'), d.id).toBe(false);
      for (const e of ex) e.dispose();
    }
    expect(primateSlots(ISLANDS.find(i => !PRIMATE_ISLANDS.includes(i.id))!, 'high')).toHaveLength(0);
  });
  it('LOD: animate within 90 m (60 on medium and low), hidden beyond 200 m', () => {
    expect(PRIMATE_LOD.high).toEqual({ animate: 90, hide: 200 }); expect(PRIMATE_LOD.medium.animate).toBe(60); expect(PRIMATE_LOD.low.animate).toBe(60);
  });
});

describe('placement', () => {
  it('every start spot is legal on Saltwick (dry, not steep, clear of buildings, the palisade, caves, trees, rocks), deterministic, spread by seed', () => {
    const a = primateSlots(saltwick, 'high'), b = primateSlots(saltwick, 'high');
    expect(a).toEqual(b);
    for (const s of a) {
      expect(tigerStepOk(saltwick, s.x, s.z), `${s.group}:${s.index}`).toBe(true);
      expect(Math.hypot(s.x - saltwick.x, s.z - saltwick.z)).toBeLessThan(saltwick.radius);
    }
    const lead = (id: string) => a.find(s => s.group === id && s.index === 0)!;
    const c = lead('chimp-troop'), g = lead('gorilla-family');
    expect(tigerSpotOk(saltwick, c.x, c.z)).toBe(true); expect(tigerSpotOk(saltwick, g.x, g.z)).toBe(true);
    expect(Math.hypot(c.x - g.x, c.z - g.z)).toBeGreaterThanOrEqual(60);
    for (const grp of GROUPS) for (const s of a.filter(x => x.group === grp.id && x.index > 0)) {
      const l = lead(grp.id); expect(Math.hypot(s.x - l.x, s.z - l.z)).toBeLessThan(10);
    }
  });
  it('lower qualities keep the same leaders (the layout does not depend on the quality)', () => {
    const hi = primateSlots(saltwick, 'high'), lo = primateSlots(saltwick, 'low');
    for (const s of lo) expect(hi.find(h => h.group === s.group && h.index === s.index)).toEqual(s);
  });
  it('the gorilla family has one big silverback and smaller others', () => {
    const g = primateSlots(saltwick, 'high').filter(s => s.species === 'gorilla');
    expect(g[0]!.scale).toBe(1.15); expect(g[1]!.scale).toBeLessThan(1); expect(g[2]!.scale).toBeLessThan(g[1]!.scale);
  });
});

function troop(species: 'chimpanzee' | 'gorilla', q: 'high' | 'medium' | 'low' = 'high'): PrimateGroup {
  const terrain = islandTerrain(saltwick);
  const slots = primateSlots(saltwick, q).filter(s => s.species === species);
  return new PrimateGroup(species, slots.map(s => new PrimateBrain(terrain, s.species, s.x, s.z, seedOf(`${saltwick.id}:t:${s.index}`), s.silverback)));
}
describe('behaviour', () => {
  for (const sp of ['chimpanzee', 'gorilla'] as const) {
    it(`${sp}: ten minutes: stays on legal ground, stays together, walks and rests, runs only in short bursts, never above the species' run speed`, () => {
      const g = troop(sp);
      let steps = 0, far = 0, maxSpeed = 0, spreadSum = 0;
      const dt = 0.1;
      for (let t = 0; t < 600; t += dt) {
        g.step(dt, null); steps++;
        const sprd = g.spread(); spreadSum += sprd; if (sprd > 25) far++;
        for (const b of g.brains) { expect(tigerStepOk(saltwick, b.x, b.z)).toBe(true); maxSpeed = Math.max(maxSpeed, b.speed); expect(Number.isFinite(b.x + b.z + b.yaw)).toBe(true); }
      }
      const st = g.brains.reduce((a, b) => ({ walk: a.walk + b.stats.walkSeconds, rest: a.rest + b.stats.restSeconds, run: a.run + b.stats.runSeconds }), { walk: 0, rest: 0, run: 0 });
      const total = 600 * g.brains.length;
      expect(st.walk / total).toBeGreaterThan(0.35); expect(st.walk / total).toBeLessThan(0.75); expect(st.rest / total).toBeGreaterThan(0.2);
      expect(st.run / total).toBeLessThan(0.15);
      expect(maxSpeed).toBeLessThanOrEqual(PRIMATE_TUNING.run[sp][1] + 0.01);
      expect(far / steps).toBeLessThan(0.05);   // together almost all the time
      expect(spreadSum / steps).toBeLessThan(14);
    });
  }
  it('is deterministic: the same seeds give the same routes', () => {
    const a = troop('gorilla'), b = troop('gorilla');
    for (let i = 0; i < 3000; i++) { a.step(0.1, null); b.step(0.1, null); }
    a.brains.forEach((m, i) => { expect(m.x).toBe(b.brains[i]!.x); expect(m.z).toBe(b.brains[i]!.z); });
  });
  it('followers keep behind the leader 3 to 8 m and in a pair never overlap', () => {
    const g = troop('chimpanzee');
    for (const b of g.brains) if (b.leader) { expect(b.slotBack).toBeGreaterThanOrEqual(3); expect(b.slotBack).toBeLessThanOrEqual(8); }
    let minGap = Infinity;
    for (let t = 0; t < 300; t += 0.1) { g.step(0.1, null); for (let i = 0; i < g.brains.length; i++) for (let j = i + 1; j < g.brains.length; j++) minGap = Math.min(minGap, Math.hypot(g.brains[i]!.x - g.brains[j]!.x, g.brains[i]!.z - g.brains[j]!.z)); }
    expect(minGap).toBeGreaterThan(0.9);
  });
  it('the player within 6 m sends an animal running AWAY (a bound), and it never charges or comes closer', () => {
    const terrain = openTerrain(0, 0, 200);
    const b = new PrimateBrain(terrain, 'gorilla', 0, 0, 5, true);
    for (let i = 0; i < 100; i++) b.step(0.1, null);
    const player = { x: b.x - Math.sin(b.yaw) * 4, z: b.z - Math.cos(b.yaw) * 4 };
    let minD = Infinity, ran = false, looked = false;
    for (let i = 0; i < 200; i++) {
      b.step(0.1, player);
      const d = Math.hypot(b.x - player.x, b.z - player.z);
      minD = Math.min(minD, d); if (b.state === 'run') ran = true; if (b.lookAt) looked = true;
      expect(b.speed).toBeLessThanOrEqual(PRIMATE_TUNING.run.gorilla[1] + 0.01);
    }
    expect(ran).toBe(true); expect(looked).toBe(true);
    expect(minD).toBeGreaterThan(3.5);
    expect(Math.hypot(b.x - player.x, b.z - player.z)).toBeGreaterThan(10);
  });
  it('looks toward the player within 12 m and not beyond', () => {
    const b = new PrimateBrain(openTerrain(0, 0, 200), 'chimpanzee', 0, 0, 9);
    b.step(0.1, { x: 0, z: 11 }); expect(b.lookAt).not.toBeNull();
    b.step(0.1, { x: 0, z: 13 }); expect(b.lookAt).toBeNull();
  });
  it('rests in poses: gorillas never beat their chest unless silverbacks; chimpanzees can stand on two legs', () => {
    const terrain = openTerrain(0, 0, 400);
    const seen = { gor: new Set<string>(), chimp: new Set<string>(), gorNon: new Set<string>() };
    for (let k = 0; k < 6; k++) {
      const gs = new PrimateBrain(terrain, 'gorilla', 0, 0, 100 + k, true), gn = new PrimateBrain(terrain, 'gorilla', 0, 0, 200 + k, false), ch = new PrimateBrain(terrain, 'chimpanzee', 0, 0, 300 + k);
      for (let i = 0; i < 6000; i++) { gs.step(0.1, null); gn.step(0.1, null); ch.step(0.1, null); if (gs.state === 'rest') seen.gor.add(gs.pose); if (gn.state === 'rest') seen.gorNon.add(gn.pose); if (ch.state === 'rest') seen.chimp.add(ch.pose); }
    }
    expect(seen.gor.has('beat')).toBe(true); expect(seen.gorNon.has('beat')).toBe(false);
    expect(seen.chimp.has('biped')).toBe(true); expect(seen.gor.has('biped')).toBe(false);
    for (const p of ['sit', 'forage', 'scratch', 'look', 'stand']) expect(seen.chimp.has(p as never), p).toBe(true);
  });
  it('play: a resting follower sometimes runs to a mate and then rests', () => {
    const g = troop('chimpanzee');
    for (let t = 0; t < 1800; t += 0.1) g.step(0.1, null);
    expect(g.brains.reduce((n, b) => n + b.stats.plays, 0)).toBeGreaterThan(0);
  });
});

describe('Lone Palm', () => {
  const palm = ISLANDS.find(i => i.id === 'lone_palm')!;
  it('has both groups on legal ground, and the leaders vary pace and halt', () => {
    expect(primateSlots(palm, 'high').length).toBe(7);
    const slots = primateSlots(palm, 'high'), lead = slots.find(s => s.species === 'chimpanzee')!;
    const b = new PrimateBrain(palm, 'chimpanzee', lead.x, lead.z, 5);
    let lo = 9, hi = 0;
    for (let t = 0; t < 1200; t += 0.1) { b.step(0.1, null); if (b.state === 'walk') { lo = Math.min(lo, b.speed); hi = Math.max(hi, b.speed); } }
    expect(hi - lo).toBeGreaterThan(0.6);
    expect(b.stats.halts + b.stats.rests).toBeGreaterThan(0);
  });
});

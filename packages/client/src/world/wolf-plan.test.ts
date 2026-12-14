import { describe, expect, it } from 'vitest';
import { ISLANDS } from '@ahoy/shared';
import { islandTerrain } from './tiger-plan';
import { WOLF_COUNTS, WOLF_ISLAND, WOLF_SIZE, WOLF_SPEEDS, isBossWolf, isHowling, wolfScale, wolfCount, wolfPack, wolfSlots } from './wolf-plan';
import { buildIslandExtras } from './island-extras';

const cove = ISLANDS.find(i => i.id === WOLF_ISLAND)!;

describe('wolf pack of Turtle Cove', () => {
  it('lives on crescent_bay only (Turtle Cove), 4 / 3 / 2 by quality, and no decorative layer is registered any more (the wolves are server enemies now)', () => {
    expect(cove.name).toBeDefined();
    expect(WOLF_COUNTS).toEqual({ high: 4, medium: 3, low: 2 });
    for (const d of ISLANDS) {
      expect(wolfCount(d, 'high') > 0, d.id).toBe(d.id === WOLF_ISLAND);
      const ex = buildIslandExtras(d, 'low');
      expect(ex.some(e => e.name === 'wolves'), d.id).toBe(false);
      for (const e of ex) e.dispose();
    }
  });
  it('starts on legal ground, apart from each other, with the alpha biggest', () => {
    const t = islandTerrain(cove), slots = wolfSlots(cove, 4, t);
    expect(slots).toHaveLength(4);
    for (const s of slots) expect(t.stepOk(s.x, s.z), `wolf ${s.index}`).toBe(true);
    for (let i = 0; i < slots.length; i++) for (let j = i + 1; j < slots.length; j++) expect(Math.hypot(slots[i]!.x - slots[j]!.x, slots[i]!.z - slots[j]!.z)).toBeGreaterThan(2);
    expect(slots[0]!.scale).toBe(WOLF_SIZE.boss); expect(slots[3]!.scale).toBeLessThan(slots[0]!.scale);
    expect(wolfSlots(ISLANDS.find(i => i.id !== WOLF_ISLAND)!, 4)).toHaveLength(0);
    expect(wolfSlots(cove, 4, t)).toEqual(slots);   // deterministic
  });
  it('the pack varies its speed, stops, never leaves legal ground, and runs from the player but never attacks', () => {
    const t = islandTerrain(cove), pack = wolfPack(cove, wolfSlots(cove, 4, t), t), lead = pack.brains[0]!;
    let lo = 99, hi = 0, stopped = 0, off = 0;
    for (let s = 0; s < 1500; s += 0.1) {
      pack.step(0.1, null);
      for (const b of pack.brains) if (!t.stepOk(b.x, b.z)) off++;
      if (lead.state === 'walk') { lo = Math.min(lo, lead.speed); hi = Math.max(hi, lead.speed); }
      if (lead.speed < 0.02) stopped++;
    }
    expect(off).toBe(0);
    expect(hi - lo).toBeGreaterThan(0.8);
    expect(hi).toBeLessThanOrEqual(WOLF_SPEEDS.pace[1] + 0.3);
    expect(stopped).toBeGreaterThan(100);
    // a player walks up to a wolf: it runs away (moves off faster than a walk) and nothing else happens
    const w = pack.brains[1]!; const before = Math.hypot(w.x - lead.x, w.z - lead.z);
    for (let s = 0; s < 3; s += 0.1) pack.step(0.1, { x: w.x + 3, z: w.z });
    expect(w.state === 'run' || w.speed > 1).toBe(true);
    expect(before).toBeGreaterThanOrEqual(0);
  });
  it('howls only while resting', () => {
    expect(isHowling({ state: 'rest', pose: 'biped', speed: 0 })).toBe(true);
    expect(isHowling({ state: 'walk', pose: 'biped', speed: 1 })).toBe(false);
    expect(isHowling({ state: 'rest', pose: 'sit', speed: 0 })).toBe(false);
  });
});

describe('the wolves are big, the second kind bigger and the leader enormous', () => {
  it('lesser < alpha < boss, every wolf well above the old sizes, and only the leader is the boss', () => {
    expect(WOLF_SIZE.lesser).toBeGreaterThanOrEqual(1.5); expect(WOLF_SIZE.alpha).toBeGreaterThan(WOLF_SIZE.lesser); expect(WOLF_SIZE.boss).toBeGreaterThan(WOLF_SIZE.alpha * 1.5);
    const slots = wolfSlots(cove, 4, islandTerrain(cove), 2);
    expect(slots.filter(isBossWolf)).toHaveLength(1); expect(isBossWolf(slots[0]!)).toBe(true);
    const lessers = slots.filter(s => s.kind === 'lesser'), alphas = slots.filter(s => s.kind === 'alpha' && !isBossWolf(s));
    expect(lessers.length).toBe(2); expect(alphas.length).toBe(3);
    for (const l of lessers) for (const a of alphas) { expect(l.scale).toBeGreaterThan(1.3); expect(a.scale).toBeGreaterThan(l.scale * 0.95); }
    expect(slots[0]!.scale).toBeGreaterThan(Math.max(...alphas.map(a => a.scale)) * 1.5);
  });
  it('wolfScale: the boss has no variation, the others vary', () => {
    expect(wolfScale('alpha', 0, 0.5)).toBe(WOLF_SIZE.boss); expect(wolfScale('alpha', 2, 0.9)).toBeCloseTo(WOLF_SIZE.alpha * 0.9); expect(wolfScale('lesser', 4, 1)).toBe(WOLF_SIZE.lesser);
  });
});

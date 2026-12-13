import { describe, expect, it } from 'vitest';
import { SEIZE, seizeTimeline, type SeizePublic } from '@ahoy/shared';
import { fallTimes, seizeActors } from './seize-choreo';

const S: SeizePublic = { sec: 0, approachSec: 2.5, seed: 0.37, byPlayerId: 'p1', homeShipId: 'h', side: 1, allies: 2, defenders: 3, look: 1 };
const DIMS = { length: 14, halfBeam: 2.25, homeLength: 10, homeHalfBeam: 1.75 };

describe('seize choreography', () => {
  it('is deterministic: the same input gives every client the same fight', () => {
    for (const sec of [0, 1, 3, 5.5, 8, 11, 14]) expect(seizeActors(S, sec, DIMS)).toEqual(seizeActors({ ...S }, sec, DIMS));
  });

  it('boards, fights, wins and returns in order', () => {
    const t = seizeTimeline(S.approachSec);
    const at = (sec: number) => seizeActors(S, sec, DIMS);
    const lead = (sec: number) => at(sec).find(a => a.id === 'lead')!;
    expect(lead(0).mode).toBe('home');
    expect(lead(0).alpha).toBe(0);
    expect(lead(t.approachEnd + 0.4).mode).toBe('leap');
    expect(lead(t.boardEnd + 0.1).mode).toBe('deck');
    // Mid-fight someone is swinging a blade at someone.
    const mid = at(t.boardEnd + 1.0);
    expect(mid.some(a => a.team === 'att' && a.pose === 'attack' && a.foe)).toBe(true);
    expect(mid.some(a => a.team === 'def' && (a.pose === 'attack' || a.pose === 'hurt'))).toBe(true);
    // Every defender is down before the fight ends; the boarders cheer, then cross back and vanish.
    const end = at(t.fightEnd);
    expect(end.filter(a => a.team === 'def').every(a => a.mode === 'down')).toBe(true);
    expect(at(t.fightEnd + 0.5).filter(a => a.team === 'att').every(a => a.pose === 'cheer')).toBe(true);
    const after = at(t.total + 0.5).filter(a => a.team === 'att');
    expect(after).toHaveLength(1 + S.allies);
    expect(after.every(a => a.mode === 'gone' && a.alpha === 0)).toBe(true);
  });

  it('defenders fall one after another inside the fight, and fall smoothly', () => {
    const t = seizeTimeline(S.approachSec);
    const f = fallTimes(S);
    expect(f).toHaveLength(S.defenders);
    for (let i = 1; i < f.length; i++) expect(f[i]).toBeGreaterThan(f[i - 1]);
    expect(f[0]).toBeGreaterThan(t.boardEnd);
    expect(f.at(-1)!).toBeLessThan(t.fightEnd);
    const d0 = (sec: number) => seizeActors(S, sec, DIMS).find(a => a.id === 'd0')!;
    expect(d0(f[0] - 0.3).pose).toBe('hurt');
    expect(d0(f[0] + 0.1).fall).toBeGreaterThan(0);
    expect(d0(f[0] + 0.1).fall).toBeLessThan(1);
    expect(d0(f[0] + 1).fall).toBe(1);
  });

  it('keeps every figure on the deck and moves boarders without teleporting', () => {
    const t = seizeTimeline(S.approachSec);
    let prev = new Map<string, { x: number; z: number }>();
    for (let sec = t.boardEnd; sec < t.victoryEnd; sec += 1 / 60) {
      for (const a of seizeActors(S, sec, DIMS)) {
        if (a.mode !== 'deck' && a.mode !== 'down') continue;
        expect(Math.abs(a.x)).toBeLessThanOrEqual(DIMS.halfBeam + 1e-6);
        expect(Math.abs(a.z)).toBeLessThanOrEqual(DIMS.length / 2);
        const p = prev.get(a.id);
        if (p) expect(Math.hypot(a.x - p.x, a.z - p.z)).toBeLessThan(0.25); // < 15 m/s at 60 fps
      }
      prev = new Map(seizeActors(S, sec, DIMS).map(a => [a.id, { x: a.x, z: a.z }]));
    }
  });

  it('handles a lone boarder against the largest crew, on either side', () => {
    for (const side of [1, -1] as const) {
      const s = { ...S, side, allies: 0, defenders: SEIZE.maxDefenders };
      const t = seizeTimeline(s.approachSec);
      const end = seizeActors(s, t.fightEnd, DIMS);
      expect(end.filter(a => a.team === 'att')).toHaveLength(1);
      expect(end.filter(a => a.team === 'def').every(a => a.mode === 'down')).toBe(true);
      const lead = seizeActors(s, t.boardEnd + 0.1, DIMS).find(a => a.id === 'lead')!;
      expect(Math.sign(lead.x)).toBe(side); // landed on the near rail
    }
  });
});

// Perfect-centre SABOTAGE judging (rules/heist.ts) and the seize sequence / prize maths (rules/seize.ts).
import { describe, expect, it } from 'vitest';
import { HEIST_DIFFICULTY, HEIST_PERFECT, heistIsPerfect, heistMeter, heistPerfectHalf, heistPointer, heistZoneAt } from './heist.js';
import { PRIZE_VALUE, SEIZE, prizeOffer, seizeApproachSec, seizeBerth, seizeGlide, seizeParty, seizeStage, seizeTimeline } from './seize.js';
import type { ShipClassId } from '../types.js';

const CLASSES = Object.keys(HEIST_DIFFICULTY) as ShipClassId[];

/** Time (ms) the needle spends inside the perfect band on one pass through the centre. */
const windowMs = (m: ReturnType<typeof heistMeter>) => (2 * heistPerfectHalf(m)) / (2 / m.periodSec) * 1000;

describe('perfect-centre judging', () => {
  it('is a time window: the easiest meter gives at least two 30 fps frames, the hardest at least one 60 fps frame', () => {
    const easy = heistMeter('light_skiff', 0, 0, 0.5);
    expect(windowMs(easy)).toBeCloseTo(HEIST_PERFECT.windowMs, 5);
    expect(windowMs(easy)).toBeGreaterThan(33);
    // Fastest / narrowest meter the rules can produce (sovereign, 12 guards, full health → 0.9 s period clamp).
    const hard = heistMeter('sovereign', 12, 1, 0.5);
    expect(hard.periodSec).toBeCloseTo(0.9, 5);
    expect(windowMs(hard)).toBeGreaterThan(1000 / 60);
    for (const cls of CLASSES) for (const guards of [0, 4, 12]) {
      const m = heistMeter(cls, guards, 1, 0.3);
      // Always strictly inside the green zone, so a perfect stop is also a green stop.
      expect(heistPerfectHalf(m)).toBeLessThan(m.zoneWidth / 2);
    }
  });

  it('accepts the centre and rejects the rest of the green zone', () => {
    const m = heistMeter('coastal_cutter', 2, 0.8, 0.41);
    const half = heistPerfectHalf(m);
    expect(heistIsPerfect(m, m.zoneCenter)).toBe(true);
    expect(heistIsPerfect(m, m.zoneCenter + half * 0.99)).toBe(true);
    expect(heistIsPerfect(m, m.zoneCenter - half * 1.01)).toBe(false);
    const greenEdge = m.zoneCenter + m.zoneWidth / 2 - 0.001;
    expect(heistZoneAt(m, greenEdge)).toBe('green');
    expect(heistIsPerfect(m, greenEdge)).toBe(false);
  });

  it('is frame-rate independent: sampling every frame at 30 or 144 fps finds a perfect frame on each centre pass', () => {
    const m = heistMeter('light_skiff', 1, 1, 0.77);
    for (const fps of [30, 60, 144]) {
      let hits = 0;
      for (let f = 0; f < fps * m.periodSec * 4; f++) if (heistIsPerfect(m, heistPointer(m, f / fps))) hits++;
      // Four periods = eight passes through the centre.
      expect(hits).toBeGreaterThanOrEqual(8);
    }
  });
});

describe('seize sequence', () => {
  it('runs approach → board → fight → victory → return in order, with a clamped approach', () => {
    expect(seizeApproachSec(0)).toBe(SEIZE.minApproachSec);
    expect(seizeApproachSec(1e6)).toBe(SEIZE.maxApproachSec);
    expect(seizeApproachSec(42)).toBeCloseTo(42 / SEIZE.approachSpeed);
    const a = 3, t = seizeTimeline(a);
    expect(seizeStage(0, a)).toBe('approach');
    expect(seizeStage(t.approachEnd + 0.01, a)).toBe('board');
    expect(seizeStage(t.boardEnd + 0.01, a)).toBe('fight');
    expect(seizeStage(t.fightEnd + 0.01, a)).toBe('victory');
    expect(seizeStage(t.victoryEnd + 0.01, a)).toBe('return');
    expect(seizeStage(t.total, a)).toBe('done');
    expect(t.total).toBeCloseTo(a + SEIZE.boardSec + SEIZE.fightSec + SEIZE.victorySec + SEIZE.returnSec);
  });

  it('berths beside the target on the near side, then glides there smoothly', () => {
    const target = { x: 100, z: 50, heading: 0.7 };
    for (const side of [1, -1] as const) {
      // A home ship off the target's right (side 1) or left (-1).
      const home = { x: target.x + side * Math.cos(0.7) * 30, z: target.z - side * Math.sin(0.7) * 30 };
      const b = seizeBerth(target, home, 9);
      expect(b.side).toBe(side);
      expect(Math.hypot(b.x - target.x, b.z - target.z)).toBeCloseTo(9);
      expect(b.heading).toBe(target.heading);
    }
    const from = { x: 0, z: 0, heading: -2.5 }, berth = { x: 30, z: 40, heading: 2.8 };
    expect(seizeGlide(from, berth, 0)).toMatchObject({ x: 0, z: 0 });
    const end = seizeGlide(from, berth, 1);
    expect(end.x).toBeCloseTo(30); expect(end.z).toBeCloseTo(40); expect(end.heading).toBeCloseTo(2.8);
    // No jumps along the way (heading turns the short way round: -2.5 → 2.8 crosses ±π).
    let prev = seizeGlide(from, berth, 0);
    for (let i = 1; i <= 100; i++) {
      const p = seizeGlide(from, berth, i / 100);
      expect(Math.hypot(p.x - prev.x, p.z - prev.z)).toBeLessThan(1.2);
      expect(Math.abs(Math.atan2(Math.sin(p.heading - prev.heading), Math.cos(p.heading - prev.heading)))).toBeLessThan(0.1);
      prev = p;
    }
  });

  it('sizes the boarding party and the enemy crew within limits', () => {
    expect(seizeParty(0, 'light_skiff', 0)).toEqual({ allies: 0, defenders: 2 });
    expect(seizeParty(9, 'coastal_cutter', 0)).toEqual({ allies: SEIZE.maxAllies, defenders: 3 });
    expect(seizeParty(2, 'sovereign', 30).defenders).toBe(SEIZE.maxDefenders);
  });
});

describe('prize offers', () => {
  it('stay inside 250..600 and inside each class range, grow with the class, and vary with the roll', () => {
    let prevLo = 0;
    for (const cls of CLASSES) {
      const [lo, hi] = PRIZE_VALUE[cls];
      expect(lo).toBeGreaterThanOrEqual(250); expect(hi).toBeLessThanOrEqual(600); expect(lo).toBeGreaterThanOrEqual(prevLo);
      prevLo = lo;
      expect(prizeOffer(cls, 0)).toBe(lo);
      expect(prizeOffer(cls, 0.9999999)).toBe(hi);
      const seen = new Set<number>();
      for (let i = 0; i < 50; i++) {
        const v = prizeOffer(cls, i / 50);
        expect(Number.isInteger(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(lo); expect(v).toBeLessThanOrEqual(hi);
        seen.add(v);
      }
      expect(seen.size).toBeGreaterThan(20);
    }
    expect(prizeOffer('storm_brig', NaN)).toBe(PRIZE_VALUE.storm_brig[0]);
  });
});

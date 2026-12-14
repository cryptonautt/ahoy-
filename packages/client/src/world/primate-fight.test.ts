import { describe, expect, it } from 'vitest';
import { ENEMIES } from '@ahoy/shared';
import { CURL, DEATH, armKeys, attackDuration, attackFx, attackPhase, chargeEndAt, chargeRunning, deathOpacity, gripAt, leapHop, newFx, poundImpactAt, slumpAmount, slumpFx, type AttackTimes } from './primate-fight';

const T: AttackTimes = { windup: 0.7, active: 0.25, recover: 1.1 };   // the chimp's grab
const G: AttackTimes = { windup: 0.9, active: 0.25, recover: 1.2 };
const P: AttackTimes = { windup: 1.1, active: 0.25, recover: 1.4 };
const L: AttackTimes = { windup: 0.8, active: 0.38, recover: 1.3 };   // the chimp's leap
const C: AttackTimes = { windup: 1.25, active: 0.65, recover: 1.6 };  // the gorilla's charge

describe('attack phases', () => {
  it('windup, strike, recover, done follow the server timings', () => {
    expect(attackPhase(0, T)).toBe('windup'); expect(attackPhase(0.69, T)).toBe('windup');
    expect(attackPhase(0.7, T)).toBe('strike'); expect(attackPhase(0.94, T)).toBe('strike');
    expect(attackPhase(0.95, T)).toBe('recover'); expect(attackPhase(2.04, T)).toBe('recover');
    expect(attackPhase(2.05, T)).toBe('done');
    expect(attackDuration(T)).toBeCloseTo(2.05);
    expect(attackFx('grab', 'chimp', 2.06, T, 0)).toBeNull();
  });
  it('the numbers match the archetypes (nothing hard-coded against the server)', () => {
    const g = ENEMIES.chimp.attacks.find(a => a.id === 'grab')!;
    expect([g.windupSec, g.activeSec, g.recoverSec]).toEqual([T.windup, T.active, T.recover]);
    const gg = ENEMIES.gorilla.attacks.find(a => a.id === 'grab')!, pp = ENEMIES.gorilla.attacks.find(a => a.id === 'pound')!;
    expect([gg.windupSec, gg.activeSec, gg.recoverSec]).toEqual([G.windup, G.active, G.recover]);
    expect([pp.windupSec, pp.activeSec, pp.recoverSec]).toEqual([P.windup, P.active, P.recover]);
  });
});

describe('the chimp grab', () => {
  it('only the chosen arm moves: it rears back and up in the windup, the body leans back, the head is thrown up', () => {
    const rest = attackFx('grab', 'chimp', 0, T, 1)!;
    const wind = attackFx('grab', 'chimp', T.windup, T, 1)!;
    expect(rest.arms[1].w).toBe(0);
    expect(wind.arms[1].w).toBe(1); expect(wind.arms[0].w).toBe(0);
    expect(wind.arms[1].z).toBeLessThan(0);          // drawn back
    expect(wind.arms[1].y).toBeGreaterThan(0);        // and up, off the ground
    expect(wind.lean).toBeLessThan(-0.15); expect(wind.head).toBeLessThan(-0.2);
  });
  it('the arm lunges forward at the strike; the hand is open wide at first and then closes into a grip', () => {
    const wind = attackFx('grab', 'chimp', T.windup, T, 0)!.arms[0].z;
    const mid = attackFx('grab', 'chimp', T.windup + T.active * 0.5, T, 0)!;
    const end = attackFx('grab', 'chimp', T.windup + T.active, T, 0)!;
    expect(end.arms[0].z).toBeGreaterThan(1.2); expect(end.arms[0].z).toBeGreaterThan(wind + 1.5);
    expect(mid.arms[0].curl).toBeLessThan(0.3);                       // open wide
    expect(end.arms[0].curl).toBeCloseTo(CURL.grip, 1);               // closed
    expect(end.head).toBeGreaterThan(0.25); expect(end.lean).toBeGreaterThan(0.2);   // the head thrusts, the body lunges
    expect(gripAt('grab', 'chimp', T.windup + 0.01, T)).toBeLessThan(0.2);
    expect(gripAt('grab', 'chimp', T.windup + T.active, T)).toBeGreaterThan(0.95);
  });
  it('it pulls the grip toward the chest (the arm comes back, the grip holds), then lets go', () => {
    const t0 = T.windup + T.active, hold = attackFx('grab', 'chimp', t0 + T.recover * 0.5, T, 0)!, end = attackFx('grab', 'chimp', t0 + T.recover * 0.99, T, 0)!;
    expect(hold.arms[0].z).toBeLessThan(0.6); expect(hold.arms[0].curl).toBeGreaterThan(1.5);
    expect(end.arms[0].w).toBeLessThan(0.1);
  });
  it('the shriek: the head shakes sideways during the windup only', () => {
    const ys = [0.35, 0.37, 0.39, 0.41, 0.43, 0.45].map(t => attackFx('grab', 'chimp', t, T, 0)!.headYaw);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(0.05);
    expect(attackFx('grab', 'gorilla', 0.4, G, 0)!.headYaw).toBe(0);
  });
});

describe('the gorilla grab and the pound', () => {
  it('a gorilla uses both arms, leans back harder, clutches, then shoves past the clutch', () => {
    const wind = attackFx('grab', 'gorilla', G.windup, G, 0)!, strike = attackFx('grab', 'gorilla', G.windup + G.active, G, 0)!;
    expect(wind.arms[0].w).toBe(1); expect(wind.arms[1].w).toBe(1);
    expect(wind.arms[0].x).toBeGreaterThan(0); expect(wind.arms[1].x).toBeLessThan(0);   // mirrored
    expect(wind.lean).toBeLessThan(attackFx('grab', 'chimp', T.windup, T, 0)!.lean);
    expect(strike.arms[0].curl).toBeCloseTo(CURL.grip, 1); expect(strike.arms[1].curl).toBeCloseTo(CURL.grip, 1);
    const shove = attackFx('grab', 'gorilla', G.windup + G.active + G.recover * 0.3, G, 0)!;
    expect(shove.arms[0].z).toBeGreaterThan(strike.arms[0].z);
    expect(shove.lean).toBeGreaterThan(strike.lean);
  });
  it('the pound rears up (biped) with both fists overhead, then slams them down; the impact is at the end of the windup', () => {
    const top = attackFx('pound', 'gorilla', P.windup, P, 0)!, slam = attackFx('pound', 'gorilla', P.windup + P.active, P, 0)!;
    expect(top.biped).toBe(true);
    expect(top.arms[0].y).toBeGreaterThan(0.8); expect(top.arms[1].y).toBeGreaterThan(0.8);
    expect(top.arms[0].curl).toBeCloseTo(CURL.grip, 1);
    expect(slam.arms[0].y).toBeLessThan(-0.8); expect(slam.arms[1].y).toBeLessThan(-0.8);
    expect(poundImpactAt(P)).toBeCloseTo(1.35);
    expect(attackFx('pound', 'gorilla', P.windup + P.active + P.recover * 0.9, P, 0)!.biped).toBe(false);
  });
  it('every arm key stays inside reach of a plausible arm (|offset| < 2 arm lengths)', () => {
    for (const [k, sp, t] of [['grab', 'chimp', T], ['grab', 'gorilla', G], ['pound', 'gorilla', P]] as const) for (const sg of [1, -1]) for (const key of armKeys(k, sp, t, sg)) expect(Math.hypot(key.x, key.y, key.z)).toBeLessThan(2);
  });
});

describe('the chimp leap', () => {
  it('crouches low in the windup, is thrown forward in flight and clutches on landing', () => {
    const crouch = attackFx('leap', 'chimp', L.windup, L, 0)!, flight = attackFx('leap', 'chimp', L.windup + L.active * 0.35, L, 0)!, land = attackFx('leap', 'chimp', L.windup + L.active, L, 0)!;
    expect(crouch.lean).toBeGreaterThan(0.3); expect(crouch.arms[0].z).toBeLessThan(0);             // coiled back
    expect(flight.arms[0].z).toBeGreaterThan(1); expect(flight.arms[1].z).toBeGreaterThan(1); expect(flight.lean).toBeLessThan(0);  // thrown wide, chest up
    expect(land.arms[0].curl).toBeCloseTo(CURL.grip, 1);
    expect(attackFx('leap', 'chimp', attackDuration(L), L, 0)).toBeNull();
  });
  it('uses both arms', () => { const f = attackFx('leap', 'chimp', L.windup * 0.5, L, 0)!; expect(f.arms[0].w).toBe(1); expect(f.arms[1].w).toBe(1); });
  it('flies in an arc: on the ground before and after the strike, highest half way, never negative', () => {
    expect(leapHop(0, L)).toBe(0); expect(leapHop(L.windup, L)).toBe(0); expect(leapHop(L.windup + L.active, L)).toBe(0); expect(leapHop(5, L)).toBe(0);
    expect(leapHop(L.windup + L.active / 2, L, 1.3)).toBeCloseTo(1.3, 5);
    for (let t = 0; t < 2; t += 0.01) expect(leapHop(t, L)).toBeGreaterThanOrEqual(0);
    expect(leapHop(L.windup + L.active * 0.25, L)).toBeCloseTo(leapHop(L.windup + L.active * 0.75, L), 6);   // symmetric
  });
});

describe('the gorilla charge', () => {
  it('rears up for the whole drum roll, then drops onto its knuckles head-down', () => {
    expect(attackFx('charge', 'gorilla', C.windup * 0.5, C, 0)!.biped).toBe(true);
    const run = attackFx('charge', 'gorilla', C.windup + C.active, C, 0)!;
    expect(run.biped).toBe(false); expect(run.lean).toBeGreaterThan(0.5); expect(run.head).toBeGreaterThan(0.5);
    expect(run.arms[0].y).toBeLessThan(-0.8); expect(run.arms[1].y).toBeLessThan(-0.8);
  });
  it('drums the chest with alternating fists: the arms are at the chest at different moments', () => {
    const chest = (sd: 0 | 1, t: number) => attackFx('charge', 'gorilla', t, C, 0)!.arms[sd].y;
    // left fist lands at .25 of the windup (up/overhead at ~.18), right at .4: at .25 the left is down on the chest and the right still raised.
    expect(chest(0, C.windup * 0.25)).toBeLessThan(chest(1, C.windup * 0.25));
    expect(chest(1, C.windup * 0.4)).toBeLessThan(chest(0, C.windup * 0.4));
  });
  it('the stampede runs exactly through the strike; the slam to a halt is at its end', () => {
    expect(chargeRunning(C.windup - 0.01, C)).toBe(false); expect(chargeRunning(C.windup, C)).toBe(true); expect(chargeRunning(C.windup + C.active, C)).toBe(false);
    expect(chargeEndAt(C)).toBeCloseTo(1.9);
  });
  it('heaves for a long recovery (the punish window) before the arms come back', () => {
    const heave = attackFx('charge', 'gorilla', C.windup + C.active + C.recover * 0.7, C, 0)!;
    expect(heave.lean).toBeGreaterThan(0.15); expect(attackFx('charge', 'gorilla', attackDuration(C) - 0.001, C, 0)!.lean).toBeLessThan(0.05);
  });
  it('keeps every key inside reach, for all four attacks', () => {
    for (const [k, sp, t] of [['leap', 'chimp', L], ['charge', 'gorilla', C]] as const) for (const sg of [1, -1]) {
      const ks = armKeys(k, sp, t, sg);
      for (const key of ks) expect(Math.hypot(key.x, key.y, key.z)).toBeLessThan(2);
      for (let i = 1; i < ks.length; i++) expect(ks[i]!.t).toBeGreaterThanOrEqual(ks[i - 1]!.t);   // keys are in time order
    }
  });
});

describe('the server numbers match the animation', () => {
  it('the leap and the charge exist on the archetypes the figure expects', () => {
    expect(ENEMIES.chimp!.attacks.find(a => a.id === 'leap')).toMatchObject({ windupSec: L.windup, activeSec: L.active, recoverSec: L.recover });
    for (const id of ['gorilla', 'silverback'] as const) expect(ENEMIES[id]!.attacks.find(a => a.id === 'charge')).toMatchObject({ windupSec: C.windup, activeSec: C.active, recoverSec: C.recover });
  });
});

describe('death', () => {
  it('slumps forward with the arms trailing behind, holds, then fades', () => {
    expect(slumpAmount(0)).toBe(0); expect(slumpAmount(DEATH.slump)).toBe(1);
    const s = slumpFx(DEATH.slump, newFx());
    expect(s.lean).toBeGreaterThan(0.4); expect(s.head).toBeGreaterThan(0.6);
    expect(s.arms[0].z).toBeLessThan(0); expect(s.arms[0].y).toBeLessThan(-0.9); expect(s.arms[0].w).toBe(1);
    expect(deathOpacity(DEATH.slump + DEATH.hold - 0.01)).toBe(1);
    expect(deathOpacity(DEATH.slump + DEATH.hold + DEATH.fade / 2)).toBeCloseTo(0.5, 1);
    expect(deathOpacity(DEATH.slump + DEATH.hold + DEATH.fade)).toBe(0);
  });
});

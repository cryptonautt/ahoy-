// v4 ship mechanics (docs/TASKS-v4-ships.md): hull-local coordinates, hole placement, listing, torn-sail speed, spots.
import { describe, expect, it } from 'vitest';
import * as r from './index.js';
import { HOLE_PLACEMENT, LIST, SAIL_DAMAGE, SAIL_SPEED_FACTOR, SHIP_CLASSES, STATION_SPOTS } from '../balance.js';
import { SHIP_CLASS_ORDER, STATIONS, type Hole } from '../types.js';

const HEADINGS = [0, Math.PI / 2, Math.PI, -Math.PI / 2, 0.73, -2.4];

describe('shipLocal', () => {
  it.each(HEADINGS)('maps forward / port / starboard world offsets at heading %s', h => {
    const f = r.forwardVec(h), p = r.portVec(h), s = r.starboardVec(h);
    const sx = 12, sz = -7;
    const fwd = r.shipLocal(sx + f.x * 5, sz + f.z * 5, sx, sz, h);
    expect(fwd.along).toBeCloseTo(5); expect(fwd.port).toBeCloseTo(0);
    const port = r.shipLocal(sx + p.x * 3, sz + p.z * 3, sx, sz, h);
    expect(port.along).toBeCloseTo(0); expect(port.port).toBeCloseTo(3);
    const stbd = r.shipLocal(sx + s.x * 2 - f.x * 4, sz + s.z * 2 - f.z * 4, sx, sz, h);
    expect(stbd.along).toBeCloseTo(-4); expect(stbd.port).toBeCloseTo(-2);
  });
  it('is the origin at the ship centre', () => {
    expect(r.shipLocal(3, 4, 3, 4, 1.1)).toEqual({ along: 0, port: 0 });
  });
});

describe('holeFromImpact', () => {
  const length = 20, fb = r.hullFreeboard(length);
  it.each(HEADINGS)('picks port vs starboard by the impact side at heading %s', h => {
    const ship = { x: 50, z: 50, heading: h, length };
    const p = r.portVec(h), s = r.starboardVec(h);
    expect(r.holeFromImpact(50 + p.x * 2, 50 + p.z * 2, fb / 2, ship, fb, 0.9).side).toBe('port');
    expect(r.holeFromImpact(50 + s.x * 2, 50 + s.z * 2, fb / 2, ship, fb, 0.1).side).toBe('starboard');
  });
  it('uses rand01 only when the impact is exactly on the keel line', () => {
    const ship = { x: 0, z: 0, heading: 0, length };
    expect(r.holeFromImpact(0, 3, 1, ship, fb, 0.2).side).toBe('port');
    expect(r.holeFromImpact(0, 3, 1, ship, fb, 0.7).side).toBe('starboard');
  });
  it('maps along to a fraction of the length and clamps it off the hull ends', () => {
    const ship = { x: 0, z: 0, heading: 0, length }; // forward = +z, port = +x
    expect(r.holeFromImpact(1, 5, 1, ship, fb, 0).along).toBeCloseTo(5 / length);
    expect(r.holeFromImpact(1, -4, 1, ship, fb, 0).along).toBeCloseTo(-4 / length);
    const lim = 0.5 - HOLE_PLACEMENT.endMargin;
    expect(r.holeFromImpact(1, 100, 1, ship, fb, 0).along).toBeCloseTo(lim);
    expect(r.holeFromImpact(1, -100, 1, ship, fb, 0).along).toBeCloseTo(-lim);
  });
  it('maps ball height to a fraction of the freeboard, clamped to HOLE_PLACEMENT', () => {
    const ship = { x: 0, z: 0, heading: 0, length };
    expect(r.holeFromImpact(1, 0, fb * 0.4, ship, fb, 0).height).toBeCloseTo(0.4);
    expect(r.holeFromImpact(1, 0, 0, ship, fb, 0).height).toBe(HOLE_PLACEMENT.heightMin);
    expect(r.holeFromImpact(1, 0, fb * 3, ship, fb, 0).height).toBe(HOLE_PLACEMENT.heightMax);
    expect(r.holeFromImpact(1, 0, 1, ship, 0, 0).height).toBe(0.5); // degenerate freeboard
  });
  it('returns only placement fields', () => {
    expect(Object.keys(r.holeFromImpact(1, 0, 1, { x: 0, z: 0, heading: 0, length }, fb, 0)).sort()).toEqual(['along', 'height', 'side']);
  });
});

describe('listAngle', () => {
  const hole = (side: Hole['side'], severity: number) => ({ side, severity });
  it('is zero without holes or without water', () => {
    expect(r.listAngle([], 0.8)).toBe(0);
    expect(r.listAngle([hole('port', 0.5)], 0)).toBe(0);
    expect(r.listAngle([hole('port', 0), hole('starboard', 0)], 1)).toBe(0);
  });
  it('is zero when port and starboard severity balance', () => {
    expect(r.listAngle([hole('port', 0.4), hole('starboard', 0.4)], 1)).toBeCloseTo(0);
  });
  it('is positive toward port and negative toward starboard', () => {
    expect(r.listAngle([hole('port', 0.5)], 0.5)).toBeGreaterThan(0);
    expect(r.listAngle([hole('starboard', 0.5)], 0.5)).toBeLessThan(0);
    expect(r.listAngle([hole('port', 0.5)], 0.5)).toBeCloseTo(-r.listAngle([hole('starboard', 0.5)], 0.5));
  });
  it('scales with water level and the severity imbalance, capped at LIST.maxRad', () => {
    expect(r.listAngle([hole('port', 1)], 1)).toBeCloseTo(LIST.maxRad);
    expect(r.listAngle([hole('port', 1)], 0.5)).toBeCloseTo(LIST.maxRad / 2);
    expect(r.listAngle([hole('port', 0.3), hole('starboard', 0.1)], 1)).toBeCloseTo(LIST.maxRad * 0.5);
    expect(r.listAngle([hole('starboard', 1)], 3)).toBeCloseTo(-LIST.maxRad); // water clamps at 1
    expect(r.listAngle([hole('port', 1)], -1)).toBeCloseTo(0);
  });
});

describe('effectiveMaxSpeed with sailDamage', () => {
  const base = { shipClass: 'storm_brig' as const, faction: 'saltborn' as const, sail: 3 as const, waterLevel: 0, hullFrac: 1, hunger: 0 };
  const full = SHIP_CLASSES.storm_brig.maxSpeed * r.factionMods('saltborn').speed * SAIL_SPEED_FACTOR[3];
  it('defaults to undamaged sails and is linear down to speedAtFull', () => {
    expect(r.effectiveMaxSpeed(base)).toBeCloseTo(full);
    expect(r.effectiveMaxSpeed({ ...base, sailDamage: 0 })).toBeCloseTo(full);
    expect(r.effectiveMaxSpeed({ ...base, sailDamage: 1 })).toBeCloseTo(full * SAIL_DAMAGE.speedAtFull);
    expect(r.effectiveMaxSpeed({ ...base, sailDamage: 0.5 })).toBeCloseTo(full * (1 + SAIL_DAMAGE.speedAtFull) / 2);
  });
  it('clamps sailDamage to 0..1 and composes with flooding', () => {
    expect(r.effectiveMaxSpeed({ ...base, sailDamage: 4 })).toBeCloseTo(full * SAIL_DAMAGE.speedAtFull);
    expect(r.effectiveMaxSpeed({ ...base, sailDamage: -1 })).toBeCloseTo(full);
    const flooded = r.effectiveMaxSpeed({ ...base, waterLevel: 0.5 });
    expect(r.effectiveMaxSpeed({ ...base, waterLevel: 0.5, sailDamage: 1 })).toBeCloseTo(flooded * SAIL_DAMAGE.speedAtFull);
  });
  it('is zero with furled sails regardless of damage', () => {
    expect(r.effectiveMaxSpeed({ ...base, sail: 0, sailDamage: 0.7 })).toBe(0);
  });
});

describe('stationSpots', () => {
  it('reads STATION_SPOTS for every class and station', () => {
    for (const c of SHIP_CLASS_ORDER) for (const st of STATIONS) expect(r.stationSpots(c, st)).toBe(STATION_SPOTS[c][st]);
  });
  it('keeps fishing spots equal to fishersAllowed, one helm, and grows with the tier', () => {
    for (const c of SHIP_CLASS_ORDER) {
      expect(r.stationSpots(c, 'fishing')).toBe(SHIP_CLASSES[c].fishersAllowed);
      expect(r.stationSpots(c, 'helm')).toBe(1);
    }
    for (let i = 1; i < SHIP_CLASS_ORDER.length; i++) for (const st of STATIONS) {
      expect(r.stationSpots(SHIP_CLASS_ORDER[i], st)).toBeGreaterThanOrEqual(r.stationSpots(SHIP_CLASS_ORDER[i - 1], st));
    }
  });
  it('always leaves a non-helm spot for every possible human crew member', () => {
    for (const c of SHIP_CLASS_ORDER) {
      const nonHelm = STATIONS.filter(s => s !== 'helm').reduce((a, s) => a + r.stationSpots(c, s), 0);
      expect(nonHelm).toBeGreaterThanOrEqual(SHIP_CLASSES[c].crewCapacity);
    }
  });
});

describe('hullFreeboard', () => {
  it('grows with hull length', () => {
    expect(r.hullFreeboard(10)).toBeCloseTo(0.75 + 0.45);
    expect(r.hullFreeboard(38)).toBeGreaterThan(r.hullFreeboard(10));
  });
});

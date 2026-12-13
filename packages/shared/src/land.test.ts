import { describe, expect, it } from 'vitest';
import { ISLANDS, landAt, seabedDepth } from './islands.js';
import { LAND, LandOverlay, canReboard, controlModeOf, findLanding, footStateOf, standable, type ShipPose } from './land.js';
import { parseLandMessage } from './land-protocol.js';

/** A water point `gap` metres outside the shoreline of an island, along `angle`. */
function offshore(i: number, angle: number, gap: number): { x: number; z: number } {
  const d = ISLANDS[i];
  let r = 0;
  while (landAt(d.x + Math.sin(angle) * r, d.z + Math.cos(angle) * r) || r < 5) r += 0.5;
  r += gap;
  return { x: d.x + Math.sin(angle) * r, z: d.z + Math.cos(angle) * r };
}
const pose = (p: { x: number; z: number }, o: Partial<ShipPose> = {}): ShipPose => ({ ...p, heading: 0, speed: 0, shipClass: 'light_skiff', ...o });

describe('footStateOf', () => {
  it('derives every state from the snapshot slice', () => {
    expect(footStateOf(null)).toBe('sailing');
    expect(footStateOf({ swimmer: null })).toBe('sailing');
    expect(footStateOf({ swimmer: null, ship: { docked: { moored: true } } })).toBe('moored');
    expect(footStateOf({ swimmer: { phase: 'swimming', hp: 20 } })).toBe('swimming');
    expect(footStateOf({ swimmer: { phase: 'swimming', hp: 20, depth: 3 } })).toBe('diving');
    expect(footStateOf({ swimmer: { phase: 'swimming', hp: 20, ashore: true } })).toBe('on_foot');
    expect(footStateOf({ swimmer: { phase: 'climbing', hp: 20 } })).toBe('climbing');
    expect(footStateOf({ swimmer: { phase: 'swimming', hp: 0 } })).toBe('dead');
  });
  it('maps states to a single control scheme', () => {
    expect(controlModeOf('sailing')).toBe('ship');
    expect(controlModeOf('on_foot')).toBe('walk');
    expect(controlModeOf('diving')).toBe('swim');
    expect(controlModeOf('dead')).toBe('none');
  });
});

describe('findLanding', () => {
  it('lands a slow ship near a shore on a standable spot', () => {
    let found = 0;
    for (let i = 0; i < ISLANDS.length; i++) for (const a of [0.3, 1.7, 3.1, 4.6]) {
      const r = findLanding(pose(offshore(i, a, 8)));
      if (r.ok) {
        found++;
        expect(standable(r.x, r.z).ok).toBe(true);
        expect(r.islandId).toBe(ISLANDS[i].id);
      }
    }
    expect(found).toBeGreaterThan(0);
  });
  it('is deterministic', () => {
    const p = pose(offshore(0, 1.7, 8));
    expect(findLanding(p)).toEqual(findLanding(p));
  });
  it('rejects a fast ship with a reason', () => {
    const r = findLanding(pose(offshore(0, 1.7, 8), { speed: LAND.maxShipSpeed + 1 }));
    expect(r).toEqual({ ok: false, reason: expect.stringMatching(/Slow the ship/) });
  });
  it('rejects a sinking ship', () => {
    expect(findLanding(pose(offshore(0, 1.7, 8), { sinking: true })).ok).toBe(false);
  });
  it('rejects deep open water', () => {
    const far = { x: ISLANDS[0].x + 1500, z: ISLANDS[0].z + 1500 };
    expect(seabedDepth(far.x, far.z)).toBeGreaterThan(3);
    expect(findLanding(pose(far))).toMatchObject({ ok: false });
  });
  it('never lands inside deep water or beyond reach', () => {
    const p = pose(offshore(0, 1.7, 8));
    const r = findLanding(p);
    if (r.ok) expect(Math.hypot(r.x - p.x, r.z - p.z)).toBeLessThanOrEqual(LAND.reach);
  });
});

describe('canReboard', () => {
  it('allows near the hull, refuses far away or when sinking', () => {
    const s = pose({ x: 0, z: 0 });
    expect(canReboard(s, 3, 0).ok).toBe(true);
    expect(canReboard(s, 40, 0).ok).toBe(false);
    expect(canReboard({ ...s, sinking: true }, 3, 0).ok).toBe(false);
  });
});

describe('LandOverlay', () => {
  it('allows one transition at a time and clears on confirmation', () => {
    const o = new LandOverlay();
    expect(o.begin('disembarking', 0)).toBe(true);
    expect(o.begin('reboarding', 0.1)).toBe(false);
    expect(o.inputAllowed('sailing')).toBe(false);
    o.update(0.5, 'on_foot');
    expect(o.transition).toBeNull();
    expect(o.inputAllowed('on_foot')).toBe(true);
  });
  it('times out a transition the server never confirms', () => {
    const o = new LandOverlay();
    o.begin('reboarding', 10);
    o.update(10 + LAND.pendingSec + 0.1, 'on_foot');
    expect(o.transition).toBeNull();
  });
  it('fail() unblocks; modals block input; reset clears all', () => {
    const o = new LandOverlay();
    o.begin('disembarking', 0); o.fail();
    expect(o.transition).toBeNull();
    o.openModal('dialogue');
    expect(o.inputAllowed('on_foot')).toBe(false);
    o.closeModal('dialogue');
    expect(o.inputAllowed('on_foot')).toBe(true);
    o.openModal('merchant'); o.begin('reboarding', 0); o.reset();
    expect(o.modalOpen).toBe(false); expect(o.transition).toBeNull();
  });
  it('dead players get no input', () => { expect(new LandOverlay().inputAllowed('dead')).toBe(false); });
});

describe('parseLandMessage', () => {
  it('accepts valid and rejects junk', () => {
    expect(parseLandMessage({ t: 'disembark' })).toEqual({ t: 'disembark' });
    expect(parseLandMessage({ t: 'sprint', on: true })).toEqual({ t: 'sprint', on: true });
    expect(parseLandMessage({ t: 'sprint', on: 'yes' })).toBeNull();
    expect(parseLandMessage({ t: 'x' })).toBeNull();
    expect(parseLandMessage(null)).toBeNull();
  });
});

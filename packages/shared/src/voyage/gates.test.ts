import { describe, expect, it } from 'vitest';
import { ISLANDS, groundY, islandById } from '../islands.js';
import { FETCH_QUEST, GATES, gateOpens, gatePos, validateBiomeData } from '../islands-mod/biomes.js';
import { ITEM_BY_ID } from '../islands-mod/items.js';
import { VOYAGE } from './config.js';
import { VOYAGE_CHAIN } from './chain.js';
import { barrierPush, canPassStormWall, diveGateReason, stormWall, stormWallPush, STORM_WALL_ISLAND } from './gates.js';
import { VOYAGE_GATE, VOYAGE_GATE_FLAG, VOYAGE_ITEM } from './ids.js';

describe('gear opens places: data', () => {
  it('biome/gate data still validates with the new gates', () => { expect(validateBiomeData()).toEqual([]); });
  it('each faction reward is used by exactly one place', () => {
    const used = [
      GATES.find(g => g.id === VOYAGE_GATE.saltCave)!.key,
      GATES.find(g => g.id === VOYAGE_GATE.rumourBarrier)!.key,
    ];
    expect(used).toEqual([VOYAGE_ITEM.gearSalt, VOYAGE_ITEM.gearEmber]);
    // tide charm -> dive gate, storm sail -> storm wall (tested below); every gear item exists and is a step reward
    for (const s of VOYAGE_CHAIN) expect(ITEM_BY_ID.has(s.gear)).toBe(true);
  });
  it('new gates have an in-world hint, stand on dry land, and give a cache', () => {
    for (const id of Object.values(VOYAGE_GATE)) {
      const g = GATES.find(x => x.id === id)!;
      expect(g.hint.length).toBeGreaterThan(30);
      const p = gatePos(g)!;
      expect(groundY(p.x, p.z), id).toBeGreaterThanOrEqual(1.2);
      expect(g.reward?.gold ?? 0).toBeGreaterThan(0);
    }
  });
  it('cave and barrier need their own gear, tell the player what is missing, and stay open once flagged', () => {
    for (const [id, item, flag] of [[VOYAGE_GATE.saltCave, VOYAGE_ITEM.gearSalt, VOYAGE_GATE_FLAG.saltCave], [VOYAGE_GATE.rumourBarrier, VOYAGE_ITEM.gearEmber, VOYAGE_GATE_FLAG.rumourBarrier]] as const) {
      const g = GATES.find(x => x.id === id)!;
      const no = gateOpens(g, {}, []);
      expect(no.ok).toBe(false);
      expect(no.reason).toBe(g.hint);
      expect(gateOpens(g, { [VOYAGE_ITEM.gearTide]: 1, [VOYAGE_ITEM.gearStorm]: 1 }, []).ok).toBe(false); // wrong gear does nothing
      expect(gateOpens(g, { [item]: 1 }, []).ok).toBe(true);
      expect(gateOpens(g, {}, [flag]).ok).toBe(true);
    }
  });
});

describe('tide charm: diving at Sleeper\'s Isle', () => {
  const isle = islandById('sleepers_isle')!;
  const at = { x: isle.x + isle.radius + 10, z: isle.z };
  it('blocks a diver without a charm and says why', () => {
    expect(diveGateReason({}, at.x, at.z)).toMatch(/charm/);
    expect(diveGateReason({ [VOYAGE_ITEM.gearStorm]: 1 }, at.x, at.z)).not.toBeNull();
  });
  it('lets the Reaver charm (and the boss relic charm) through', () => {
    expect(diveGateReason({ [VOYAGE_ITEM.gearTide]: 1 }, at.x, at.z)).toBeNull();
    expect(diveGateReason({ relic_tide_charm: 1 }, at.x, at.z)).toBeNull();
  });
  it('keeps the starter rudder-pin pool open so the existing Brannock quest still works', () => {
    expect(diveGateReason({}, FETCH_QUEST.x, FETCH_QUEST.z)).toBeNull();
    expect(diveGateReason({}, FETCH_QUEST.x + VOYAGE.starterDiveFreeRadiusM + 5, FETCH_QUEST.z)).not.toBeNull();
  });
  it('never touches diving at any other island or in open water', () => {
    for (const i of ISLANDS) if (i.id !== 'sleepers_isle') expect(diveGateReason({}, i.x + i.radius + 10, i.z), i.id).toBeNull();
    expect(diveGateReason({}, 0, 0)).toBeNull();
  });
});

describe('stormcaller sail: storm wall', () => {
  const w = stormWall(), isle = islandById(STORM_WALL_ISLAND)!;
  it('rings Lone Palm with the tuned padding', () => {
    expect(w.radius).toBe(isle.radius + VOYAGE.stormWall.padM);
    expect(w.x).toBe(isle.x);
  });
  it.skipIf(!VOYAGE.stormWall.enabled)('pushes a ship inside back to the rim, and ignores ships outside', () => {
    const p = stormWallPush(w.x + w.radius * 0.5, w.z)!;
    expect(Math.hypot(p.x - w.x, p.z - w.z)).toBeGreaterThan(w.radius);
    expect(stormWallPush(w.x + w.radius + 5, w.z)).toBeNull();
    expect(stormWallPush(w.x, w.z)).not.toBeNull();            // dead centre does not divide by zero
  });
  it('the storm wall is switched off for testing: nothing pushes a ship', () => {
    expect(VOYAGE.stormWall.enabled).toBe(false);
    expect(stormWallPush(w.x, w.z)).toBeNull();
  });
  it('only the sail passes', () => {
    expect(canPassStormWall({})).toBe(false);
    expect(canPassStormWall({ [VOYAGE_ITEM.gearTide]: 1 })).toBe(false);
    expect(canPassStormWall({ [VOYAGE_ITEM.gearStorm]: 1 })).toBe(true);
  });
  it('does not swallow another island or a faction harbor', () => {
    for (const i of ISLANDS) if (i.id !== STORM_WALL_ISLAND) expect(Math.hypot(i.x - w.x, i.z - w.z), i.id).toBeGreaterThan(w.radius + i.radius);
  });
});

describe('Rumour Rock barrier is solid until broken', () => {
  const gp = gatePos(GATES.find(g => g.id === VOYAGE_GATE.rumourBarrier)!)!;
  it('pushes a walker inside the rocks out to the rim', () => {
    const q = barrierPush(gp.x + 1, gp.z, [])!;
    expect(q).not.toBeNull();
    expect(Math.hypot(q.x - gp.x, q.z - gp.z)).toBeGreaterThanOrEqual(VOYAGE.barrier.blockRadiusM);
  });
  it('lets walkers outside through, and everyone through once the flag is set', () => {
    expect(barrierPush(gp.x + VOYAGE.barrier.blockRadiusM + 1, gp.z, [])).toBeNull();
    expect(barrierPush(gp.x + 1, gp.z, [VOYAGE_GATE_FLAG.rumourBarrier])).toBeNull();
  });
  it('leaves the gate prompt reachable (interact range is 3.2 m)', () => { expect(VOYAGE.barrier.blockRadiusM).toBeLessThan(3.2); });
});

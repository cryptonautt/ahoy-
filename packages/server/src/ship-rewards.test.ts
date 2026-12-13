// Spec §2 (fight mechanics): gold rewards scale with ship size (SHIP_REWARD_MULT), applied once at extraction.
import { describe, expect, it } from 'vitest';
import {
  HARBOR_POSITIONS, PROTOCOL_VERSION, SHIP_CLASS_ORDER, SHIP_REWARD_MULT, TICK_RATE, emptyCargo, extractionPayout,
  type ServerMessage, type ShipClassId,
} from '@ahoy/shared';
import { Game } from './game.js';

function extractWith(shipClass: ShipClassId, purse: number) {
  let now = 1_800_000_000_000, seed = 11;
  const rng = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const game = new Game({ now: () => now, rng, log: () => {} });
  for (const s of [...game.world.ships.values()]) if (s.isNpc) game.world.removeShip(s);
  const step = (sec: number) => { for (let i = 0; i < Math.round(sec * TICK_RATE); i++) { now += 1000 / TICK_RATE; game.step(); } };
  const messages: ServerMessage[] = [];
  const conn = game.connect(m => messages.push(structuredClone(m)));
  game.handle(conn, { t: 'hello', v: PROTOCOL_VERSION, name: 'Captain' });
  game.handle(conn, { t: 'choose_faction', faction: 'tide_reavers' });
  const player = game.players.get(conn.playerId!)!;
  if (!player.profile.ownedShips.includes(shipClass)) player.profile.ownedShips.push(shipClass);
  player.profile.gold = 10_000;
  game.handle(conn, { t: 'launch', shipClass, npcCrew: 0 });
  const ship = game.shipOf(player)!;
  const h = HARBOR_POSITIONS.tide_reavers;
  Object.assign(ship, { x: h.x + 5, z: h.z + 5, sail: 0, speed: 0, purse, cargo: emptyCargo() });
  step(0.05);
  const goldBefore = player.profile.gold;
  game.handle(conn, { t: 'extract' });
  const end = messages.filter((m): m is Extract<ServerMessage, { t: 'voyage_end' }> => m.t === 'voyage_end').at(-1);
  return { end, banked: player.profile.gold - goldBefore };
}

describe('ship-size gold rewards', () => {
  it('grows with ship size and leaves the Light Skiff unchanged', () => {
    expect(SHIP_REWARD_MULT.light_skiff).toBe(1);
    for (let i = 1; i < SHIP_CLASS_ORDER.length; i++) expect(SHIP_REWARD_MULT[SHIP_CLASS_ORDER[i]]).toBeGreaterThan(SHIP_REWARD_MULT[SHIP_CLASS_ORDER[i - 1]]);
    // Small ships stay worthwhile: the biggest bonus is under 2x.
    expect(SHIP_REWARD_MULT.sovereign).toBeLessThan(2);
  });

  it('multiplies gold, never materials, and reports the bonus', () => {
    const cargo = { ...emptyCargo(), fish: 10, materials: 4 };
    const skiff = extractionPayout(100, cargo, 'light_skiff');
    expect(skiff).toEqual({ gold: 140, materials: 4, baseGold: 140, rewardMult: 1, bonusGold: 0 });
    const brig = extractionPayout(100, cargo, 'storm_brig');
    expect(brig).toEqual({ gold: 182, materials: 4, baseGold: 140, rewardMult: 1.3, bonusGold: 42 });
    expect(extractionPayout(100, cargo)).toEqual(skiff);
  });

  it('banks the bonus on a real extraction and puts it in the voyage summary', () => {
    const skiff = extractWith('light_skiff', 200);
    expect(skiff.end?.result).toMatchObject({ outcome: 'extracted', goldBanked: 200, bonusGold: 0, rewardMult: 1, shipClass: 'light_skiff' });
    expect(skiff.banked).toBe(200);
    const brig = extractWith('storm_brig', 200);
    expect(brig.end?.result).toMatchObject({ outcome: 'extracted', goldBanked: 260, bonusGold: 60, rewardMult: 1.3, shipClass: 'storm_brig' });
    expect(brig.banked).toBe(260);
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import { STATION_SPOTS, type Station } from '@ahoy/shared';
import {
  ammoView, awayCrewIds, classifyStationFull, clearStationRequests, deckStatus, deckStatusHint, fullTitle, holdsSpot, holesSummary, isFullFor,
  noteStationRequest, npcCapMessage, npcCapTitle, npcSpotsNote, occupancyLabel, sailCondition, stationFullMessage, stationOccupancy,
} from './stations';
import { npcView } from './npc';

const crew = (...stations: Station[]) => stations.map((station) => ({ station }));

describe('stationOccupancy', () => {
  it('counts humans first and caps NPCs at the spots they leave', () => {
    // coastal_cutter: cannons 2, repair 2, fishing 2
    const o = stationOccupancy('coastal_cutter', crew('helm', 'cannons'), { cannons: 3, repair: 1, bail: 0, fishing: 0 });
    expect(o.cannons).toMatchObject({ spots: 2, humans: 1, npcs: 1, used: 2, free: 0, npcCap: 1, humansFull: false });
    expect(o.repair).toMatchObject({ spots: 2, humans: 0, npcs: 1, used: 1, free: 1, npcCap: 2 });
    expect(o.helm).toMatchObject({ spots: 1, humans: 1, npcs: 0, used: 1, npcCap: 0, humansFull: true });
    expect(occupancyLabel(o.cannons)).toBe('2/2');
    expect(occupancyLabel(o.bail)).toBe('0/1');
  });
  it('uses STATION_SPOTS for every class and station', () => {
    for (const cls of Object.keys(STATION_SPOTS) as (keyof typeof STATION_SPOTS)[]) {
      const o = stationOccupancy(cls, [], undefined);
      for (const st of Object.keys(STATION_SPOTS[cls]) as Station[]) expect(o[st].spots).toBe(STATION_SPOTS[cls][st]);
    }
  });
  it('never gives the helm NPCs and survives humans over the spot count', () => {
    const o = stationOccupancy('light_skiff', crew('repair', 'repair'), { cannons: 0, repair: 2, bail: 0, fishing: 0 });
    expect(o.repair).toMatchObject({ spots: 1, humans: 2, npcs: 0, used: 2, free: 0, npcCap: 0, humansFull: true });
    expect(o.helm.npcs).toBe(0);
  });
  it('full = humans fill every spot, unless you are one of them; NPCs never block', () => {
    const o = stationOccupancy('coastal_cutter', crew('repair', 'repair'), { cannons: 2, repair: 0, bail: 0, fishing: 0 });
    expect(isFullFor(o.repair, 'helm')).toBe(true);
    expect(isFullFor(o.repair, 'repair')).toBe(false);
    expect(isFullFor(o.cannons, 'helm')).toBe(false); // 2/2 but NPCs only: a human displaces one
  });
});

describe('crew away from the ship hold no spot', () => {
  const privateCrew = [
    { playerId: 'cap', station: 'helm' as Station },
    { playerId: 'a', station: 'repair' as Station },
    { playerId: 'b', station: 'repair' as Station },
  ];
  it('uses our ShipPublic.crew (humans aboard only) when the ship is in view', () => {
    const pub = [{ id: 'cap', isNpc: false }, { id: 'a', isNpc: false }, { id: 'npc-1', isNpc: true }, { id: 'b', isNpc: true }];
    // 'b' only matches an NPC entry id, so 'b' is not aboard
    expect([...awayCrewIds(privateCrew, pub, [])]).toEqual(['b']);
  });
  it('falls back to the swimmer list when our ship is out of range', () => {
    expect([...awayCrewIds(privateCrew, undefined, [{ playerId: 'a' }, { playerId: 'stranger' }])]).toEqual(['a']);
    expect(awayCrewIds(privateCrew, null, undefined).size).toBe(0);
  });
  it('a swimming crewmate frees their spot (and NPCs may take it)', () => {
    const away = awayCrewIds(privateCrew, undefined, [{ playerId: 'b' }]);
    const o = stationOccupancy('coastal_cutter', privateCrew, { cannons: 0, repair: 2, bail: 0, fishing: 0 }, away);
    expect(o.repair).toMatchObject({ spots: 2, humans: 1, npcs: 1, used: 2, npcCap: 1, humansFull: false });
    expect(isFullFor(o.repair, 'helm')).toBe(false);
    const all = stationOccupancy('coastal_cutter', privateCrew, null);
    expect(all.repair.humansFull).toBe(true);
    const capAway = stationOccupancy('coastal_cutter', privateCrew, null, new Set(['cap']));
    expect(capAway.helm).toMatchObject({ humans: 0, used: 0, humansFull: false }); // a crewmate may take the helm
  });
});

describe('copy', () => {
  const cutter = stationOccupancy('coastal_cutter', crew('repair', 'repair', 'cannons'), { cannons: 0, repair: 0, bail: 0, fishing: 0 });
  it('full tooltip pluralises', () => {
    expect(fullTitle(cutter.repair)).toBe('All 2 repair spots are taken');
    expect(fullTitle(cutter.helm)).toBe('The helm spot is taken');
  });
  it('set_station refusal', () => {
    expect(stationFullMessage(cutter.repair, 'repair')).toBe('No free repair spot — 2/2 taken');
    // Stale snapshot (server says full, we still see a free spot): never claim fewer than all taken.
    expect(stationFullMessage(cutter.bail, 'bail')).toBe('No free bailing spot — 1/1 taken');
    expect(stationFullMessage(null, 'cannons')).toBe('No free gun spot — every spot is taken');
  });
  it('assign_npc cap for the captain', () => {
    expect(npcCapMessage(cutter.cannons, 'cannons', 0)).toBe('Only 1 more sailor fits at the guns');
    const brig = stationOccupancy('storm_brig', [], { cannons: 1, repair: 0, bail: 0, fishing: 0 });
    expect(npcCapMessage(brig.cannons, 'cannons', 1)).toBe('Only 3 more sailors fit at the guns');
    expect(npcCapMessage(cutter.repair, 'repair', 0)).toBe('No room for another sailor at the repair station — 2/2 spots taken (2 crew)');
    expect(npcCapMessage(null, 'bail')).toBe('No room for more sailors at the pumps');
  });
  it('NPC panel notes and cap tooltip', () => {
    expect(npcSpotsNote(cutter.fishing)).toBe('2 spots');
    expect(npcSpotsNote(cutter.cannons)).toBe('1 of 2 spots free');
    expect(npcSpotsNote(stationOccupancy('light_skiff', [], null).bail)).toBe('1 spot');
    expect(npcCapTitle(cutter.repair)).toBe('All 2 spots at the repair station are taken (2 by crew)');
    expect(npcCapTitle(stationOccupancy('light_skiff', [], { cannons: 0, repair: 0, bail: 1, fishing: 0 }).bail)).toBe('The only spot at the pumps is taken');
  });
  it('holes summary lists the side split', () => {
    expect(holesSummary([])).toBe('None');
    expect(holesSummary([
      { side: 'port', severity: 0.2 }, { side: 'port', severity: 0.2 }, { side: 'starboard', severity: 0.2 },
    ])).toBe('3 · 2 port, 1 stbd · leaking');
    expect(holesSummary([{ side: 'port', severity: 0.6 }, { side: 'port', severity: 0.6 }])).toBe('2 · port side · gushing');
    expect(holesSummary([{ side: 'starboard', severity: 0.1 }])).toBe('1 · stbd side · seeping');
  });
  it('sail condition', () => {
    expect(sailCondition(0)).toEqual({ text: 'Intact', bad: false });
    expect(sailCondition(undefined)).toEqual({ text: 'Intact', bad: false });
    expect(sailCondition(0.24)).toEqual({ text: 'Torn 24%', bad: true });
    expect(sailCondition(0.001)).toEqual({ text: 'Torn 1%', bad: true });
    expect(sailCondition(1.5)).toEqual({ text: 'Torn 100%', bad: true });
  });
});

describe('classifyStationFull', () => {
  beforeEach(() => clearStationRequests());
  it('matches the newest recent request for that station', () => {
    noteStationRequest('set_station', 'cannons', undefined, 1000);
    noteStationRequest('assign_npc', 'cannons', 1, 1500);
    expect(classifyStationFull('cannons', true, 2000)).toMatchObject({ kind: 'assign_npc', fromNpcs: 1 });
    // consumed: the older set_station request is next
    expect(classifyStationFull('cannons', true, 2100).kind).toBe('set_station');
  });
  it('falls back by role when nothing was asked recently', () => {
    noteStationRequest('set_station', 'repair', undefined, 0);
    expect(classifyStationFull('repair', true, 10_000).kind).toBe('assign_npc'); // expired → captain = NPC cap
    expect(classifyStationFull('repair', false, 10_000).kind).toBe('set_station');
    expect(classifyStationFull('helm', true, 10_000).kind).toBe('set_station');
  });
  it('a walking captain claiming a spot on board is a set_station refusal, not an NPC cap', () => {
    expect(classifyStationFull('cannons', true, 10_000, true).kind).toBe('set_station');
    expect(classifyStationFull('cannons', true, 10_000, false).kind).toBe('assign_npc');
  });
});

describe('npcView', () => {
  it('per-station caps come from the spots left by humans', () => {
    const occ = stationOccupancy('storm_brig', crew('helm', 'cannons', 'repair', 'repair'), { cannons: 2, repair: 0, bail: 0, fishing: 0 });
    const v = npcView(4, { cannons: 2, repair: 0, bail: 0, fishing: 0 }, occ);
    expect(v.cap).toEqual({ cannons: 3, repair: 0, bail: 2, fishing: 3 });
    expect(v.idle).toBe(2);
    expect(npcView(1, undefined, null).cap.cannons).toBe(Infinity);
  });
});

describe('v4 Phase C: walkers hold no spot, travellers do', () => {
  const cutterCrew = [
    { playerId: 'cap', station: 'helm' as Station },
    { playerId: 'a', station: 'repair' as Station, atPost: false },          // walking the deck: last claim = repair
    { playerId: 'b', station: 'repair' as Station, spot: 1 },                // quick-travelling to repair spot 1 (holds it)
  ];
  it('skips only atPost === false', () => {
    const o = stationOccupancy('coastal_cutter', cutterCrew, { cannons: 0, repair: 2, bail: 0, fishing: 0 });
    expect(o.repair).toMatchObject({ spots: 2, humans: 1, npcs: 1, used: 2, npcCap: 1, humansFull: false });
    expect(o.helm.humans).toBe(1);
  });
  it('atPost true (explicit) still occupies', () => {
    const o = stationOccupancy('light_skiff', [{ station: 'repair', atPost: true }], null);
    expect(o.repair).toMatchObject({ humans: 1, humansFull: true });
  });
  it('a walking helmsman frees the helm for a crewmate', () => {
    const o = stationOccupancy('storm_brig', [{ playerId: 'h', station: 'helm', atPost: false }], null);
    expect(o.helm).toMatchObject({ humans: 0, used: 0, humansFull: false });
    expect(isFullFor(o.helm, null)).toBe(false);
  });
  it('walkers still count as aboard (they are on the public crew list as idle)', () => {
    const pub = [{ id: 'cap', isNpc: false }, { id: 'a', isNpc: false }, { id: 'b', isNpc: false }];
    expect(awayCrewIds(cutterCrew, pub, []).size).toBe(0);
  });
  it('holdsSpot follows the same rule', () => {
    expect(holdsSpot({})).toBe(true);
    expect(holdsSpot({ atPost: true })).toBe(true);
    expect(holdsSpot({ atPost: false })).toBe(false);
    expect(holdsSpot(null)).toBe(false);
  });
});

describe('v4 Phase C: deck status', () => {
  const d = (atPost: boolean, arriveIn = 0, loading = false) => ({ atPost, arriveIn, loading });
  it('en route / loading / off station / at post', () => {
    expect(deckStatus(d(false, 2.4))).toEqual({ kind: 'en_route', arriveIn: 2.4 });
    expect(deckStatus(d(false, 0, true))).toEqual({ kind: 'loading' });
    expect(deckStatus(d(false))).toEqual({ kind: 'off_station' });
    expect(deckStatus(d(true))).toEqual({ kind: 'at_post' });
    expect(deckStatus(null)).toBeNull();
    expect(deckStatus(undefined)).toBeNull();
  });
  it('hint copy', () => {
    expect(deckStatusHint(deckStatus(d(false, 2.44)), 'cannons', 'external')).toBe('En route to the Cannons — 2.4 s');
    expect(deckStatusHint(deckStatus(d(false)), 'helm', 'external')).toBe('Off station — press 1–5 to take a post');
    expect(deckStatusHint(deckStatus(d(false)), 'helm', 'onboard')).toMatch(/walk to a post and press F/);
    expect(deckStatusHint(deckStatus(d(false, 0, true)), 'helm', 'onboard')).toMatch(/Loading the guns/);
    expect(deckStatusHint(deckStatus(d(true)), 'helm', 'onboard')).toBeNull();
    expect(deckStatusHint(null, 'helm', null)).toBeNull();
  });
});

describe('v4 Phase C: ammo readout', () => {
  it('without a rack it is unchanged', () => {
    expect(ammoView({ ammo: 18, maxAmmo: 24 }, 2)).toEqual({ text: '18 / 24', empty: false, low: false });
    expect(ammoView({ ammo: 0, maxAmmo: 24 }, 2)).toMatchObject({ text: 'EMPTY', empty: true });
    expect(ammoView({ ammo: 3, maxAmmo: 24 }, 2).low).toBe(true);
  });
  it('with a rack: Ready/Magazine, out only when ammo + rack = 0', () => {
    expect(ammoView({ ammo: 18, maxAmmo: 30, rack: 6, rackMax: 6 }, 2)).toEqual({ text: 'Ready 6/6 · Magazine 18', empty: false, low: false });
    expect(ammoView({ ammo: 0, maxAmmo: 30, rack: 4, rackMax: 6 }, 2)).toMatchObject({ text: 'Ready 4/6 · Magazine 0', empty: false });
    expect(ammoView({ ammo: 0, maxAmmo: 30, rack: 0, rackMax: 6 }, 2)).toMatchObject({ text: 'EMPTY', empty: true });
    expect(ammoView({ ammo: 2, maxAmmo: 30, rack: 1, rackMax: 6 }, 2).low).toBe(true); // 3 total < 2 × gunsPerSide
  });
});

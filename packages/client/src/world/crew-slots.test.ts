// v4 Phase C (design §3.1): deck slot assignment is index-deterministic across clients — humans at their server spot
// (spotsFor order → raw anchor index), NPCs at the lowest free spot indices in stable id order whatever the client's
// history, floating (pos-driven) figures hold no anchor. Pure function, no THREE.
import { describe, expect, it } from 'vitest';
import { STATION_SPOTS, deckLayoutFor, spotsFor } from '@ahoy/shared';
import { assignSlots, type SlotRequest } from './crew';

const req = (id: string, station: SlotRequest['station'], extra: Partial<SlotRequest> = {}): SlotRequest =>
  ({ id, station, prev: null, keep: false, at: null, ...extra });

describe('assignSlots (v4 deterministic deck spots)', () => {
  const brig = deckLayoutFor('storm_brig');

  it('puts a human at their spotsFor index (cannons are broadside-first)', () => {
    const out = assignSlots(brig, [req('p1', 'cannons', { spot: 2 })], STATION_SPOTS.storm_brig);
    const want = brig.cannons.indexOf(spotsFor(brig, 'cannons')[2]);
    expect(want).toBeGreaterThanOrEqual(0);
    expect(out.get('p1')).toEqual({ kind: 'cannons', idx: want, overflow: false });
    // spot 2 is a broadside gun, never a bow chaser (yaw 0)
    expect(brig.cannons[want].yaw).not.toBe(0);
  });

  it('gives NPCs the same anchors regardless of input order or client history', () => {
    const base = [
      req('p1', 'cannons', { spot: 0 }),
      req('npc:3', 'cannons', { npc: true }), req('npc:1', 'cannons', { npc: true }), req('npc:2', 'repair', { npc: true }),
      req('npc:4', 'bail', { npc: true }),
    ];
    const a = assignSlots(brig, base, STATION_SPOTS.storm_brig);
    const shuffled = [base[3], base[0], base[4], base[2], base[1]].map((r, i) => ({
      ...r, prev: { kind: 'idle' as const, idx: i, overflow: false }, keep: true, at: { x: i * 0.3, z: -i },
    }));
    const b = assignSlots(brig, shuffled, STATION_SPOTS.storm_brig);
    for (const id of ['p1', 'npc:1', 'npc:2', 'npc:3', 'npc:4']) expect(b.get(id)).toEqual(a.get(id));
  });

  it('keeps NPC gunners within the first STATION_SPOTS spots and off the human-held one', () => {
    const out = assignSlots(brig, [req('p1', 'cannons', { spot: 0 }), req('n1', 'cannons', { npc: true }), req('n2', 'cannons', { npc: true }), req('n3', 'cannons', { npc: true })], STATION_SPOTS.storm_brig);
    const order = spotsFor(brig, 'cannons');
    const spotOf = (id: string) => order.indexOf(brig.cannons[out.get(id)!.idx]);
    const human = spotOf('p1');
    const npc = ['n1', 'n2', 'n3'].map(spotOf);
    expect(human).toBe(0);
    for (const s of npc) { expect(s).toBeGreaterThan(0); expect(s).toBeLessThan(STATION_SPOTS.storm_brig.cannons); }
    expect(new Set(npc).size).toBe(3);
  });

  it('a human claiming an NPC-held spot pushes the NPC to the next free one', () => {
    const before = assignSlots(brig, [req('n1', 'cannons', { npc: true })], STATION_SPOTS.storm_brig);
    const npcSpot = spotsFor(brig, 'cannons').indexOf(brig.cannons[before.get('n1')!.idx]);
    const after = assignSlots(brig, [req('n1', 'cannons', { npc: true }), req('p1', 'cannons', { spot: npcSpot })], STATION_SPOTS.storm_brig);
    expect(after.get('p1')!.idx).toBe(before.get('n1')!.idx);
    expect(after.get('n1')!.idx).not.toBe(before.get('n1')!.idx);
  });

  it('floating (pos-driven) figures hold no anchor; overflow goes to idle', () => {
    const skiff = deckLayoutFor('light_skiff');
    const out = assignSlots(skiff, [
      req('w', 'idle', { floating: true }),
      req('h1', 'helm', { npc: true }), req('h2', 'helm', { npc: true }),
    ], STATION_SPOTS.light_skiff);
    expect(out.get('w')).toBeNull();
    const slots = [out.get('h1')!, out.get('h2')!];
    expect(slots.filter((s) => s.kind === 'helm' && !s.overflow)).toHaveLength(1);
    expect(slots.filter((s) => s.kind === 'idle' && s.overflow)).toHaveLength(1);
  });

  it('older servers (no spot): a human keeps their slot while the station is unchanged', () => {
    const out = assignSlots(brig, [req('p1', 'cannons', { prev: { kind: 'cannons', idx: 5, overflow: false }, keep: true }), req('n1', 'cannons', { npc: true })], STATION_SPOTS.storm_brig);
    expect(out.get('p1')).toEqual({ kind: 'cannons', idx: 5, overflow: false });
    expect(out.get('n1')!.idx).not.toBe(5);
  });
});

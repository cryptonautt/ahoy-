import { describe, expect, it } from 'vitest';
import { HAUNTED_ISLAND, HUSHWATER_ID, ISLANDS, groundY, islandById } from '@ahoy/shared';
import { blockedByStructure } from './tiger-plan';
import { CROC_ATTACKS, CROC_STATES, CROC_TUNING as T, CrocBrain, chooseSpot, crocIslands, crocSpots, hasCrocBeach, isCrocIsland, isWatched, type CrocState } from './crocodile-plan';
import { rng } from './tiger-plan';

const salt = ISLANDS.find(i => i.id === 'saltborn_cay')!;
const farFrom = (def: typeof salt, spots = crocSpots(def)) => ({ x: def.x, z: def.z, spots });   // the island centre is far from every beach (> 100 m)

/** Run a brain until `pred` holds (or `max` seconds), 0.1 s steps; returns the seconds used. */
function until(b: CrocBrain, player: { x: number; z: number } | null, pred: () => boolean, max = 2000, watched = false): number {
  let t = 0;
  while (t < max && !pred()) { b.step(0.1, player, watched); t += 0.1; }
  return t;
}
const ashore = (def: typeof salt, player = { x: def.x, z: def.z }): CrocBrain => {
  const b = new CrocBrain(def, crocSpots(def), 7);
  b.summon(player);
  until(b, player, () => b.state === 'rest');
  return b;
};

describe('which islands get a crocodile', () => {
  it('every island with a usable beach except Whisper Steps (the haunted island) and Hushwater (real crocodile enemies live there)', () => {
    expect(HUSHWATER_ID).toBe('sleepers_isle');
    expect(isCrocIsland(islandById(HUSHWATER_ID)!)).toBe(false);
    expect(crocSpots(islandById(HUSHWATER_ID)!)).toHaveLength(0);
    expect(HAUNTED_ISLAND).toBe('rumour_rock');
    expect(isCrocIsland(islandById(HAUNTED_ISLAND)!)).toBe(false);
    expect(crocSpots(islandById(HAUNTED_ISLAND)!)).toHaveLength(0);
    const ids = crocIslands(ISLANDS).map(i => i.id).sort();
    expect(ids).toEqual(ISLANDS.map(i => i.id).filter(id => id !== HAUNTED_ISLAND && id !== HUSHWATER_ID).sort());
    for (const d of ISLANDS) expect(hasCrocBeach(d), d.id).toBe(d.id !== HAUNTED_ISLAND && d.id !== HUSHWATER_ID);
  });
  it('a beach is real: dry sand inland, a waterline, deep water to hide in, no keep-out on the way, deterministic', () => {
    for (const d of crocIslands(ISLANDS)) {
      const spots = crocSpots(d);
      expect(spots.length, d.id).toBeGreaterThanOrEqual(2);
      for (const s of spots) {
        expect(groundY(s.rest.x, s.rest.z), `${d.id} rest`).toBeGreaterThanOrEqual(0.35);
        expect(Math.abs(groundY(s.shore.x, s.shore.z)), `${d.id} shore`).toBeLessThan(0.5);
        expect(groundY(s.sea.x, s.sea.z), `${d.id} sea`).toBeLessThanOrEqual(-T.hideDepth);
        expect(blockedByStructure(d, s.rest.x, s.rest.z, 8), `${d.id} village`).toBe(false);
        // the water is further out than the sand, along the heading
        const hx = Math.sin(s.yaw), hz = Math.cos(s.yaw);
        expect((s.rest.x - s.sea.x) * hx + (s.rest.z - s.sea.z) * hz).toBeGreaterThan(10);   // the heading points from the sea to the rest spot
        expect(Math.hypot(s.sea.x - s.rest.x, s.sea.z - s.rest.z)).toBeGreaterThan(10);
        expect(Math.hypot(s.sea.x - s.rest.x, s.sea.z - s.rest.z)).toBeLessThan(45);
      }
    }
    expect(crocSpots(salt).map(s => s.angle)).toEqual(crocSpots(salt).map(s => s.angle));
  });
  it('picks a beach the player can see: 25 to 170 m away when there is one', () => {
    const spots = crocSpots(salt), p = { x: salt.x, z: salt.z };
    const r = rng(3);
    for (let i = 0; i < 20; i++) { const s = chooseSpot(spots, p, r)!; const d = Math.hypot(s.rest.x - p.x, s.rest.z - p.z); expect(d >= 25 || spots.every(o => Math.hypot(o.rest.x - p.x, o.rest.z - p.z) < 25)).toBe(true); }
    expect(chooseSpot([], p, r)).toBeNull();
  });
});

describe('the visit schedule', () => {
  it('is hidden and silent until the player is on the island, then the first visit comes within 12 to 40 s', () => {
    const b = new CrocBrain(salt, crocSpots(salt), 1);
    for (let i = 0; i < 3000; i++) b.step(0.1, null);
    expect(b.state).toBe('away'); expect(b.visible).toBe(false);
    const player = { x: salt.x, z: salt.z };
    const t = until(b, player, () => b.visible, 100);
    expect(t).toBeGreaterThanOrEqual(11.5); expect(t).toBeLessThanOrEqual(41);
    expect(b.state).toBe('emerge');
    // it starts in deep water, submerged
    expect(b.depth).toBeGreaterThanOrEqual(T.hideDepth - 0.01); expect(b.bodyY()).toBeLessThan(-0.5);
  });
  it('waits 60 to 180 s between visits, and a visit lasts a while on the sand (about 45 to 110 s) before it leaves by itself', () => {
    const b = new CrocBrain(salt, crocSpots(salt), 11), player = { x: salt.x, z: salt.z };
    const aways: number[] = [], stays: number[] = [];
    let was: CrocState = 'away', awayFrom = 0, onSand = -1, t = 0;
    for (; t < 3600; t += 0.1) {
      b.step(0.1, player);
      if (b.state === 'away' && was !== 'away') awayFrom = t;
      if (b.state !== 'away' && was === 'away' && awayFrom > 0) aways.push(t - awayFrom);
      if (b.state === 'rest' && was === 'emerge') onSand = t;
      if (b.state === 'leave' && was !== 'leave' && onSand >= 0) { stays.push(t - onSand); onSand = -1; }
      was = b.state;
    }
    expect(aways.length).toBeGreaterThanOrEqual(8);
    for (const a of aways) { expect(a).toBeGreaterThanOrEqual(59.5); expect(a).toBeLessThanOrEqual(181); }
    expect(new Set(aways.map(a => Math.round(a / 5))).size).toBeGreaterThan(3);   // varied
    expect(stays.length).toBeGreaterThanOrEqual(8);
    for (const s of stays) { expect(s).toBeGreaterThanOrEqual(44); expect(s).toBeLessThanOrEqual(112); }
  });
  it('never comes ashore while the player is at the beach', () => {
    const b = new CrocBrain(salt, crocSpots(salt), 5), s = crocSpots(salt)[0]!;
    for (let i = 0; i < 5000; i++) b.step(0.1, { x: s.rest.x + 3, z: s.rest.z });   // stands on a beach: it cannot pick any ... only the ones far from the player are free
    // the visit (if any) never starts within 22 m of ANY beach, so with the player on one beach it only waits while it is within range of that beach
    expect(b.state === 'away' || Math.hypot(b.x - (s.rest.x + 3), b.z - s.rest.z) > 0).toBe(true);
    const near = crocSpots(salt).some(o => Math.hypot(o.rest.x - (s.rest.x + 3), o.rest.z - s.rest.z) < T.clearBeach);
    expect(near).toBe(true);
    expect(b.visits).toBe(0);
  });
  it('lies on the sand, hisses, crawls a little: all on legal ground; a crawl is slow', () => {
    const b = new CrocBrain(salt, crocSpots(salt), 21), player = { x: salt.x, z: salt.z };
    b.summon(player);
    const seen = new Set<CrocState>(); let maxSlow = 0, bad = 0;
    for (let i = 0; i < 20000; i++) {
      b.step(0.1, player);
      seen.add(b.state);
      if (b.state === 'crawl') maxSlow = Math.max(maxSlow, b.speed);
      if (b.visible && b.state !== 'sink' && groundY(b.x, b.z) < -3) bad++;
      if (b.visible && blockedByStructure(salt, b.x, b.z, 0.2)) bad++;
    }
    for (const s of ['emerge', 'rest', 'look', 'crawl', 'leave'] as CrocState[]) expect(seen.has(s), s).toBe(true);
    expect(maxSlow).toBeLessThanOrEqual(T.crawlSpeed + 0.05);
    expect(bad).toBe(0);
  });
});

describe('startled by the player', () => {
  it('runs back into the sea when you come within 9 m, sinks, is gone and stays away 60 to 180 s', () => {
    const b = ashore(salt), here = { x: b.x, z: b.z }, spot = b.spot!;
    // the player walks up from inland (opposite the sea; spot.yaw points from the sea to the sand, i.e. inland)
    const hx = Math.sin(spot.yaw), hz = Math.cos(spot.yaw);
    const player = { x: here.x + hx * 8, z: here.z + hz * 8 };        // 8 m inland of it
    b.step(0.1, player);
    expect(b.state).toBe('flee');
    let fastest = 0, minD = 99, lastD = 0;
    for (let t = 0; t < 40 && b.state !== 'away'; t += 0.1) {
      b.step(0.1, player);
      fastest = Math.max(fastest, b.speed);
      minD = Math.min(minD, Math.hypot(b.x - player.x, b.z - player.z));
      lastD = Math.hypot(b.x - player.x, b.z - player.z);
      if (b.state === 'sink') expect(b.depth).toBeGreaterThan(0.5);
    }
    expect(b.state).toBe('away'); expect(b.visible).toBe(false);
    expect(fastest).toBeGreaterThan(2.8); expect(fastest).toBeLessThanOrEqual(T.runSpeed + 0.05);
    expect(minD).toBeGreaterThan(6); expect(lastD).toBeGreaterThan(8);
    expect(b.timer).toBeGreaterThanOrEqual(60); expect(b.timer).toBeLessThanOrEqual(180);
  });
  it('sinks below the water surface: under by the time it is gone', () => {
    const b = ashore(salt), spot = b.spot!, here = { x: b.x, z: b.z };
    const player = { x: here.x + Math.sin(spot.yaw) * 7, z: here.z + Math.cos(spot.yaw) * 7 };
    let lowest = 9, prevY = 9;
    for (let t = 0; t < 40 && b.state !== 'away'; t += 0.1) { b.step(0.1, player); if (b.state === 'sink' || b.state === 'flee') { lowest = Math.min(lowest, b.bodyY()); } prevY = b.bodyY(); }
    void prevY;
    expect(lowest).toBeLessThan(-0.6);   // a 0.6 m tall body, 0.9 m below the surface: out of sight
    expect(b.state).toBe('away');
  });
  it('looking at it within 14 m is enough; not looking, or beyond 14 m, is not', () => {
    for (const [dist, watched, flee] of [[12, true, true], [12, false, false], [15, true, false], [8, false, true]] as const) {
      const b = ashore(salt), s = b.spot!;
      const player = { x: b.x + Math.sin(s.yaw) * dist, z: b.z + Math.cos(s.yaw) * dist };
      b.step(0.1, player, watched);
      expect(b.state === 'flee', `${dist} ${watched}`).toBe(flee);
    }
  });
  it('runs round the player when they stand between it and the sea (never through them)', () => {
    const b = ashore(salt), s = b.spot!;
    const player = { x: b.x - Math.sin(s.yaw) * 5, z: b.z - Math.cos(s.yaw) * 5 };   // 5 m seaward, in the way
    let minD = 99;
    for (let t = 0; t < 60 && b.state !== 'away'; t += 0.1) { b.step(0.1, player); minD = Math.min(minD, Math.hypot(b.x - player.x, b.z - player.z)); }
    expect(b.state).toBe('away');
    expect(minD).toBeGreaterThan(1.2);
  });
  it('a crocodile on the beach leaves calmly when the player leaves the island (never stays on the sand forever)', () => {
    const b = ashore(salt);
    for (let t = 0; t < 400 && b.state !== 'away'; t += 0.1) b.step(0.1, null);
    expect(b.state).toBe('away');
  });
});

describe('it never attacks', () => {
  it('has no attack state and no attack flag; whatever the player does it is never within 9 m of them and not running away', () => {
    expect(CROC_ATTACKS).toBe(false);
    expect(CROC_STATES.some(s => /attack|bite|chase|stalk/.test(s))).toBe(false);
    const r = rng(99);
    const b = new CrocBrain(salt, crocSpots(salt), 4);
    let px = salt.x, pz = salt.z, vx = 0, vz = 0, bad = 0, fastCalm = 0, approach = 0;
    for (let i = 0; i < 40000; i++) {
      if (i % 30 === 0) { const a = r() * Math.PI * 2, sp = r() < 0.3 ? 6 : r() < 0.5 ? 2 : 0; vx = Math.cos(a) * sp; vz = Math.sin(a) * sp; }
      // the player wanders but drifts toward the croc when it is out, to provoke it
      if (b.visible && r() < 0.5) { const dx = b.x - px, dz = b.z - pz, l = Math.hypot(dx, dz) || 1; vx = dx / l * 5; vz = dz / l * 5; }
      px += vx * 0.1; pz += vz * 0.1;
      if (Math.hypot(px - salt.x, pz - salt.z) > salt.radius * 0.9) { px = salt.x; pz = salt.z; }
      const before = b.visible ? Math.hypot(b.x - px, b.z - pz) : 99;
      b.step(0.1, { x: px, z: pz }, r() < 0.5);
      const after = b.visible ? Math.hypot(b.x - px, b.z - pz) : 99;
      if (b.visible && after < T.fleeRange && b.state !== 'flee' && b.state !== 'sink') bad++;
      if (b.state !== 'flee' && b.state !== 'sink' && b.speed > T.walkSpeed + 0.05) fastCalm++;
      if (b.state === 'flee' && before < 14 && after < before - 0.5) approach++;   // a jump toward the player
    }
    expect(bad).toBe(0);
    expect(fastCalm).toBe(0);
    expect(approach).toBe(0);
    expect(b.visits).toBeGreaterThan(5);
  });
});

describe('isWatched', () => {
  it('is the camera heading (camera to focus) within a cone, and the crocodile within 14 m of the player', () => {
    const cam = { x: 0, z: -10 }, focus = { x: 0, z: 0 };
    expect(isWatched(cam, focus, { x: 0, z: 8 })).toBe(true);
    expect(isWatched(cam, focus, { x: 12, z: 0 })).toBe(false);         // off to the side
    expect(isWatched(cam, focus, { x: 0, z: 20 })).toBe(false);          // too far
    expect(isWatched(cam, focus, { x: 3, z: 8 })).toBe(true);
  });
});

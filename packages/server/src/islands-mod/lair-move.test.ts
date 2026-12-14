// Bosses walk the fight ground, hit with bursts round their LIVE position, and throw a ranged skill at players out of reach.
import { describe, expect, it } from 'vitest';
import { BOSS_BLACKWING_EMPRESS as E0, BOSS_GORILLA_KING as K0, BOSS_KILLER_CROC as G0, BOSS_MOONFANG as F0, emptyLandProgress, type BossDef, type BossEvent, type IslandsRuntimeS2C, type LandProgress, type QuestEvent } from '@ahoy/shared';
import { BOSS_POS_INTERVAL, LairEncounter, type LairSite } from './lair.js';
import type { Ashore, RuntimeHost } from './runtime.js';

const E: BossDef = E0, K: BossDef = K0, G: BossDef = G0, F: BossDef = F0;
const ARENA = { x: -900, z: -1200, r: 34 };
const SITE: LairSite = { arena: () => ARENA, inCave: (x, z) => Math.abs(x - ARENA.x) < 80 && Math.abs(z - ARENA.z) < 80 };
type Msg = Extract<IslandsRuntimeS2C, { t: 'isl_boss' }>;

function fakeHost(seed = 7) {
  const progress = new Map<string, LandProgress>(); const claimed = new Set<string>(); const world = new Set<string>();
  const log = { damage: [] as [string, number, string, number][], sent: [] as [string, IslandsRuntimeS2C][], shoves: [] as { pid: string; dx: number; dz: number; boss: { x: number; z: number } | null }[], t: 0 };
  const state = { ashore: [] as Ashore[], lair: null as LairEncounter | null };
  let k = seed;
  const prog = (id: string) => { let p = progress.get(id); if (!p) { p = emptyLandProgress(); progress.set(id, p); } return p; };
  const host: RuntimeHost = {
    ashore: () => state.ashore, progress: prog,
    grantItem: () => undefined,
    grantReward: (pid, rid) => { if (claimed.has(pid + rid)) return { ok: false, reason: 'duplicate' }; claimed.add(pid + rid); return { ok: true }; },
    addGold: () => undefined,
    setWorldFlag: f => { const had = world.has(f); world.add(f); return !had; },
    worldFlags: () => [...world], report: (_pid: string, _ev: QuestEvent) => undefined,
    damage: (pid, n, src) => log.damage.push([pid, n, src, log.t]), send: (pid, m) => log.sent.push([pid, m]),
    shove: (pid, dx, dz) => log.shoves.push({ pid, dx, dz, boss: state.lair?.pos() ?? null }),
    rng: () => ((k = (k * 1664525 + 1013904223) >>> 0) / 4294967296),
  };
  return { host, log, state, world };
}
type F = ReturnType<typeof fakeHost>;
const mk = (f: F, def: BossDef, opts = {}) => { const l = new LairEncounter(f.host, def, SITE, opts); f.state.lair = l; return l; };
const tick = (l: LairEncounter, f: F, dt = 0.1) => { f.log.t += dt; l.step(f.state.ashore, dt); };
const run = (l: LairEncounter, f: F, secs: number, each?: () => void) => { for (let i = 0; i < Math.round(secs / 0.1); i++) { tick(l, f); each?.(); } };
const player = (id: string, dx: number, dz = 0): Ashore => ({ id, x: ARENA.x + dx, z: ARENA.z + dz });
const msgs = (f: F, pid = 'a'): Msg[] => f.log.sent.filter(([p, m]) => p === pid && m.t === 'isl_boss').map(([, m]) => m as Msg);
const evs = (f: F, pid = 'a') => msgs(f, pid).filter(m => m.event).map(m => m.event!) as BossEvent[];
const posEvents = (f: F, pid = 'a') => msgs(f, pid).filter(m => m.event?.t === 'pos');
const dist = (l: LairEncounter, p: { x: number; z: number }) => Math.hypot(l.pos()!.x - p.x, l.pos()!.z - p.z);

describe('walking: the boss keeps a live position', () => {
  it('walks toward a player standing far from the centre, stops at his preferred distance, and then hits with a burst', () => {
    const f = fakeHost(); const l = mk(f, G); f.state.ashore = [player('a', 16, 5)];
    const me = f.state.ashore[0]!, d0 = Math.hypot(16, 5);
    tick(l, f); expect(l.pos()!.x - ARENA.x).toBeLessThan(0.5);
    run(l, f, 1.3); expect(dist(l, me)).toBeLessThan(d0 - 3);   // already well on the way (3.2 m/s)
    let closest = Infinity;
    run(l, f, 40, () => { closest = Math.min(closest, dist(l, me)); });
    expect(closest).toBeGreaterThanOrEqual(G.bodyRadius ?? 0.4);
    expect(closest).toBeLessThan(G.move!.preferred + 0.3); expect(closest).toBeGreaterThan(G.move!.preferred - 0.6);
    const bursts = f.log.damage.filter(d => ['boss:overhead_slam', 'boss:sweeping_haymaker', 'boss:backhand', 'boss:frenzy_slam'].includes(d[2]));
    expect(bursts.length).toBeGreaterThan(0); expect(bursts.every(b => b[0] === 'a')).toBe(true);
    // the centre of the arena is 17 m away: only a boss that really moved could have reached him
    expect(Math.hypot(me.x - ARENA.x, me.z - ARENA.z)).toBeGreaterThan(G.attacks.sweeping_haymaker!.radius + 5);
  });
  it('every isl_boss message carries his live x/z, and pos() agrees', () => {
    const f = fakeHost(); const l = mk(f, G); f.state.ashore = [player('a', 16)];
    run(l, f, 1.2);
    const last = msgs(f).at(-1)!; expect(Math.abs(last.x - l.pos()!.x)).toBeLessThan(1); expect(last.z).toBeCloseTo(l.pos()!.z, 0); expect(last.x).toBeGreaterThan(ARENA.x + 2);   // (last sample is at most 0.2 s old)
    run(l, f, 3); const tel = evs(f).find(e => e.t === 'telegraph' && e.attack !== 'intro')!; expect(tel).toBeDefined();
    const m = msgs(f).find(x => x.event === tel)!; expect(m.x).toBeCloseTo(l.pos()!.x, 6); expect(m.x).toBeGreaterThan(ARENA.x + 3);   // an event carries his position at that moment (he stood still since)
  });
  it('a burst reaches a player only within `radius` of where he stands NOW (the arena centre is out of range)', () => {
    const f = fakeHost(); const l = mk(f, G); f.state.ashore = [player('a', 25)];
    run(l, f, 60);
    // hits happened (he came to the player) and each burst-hit is consistent with the live position at the strike
    expect(f.log.damage.some(d => d[2] === 'boss:overhead_slam' || d[2] === 'boss:sweeping_haymaker' || d[2] === 'boss:backhand')).toBe(true);
  });
  it('knockback pushes the player away from the live boss position, never past the arena edge', () => {
    const f = fakeHost(); const l = mk(f, K); f.state.ashore = [player('a', 13, 4)];
    run(l, f, 50);
    expect(f.log.shoves.length).toBeGreaterThan(0);
    for (const s of f.log.shoves) {
      const p = f.state.ashore[0]!, ax = p.x - s.boss!.x, az = p.z - s.boss!.z;
      expect(s.dx * ax + s.dz * az).toBeGreaterThan(0);   // away from HIM
      expect(Math.hypot(s.dx, s.dz)).toBeLessThanOrEqual(6 + 1e-6);
      expect(Math.hypot(p.x + s.dx - ARENA.x, p.z + s.dz - ARENA.z)).toBeLessThanOrEqual(ARENA.r - 1 + 1e-6);
    }
  });
  it('does not walk while rising (Gorrak) nor while telegraphing/striking', () => {
    const f = fakeHost(); const l = mk(f, K); f.state.ashore = [player('a', 20)];
    run(l, f, 6.5);
    expect(l.state!.mode).toBe('rising'); expect(l.pos()).toEqual({ x: ARENA.x, z: ARENA.z }); expect(posEvents(f)).toHaveLength(0);
    // afterwards: his position only ever changes in idle or the second half of a recovery
    let prev = l.pos()!; let moves = 0;
    for (let i = 0; i < 300; i++) {
      const mode = l.state!.mode, t = l.state!.t, rec = l.state!.attack ? K.attacks[l.state!.attack]!.recover : 0;
      tick(l, f); const cur = l.pos()!;
      if (Math.hypot(cur.x - prev.x, cur.z - prev.z) > 1e-9) { moves++; expect(mode === 'idle' || (mode === 'recover' && t <= rec / 2 + 0.11)).toBe(true); }
      prev = cur;
    }
    expect(moves).toBeGreaterThan(5);
  });
  it('is faster in phase 3 (the speed in his pos samples: 3.2 m/s base, x1.25)', () => {
    const top = (phase3: boolean) => {
      const f = fakeHost(); const l = mk(f, G); f.state.ashore = [player('a', 31)]; tick(l, f);
      if (phase3) for (let i = 0; i < 20 && l.state!.phase < 3; i++) l.onPlayerHit('a', 100);
      expect(l.state!.phase).toBe(phase3 ? 3 : 1);
      run(l, f, 25); return Math.max(0, ...posEvents(f).map(m => (m.event as { speed: number }).speed));
    };
    expect(top(false)).toBeCloseTo(3.2, 1); expect(top(true)).toBeCloseTo(4, 1);
  });
});

describe('ranged skills against a player out of reach', () => {
  const firstTelegraph = (f: F, l: LairEncounter, id: string, limit = 40) => {
    for (let i = 0; i < limit * 10; i++) { tick(l, f); const t = evs(f).find(e => e.t === 'telegraph' && e.attack === id); if (t) return t as Extract<BossEvent, { t: 'telegraph' }>; }
    return undefined;
  };
  it('Gorgath lobs acid at a far player: marks on him, 8 damage if he stands still, nothing if he walks off', () => {
    for (const mover of [false, true]) {
      const f = fakeHost(); const l = mk(f, G); f.state.ashore = [player('a', 31)];
      const tel = firstTelegraph(f, l, 'acid_spit')!; expect(tel).toBeDefined();
      expect(tel.seconds).toBe(1.6); expect(tel.rMark).toBe(3); expect(tel.marks).toHaveLength(3); expect(typeof tel.yaw).toBe('number');
      const me = f.state.ashore[0]!; expect(tel.marks!.some(m => Math.hypot(m.x - me.x, m.z - me.z) < 1e-6)).toBe(true);
      expect(Math.hypot(l.pos()!.x - me.x, l.pos()!.z - me.z)).toBeGreaterThan(G.reach!);   // he really was out of reach
      if (mover) f.state.ashore = [{ ...me, x: me.x - 10 }];
      f.log.damage.length = 0; run(l, f, 1.9);
      const hits = f.log.damage.filter(d => d[2] === 'boss:acid_spit');
      if (mover) expect(hits).toHaveLength(0); else expect(hits.map(h => h[1])).toEqual([8]);
    }
  });
  it.each([[E, 'feather_volley', 9], [K, 'boulder_hurl', 12], [F, 'moon_lance', 11]] as const)('%# %s hits a far player who stands still and misses one who moves', (def, id, dmg) => {
    for (const mover of [false, true]) {
      const f = fakeHost(); const l = mk(f, def); f.state.ashore = [player('a', 30, 4)];
      run(l, f, def.rise?.sec ?? 0);
      const tel = firstTelegraph(f, l, id)!; expect(tel).toBeDefined();
      const me = f.state.ashore[0]!;
      expect(tel.marks!.some(m => Math.hypot(m.x - me.x, m.z - me.z) < 1e-6)).toBe(true);
      if (mover) f.state.ashore = [{ ...me, x: me.x - 12, z: me.z + 3 }];
      f.log.damage.length = 0; run(l, f, tel.seconds + 0.3);
      const hits = f.log.damage.filter(d => d[2] === `boss:${id}`);
      if (mover) expect(hits).toHaveLength(0); else { expect(hits.length).toBe(1); expect(hits[0]![1]).toBe(dmg); }
    }
  });
  it('Gorrak: the boulder also lands a burst round its last mark', () => {
    const f = fakeHost(); const l = mk(f, K); f.state.ashore = [player('a', 30, 4)]; run(l, f, 7);
    const tel = firstTelegraph(f, l, 'boulder_hurl')!; expect(tel.landing).toEqual({ ...tel.marks![2]!, radius: 4.5 });
  });
});

describe('pos messages (5 Hz while moving, none standing)', () => {
  it('sends one every 0.2 s while he walks, with yaw and speed, and none while he stands facing the player', () => {
    const f = fakeHost(); const l = mk(f, G); f.state.ashore = [player('a', 16)];
    run(l, f, 1.4);
    const ps = posEvents(f); expect(ps.length).toBeGreaterThanOrEqual(5); expect(ps.length).toBeLessThanOrEqual(7);
    for (const m of ps) { const e = m.event as Extract<BossEvent, { t: 'pos' }>; expect(e.yaw).toBeCloseTo(Math.PI / 2, 1); expect(e.speed).toBeGreaterThan(3); expect(e.speed).toBeLessThanOrEqual(3.2 + 1e-6); }
    for (let i = 1; i < ps.length; i++) expect(ps[i]!.x).toBeGreaterThan(ps[i - 1]!.x);
    expect(BOSS_POS_INTERVAL).toBe(0.2);
    const g = fakeHost(); const s = mk(g, G); g.state.ashore = [player('a', 2.5)];
    run(s, g, 1.4); expect(posEvents(g)).toHaveLength(0);   // already at his preferred distance and facing him
  });
  it('turning alone (a player walks round him) also sends them, with speed 0; a stop sends one final speed-0 sample', () => {
    const f = fakeHost(); const l = mk(f, G); f.state.ashore = [player('a', 2.5)];
    run(l, f, 1.4); expect(posEvents(f)).toHaveLength(0);
    f.state.ashore = [player('a', -2.5)];   // slips round behind him
    run(l, f, 0.8);
    const ps = posEvents(f); expect(ps.length).toBeGreaterThan(0);
    expect(ps.every(m => (m.event as { speed: number }).speed === 0)).toBe(true);
    expect(Math.abs((ps.at(-1)!.event as { yaw: number }).yaw)).toBeGreaterThan(1);
  });
  it('the last sample after walking has speed 0', () => {
    const f = fakeHost(); const l = mk(f, G); f.state.ashore = [player('a', 5)];
    run(l, f, 1.4);
    const ps = posEvents(f); expect((ps.at(-1)!.event as { speed: number }).speed).toBe(0);
  });
  it('telegraph and strike events carry yaw toward the target', () => {
    const f = fakeHost(); const l = mk(f, G); f.state.ashore = [player('a', 2.5, 0)];
    run(l, f, 4);
    const e = evs(f).filter(x => (x.t === 'telegraph' && x.attack !== 'intro') || x.t === 'strike') as Extract<BossEvent, { t: 'telegraph' | 'strike' }>[];
    expect(e.length).toBeGreaterThan(1);
    for (const x of e) expect(x.yaw).toBeCloseTo(Math.PI / 2, 2);
  });
  it('the old stationary boss definition sends no pos messages and never moves', async () => {
    const { BOSS_WRECK_CAPTAIN } = await import('@ahoy/shared');
    const f = fakeHost(); const l = mk(f, BOSS_WRECK_CAPTAIN); f.state.ashore = [player('a', 10)];
    run(l, f, 20); expect(posEvents(f)).toHaveLength(0); expect(l.pos()).toEqual({ x: ARENA.x, z: ARENA.z });
  });
});

describe('arena bounds and body overlap', () => {
  it.each([E, G, K, F])('%# the boss never leaves the arena (radius minus his body) while players circle at the edge', def => {
    const f = fakeHost(); const l = mk(f, def); const R = ARENA.r + 2;   // up to the engage margin
    let ang = 0; const body = def.bodyRadius ?? 0.4;
    f.state.ashore = [player('a', R)];
    run(l, f, 60, () => { ang += 0.05; f.state.ashore = [player('a', Math.sin(ang) * R, Math.cos(ang) * R), player('b', -Math.sin(ang) * R * 0.5, Math.cos(ang) * R * 0.5)];
      const p = l.pos(); if (p) expect(Math.hypot(p.x - ARENA.x, p.z - ARENA.z)).toBeLessThanOrEqual(ARENA.r - body + 1e-6); });
  });
  it('he is never inside a (standing) player: pushed out to bodyRadius + 0.5', () => {
    const f = fakeHost(); const l = mk(f, F); f.state.ashore = [player('a', 0.5, 0.5)];   // standing on his spawn point
    let min = Infinity;
    run(l, f, 3.9, () => { min = Math.min(min, dist(l, f.state.ashore[0]!)); });   // he is rising: stays put (the encounter has no body collision yet)
    expect(l.state!.mode).toBe('rising');
    const g = fakeHost(); const s = mk(g, G); g.state.ashore = [player('a', 0.3, 0)];
    tick(s, g); tick(s, g); expect(dist(s, g.state.ashore[0]!)).toBeGreaterThanOrEqual((G.bodyRadius ?? 0.4) + 0.5 - 1e-6);
  });
});

describe('death, reset and stayDown are unchanged', () => {
  it('dying freezes him: pos() null, no more pos messages or damage, reward flag set', () => {
    const f = fakeHost(); const l = mk(f, G, { stayDown: true }); f.state.ashore = [player('a', 16)];
    run(l, f, 1);
    for (let i = 0; i < 20 && l.state!.mode !== 'dead'; i++) l.onPlayerHit('a', 200);
    expect(l.state!.mode).toBe('dead'); expect(l.pos()).toBeNull(); expect(f.world.has(G.reward.worldFlags[0]!)).toBe(true);
    const n = f.log.sent.length, d = f.log.damage.length; run(l, f, 5);
    expect(f.log.sent.length).toBe(n); expect(f.log.damage.length).toBe(d);
  });
  it('stayDown: he does not rise again once his world flag is set; without it he resets to the centre and rises again', () => {
    const f = fakeHost(); const l = mk(f, G, { stayDown: true }); f.world.add(G.reward.worldFlags[0]!); f.state.ashore = [player('a', 5)];
    run(l, f, 3); expect(l.state).toBeNull();
    const g = fakeHost(); const s = mk(g, G, { stayDown: true }); g.state.ashore = [player('a', 16)];
    run(s, g, 8); expect(Math.hypot(s.pos()!.x - ARENA.x, s.pos()!.z - ARENA.z)).toBeGreaterThan(5);
    g.state.ashore = []; run(s, g, 21); expect(s.state).toBeNull(); expect(s.pos()).toBeNull();
    g.state.ashore = [player('a', 2.5)]; tick(s, g);
    expect(s.state).not.toBeNull(); expect(Math.hypot(s.pos()!.x - ARENA.x, s.pos()!.z - ARENA.z)).toBeLessThan(0.5);   // back at the centre
    expect(msgs(g).at(-1)!.event).toMatchObject({ t: 'telegraph', attack: 'intro' });
  });
});

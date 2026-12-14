import { describe, expect, it } from 'vitest';
import { BOSS_GORILLA_KING as K, PIT_ARENA_R, emptyLandProgress, saltwickPit, type IslandsRuntimeS2C, type LandProgress, type QuestEvent } from '@ahoy/shared';
import { LairEncounter, pitLairSite, realPitSite } from './lair.js';
import { IslandRuntime, type Ashore, type RuntimeHost } from './runtime.js';

const pit = saltwickPit(), M = pit.mound;
function fakeHost(opts: { shove?: boolean } = {}) {
  const progress = new Map<string, LandProgress>(); const claimed = new Set<string>(); const world = new Set<string>();
  const log = { damage: [] as [string, number, string][], sent: [] as [string, IslandsRuntimeS2C][], reports: [] as [string, QuestEvent][], gold: new Map<string, number>(), shoves: [] as [string, number, number][] };
  const state = { ashore: [] as Ashore[] };
  let k = 5;
  const prog = (id: string) => { let p = progress.get(id); if (!p) { p = emptyLandProgress(); progress.set(id, p); } return p; };
  const host: RuntimeHost = {
    ashore: () => state.ashore, progress: prog,
    grantItem: (pid, item, qty) => { const p = prog(pid); p.items[item] = (p.items[item] ?? 0) + qty; },
    grantReward: (pid, rid, b) => { if (claimed.has(pid + rid)) return { ok: false, reason: 'duplicate' }; claimed.add(pid + rid); const p = prog(pid); for (const i of b.items ?? []) p.items[i.item] = (p.items[i.item] ?? 0) + i.qty; p.flags.push(...(b.flags ?? [])); return { ok: true }; },
    addGold: (pid, n) => log.gold.set(pid, (log.gold.get(pid) ?? 0) + n),
    setWorldFlag: f => { const had = world.has(f); world.add(f); return !had; },
    worldFlags: () => [...world], report: (pid, ev) => log.reports.push([pid, ev]),
    damage: (pid, n, src) => log.damage.push([pid, n, src]), send: (pid, m) => log.sent.push([pid, m]),
    rng: () => ((k = (k * 1664525 + 1013904223) >>> 0) / 4294967296),
    ...(opts.shove ? { shove: (pid: string, dx: number, dz: number) => { log.shoves.push([pid, dx, dz]); } } : {}),
  };
  return { host, log, state, prog, world };
}
const at = (id: string, dx = 8, dz = 0): Ashore => ({ id, x: M.x + dx, z: M.z + dz });
const run = (l: LairEncounter, f: ReturnType<typeof fakeHost>, secs: number, dt = 0.1) => { for (let t = 0; t < secs; t += dt) l.step(f.state.ashore, dt); };
const mk = (f: ReturnType<typeof fakeHost>) => new LairEncounter(f.host, K, realPitSite, { stayDown: true });

describe('the pit as a lair site', () => {
  it('is the mound at the pit centre, radius = the arena, no extra margin', () => {
    expect(realPitSite.arena()).toEqual({ x: M.x, z: M.z, r: PIT_ARENA_R }); expect(realPitSite.margin).toBe(0);
    expect(realPitSite.inCave(M.x + 8, M.z)).toBe(true);
    expect(realPitSite.inCave(-5000, -5000)).toBe(false);     // open sea / no island
    expect(pitLairSite(() => ({ x: 1, z: 2, r: 3 })).arena()).toEqual({ x: 1, z: 2, r: 3 });
  });
  it('wakes only for a player on the pit floor, not just outside the arena radius', () => {
    const f = fakeHost(); const l = mk(f);
    f.state.ashore = [at('out', PIT_ARENA_R + 1.5)]; run(l, f, 2); expect(l.state).toBeNull();
    f.state.ashore = [at('far', PIT_ARENA_R + 60)]; run(l, f, 2); expect(l.state).toBeNull();
    f.state.ashore = [at('in', PIT_ARENA_R - 2)]; l.step(f.state.ashore, 0.1); expect(l.state).not.toBeNull();
  });
  it('a player in a cave interior is never part of the fight', () => {
    const f = fakeHost(); const site = { ...pitLairSite(), inCave: () => false };   // what pitLairSite says for cave coordinates
    const l = new LairEncounter(f.host, K, site, { stayDown: true }); f.state.ashore = [at('cave', 3)]; run(l, f, 2); expect(l.state).toBeNull();
  });
});

describe('Gorrak\'s eruption and fight', () => {
  it('wakes with a 7 s intro at the mound, untargetable and silent while he rises', () => {
    const f = fakeHost(); const l = mk(f); f.state.ashore = [at('a')]; l.step(f.state.ashore, 0.1);
    expect(f.log.sent[0]![1]).toMatchObject({ t: 'isl_boss', boss: K.id, x: M.x, z: M.z, maxHp: 600, event: { t: 'telegraph', attack: 'intro', seconds: 7, radius: 0 } });
    expect(l.pos()).toEqual({ x: M.x, z: M.z }); expect(l.bodyRadius).toBe(5.2);
    run(l, f, 6); expect(l.state!.mode).toBe('rising');
    expect(l.onPlayerHit('a', 100)).toBe(0); expect(l.state!.hp).toBe(600);
    expect(f.log.damage).toEqual([]); expect(f.log.sent.filter(([, m]) => m.t === 'isl_boss' && m.event?.t === 'telegraph').length).toBe(1);
    run(l, f, 1.4);   // 7.5 s in: roared
    expect(f.log.sent.some(([, m]) => m.t === 'isl_boss' && m.event?.t === 'phase' && m.event.cue === K.rise.roar)).toBe(true);
    expect(l.onPlayerHit('a', 40)).toBeGreaterThan(0);
  });
  it('fights: marks seize the nearest player and he is thrown away from the mound (never past the arena)', () => {
    const f = fakeHost({ shove: true }); const l = mk(f); f.state.ashore = [at('a', 10, 0)]; l.step(f.state.ashore, 0.1); run(l, f, 7.3);
    let seized = false;
    for (let i = 0; i < 400 && !seized; i++) { l.step(f.state.ashore, 0.1); seized = f.log.damage.some(d => d[2] === 'boss:seize'); }
    expect(seized).toBe(true);
    const sz = f.log.damage.find(d => d[2] === 'boss:seize')!; expect(sz[1]).toBe(10);
    const sh = f.log.shoves.find(s => s[1] > 0)!; expect(sh).toBeTruthy(); expect(Math.hypot(sh[1], sh[2])).toBeCloseTo(6, 3); expect(sh[2]).toBeCloseTo(0, 3);   // straight away from the mound (+x)
  });
  it('a thrown player stops 1 m inside the arena edge; no shove without host support', () => {
    const f = fakeHost({ shove: true }); const l = mk(f); f.state.ashore = [at('a', PIT_ARENA_R - 2, 0)]; l.step(f.state.ashore, 0.1); run(l, f, 7.3);
    for (let i = 0; i < 400 && !f.log.shoves.length; i++) l.step(f.state.ashore, 0.1);
    for (const s of f.log.shoves) expect(PIT_ARENA_R - 2 + s[1]).toBeLessThanOrEqual(PIT_ARENA_R - 1 + 1e-6);
    const g = fakeHost(); const l2 = mk(g); g.state.ashore = [at('a', 10)]; l2.step(g.state.ashore, 0.1); run(l2, g, 40); expect(g.log.damage.length).toBeGreaterThan(0);
  });
  it('rampage lands: a player on the last mark takes the worse of mark and landing once, not both', () => {
    const f = fakeHost(); const l = mk(f); f.state.ashore = [at('a', 10, 0), at('b', -10, 2)]; l.step(f.state.ashore, 0.1); run(l, f, 7.3);
    for (let i = 0; i < 20; i++) l.onPlayerHit('a', 30);   // down to phase 3
    expect(l.state!.phase).toBe(3); f.log.damage.length = 0;
    for (let i = 0; i < 900 && !f.log.damage.some(d => d[2] === 'boss:rampage'); i++) l.step(f.state.ashore, 0.1);
    const r = f.log.damage.filter(d => d[2] === 'boss:rampage'); expect(r.length).toBeGreaterThan(0);
    for (const d of r) expect([12, 14]).toContain(d[1]);
    expect(r.filter(d => d[0] === 'a').length).toBe(1);
  });
  it('defeat: rewards (350 gold, flags), quest report, then he stays down for good', () => {
    const f = fakeHost(); const l = mk(f); f.state.ashore = [at('a'), at('b', 5, 5), at('lurker', -6, 0)]; l.step(f.state.ashore, 0.1); run(l, f, 7.5);
    for (let i = 0; i < 40 && l.state!.mode !== 'dead'; i++) { l.onPlayerHit('a', 100); l.onPlayerHit('b', 100); }
    expect(l.state!.mode).toBe('dead'); expect(f.world.has('flag_gorilla_king_down')).toBe(true);
    expect(f.prog('a').flags).toContain('flag_gorilla_king_down'); expect(f.log.gold.get('a')).toBe(350); expect(f.log.gold.get('lurker')).toBeUndefined();
    expect(f.log.reports.filter(r => r[1].kind === 'boss')[0]![1]).toMatchObject({ kind: 'boss', target: 'boss_gorilla_king' });
    expect(l.pos()).toBeNull();
    f.state.ashore = []; run(l, f, 21); expect(l.state).toBeNull();
    f.state.ashore = [at('a')]; run(l, f, 3); expect(l.state).toBeNull();   // stayDown: the world flag keeps him buried
  });
  it('resets 20 s after nobody is inside, to full health and a fresh eruption', () => {
    const f = fakeHost(); const l = mk(f); f.state.ashore = [at('a')]; l.step(f.state.ashore, 0.1); run(l, f, 8); l.onPlayerHit('a', 100);
    f.state.ashore = []; run(l, f, 19); expect(l.state).not.toBeNull(); run(l, f, 2); expect(l.state).toBeNull();
    f.state.ashore = [at('a')]; l.step(f.state.ashore, 0.1); expect(l.state).toMatchObject({ hp: 600, mode: 'rising' });
  });
  it('is the third lair of the runtime and shares its stepping', () => {
    const f = fakeHost(); const rt = new IslandRuntime(f.host, undefined, undefined, realPitSite); f.state.ashore = [at('a')];
    rt.step(0.1); expect(rt.pit.state).not.toBeNull(); expect(rt.lairs).toContain(rt.pit); expect(rt.lair.state).toBeNull(); expect(rt.hollow.state).toBeNull();
  });
});

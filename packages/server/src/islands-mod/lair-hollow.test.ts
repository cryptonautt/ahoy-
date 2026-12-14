import { describe, expect, it } from 'vitest';
import { BOSS_BLACKWING_EMPRESS as E, BOSS_KILLER_CROC as G, KILLER_CROC_DOWN_FLAG, emptyLandProgress, type IslandsRuntimeS2C, type LandProgress, type QuestEvent } from '@ahoy/shared';
import { LairEncounter, type LairSite } from './lair.js';
import { IslandRuntime, type Ashore, type RuntimeHost } from './runtime.js';

// Two lairs side by side in one fake world: the Empress's altar and Gorgath's hollow, each with its own arena and cave.
const EA = { x: -900, z: -1200, r: 12 }, GA = { x: -300, z: -1200, r: 34 };
const site = (a: typeof EA): LairSite => ({ arena: () => a, inCave: (x, z) => Math.abs(x - a.x) < 60 && Math.abs(z - a.z) < 60 });

function fakeHost() {
  const progress = new Map<string, LandProgress>(); const claimed = new Set<string>(); const world = new Set<string>();
  const log = { damage: [] as [string, number, string][], sent: [] as [string, IslandsRuntimeS2C][], reports: [] as [string, QuestEvent][], gold: new Map<string, number>() };
  const state = { ashore: [] as Ashore[] };
  let k = 11;
  const prog = (id: string) => { let p = progress.get(id); if (!p) { p = emptyLandProgress(); progress.set(id, p); } return p; };
  const host: RuntimeHost = {
    ashore: () => state.ashore, progress: prog,
    grantItem: (pid, item, qty) => { const p = prog(pid); p.items[item] = (p.items[item] ?? 0) + qty; },
    grantReward: (pid, rid, b) => { if (claimed.has(pid + rid)) return { ok: false, reason: 'duplicate' }; claimed.add(pid + rid); const p = prog(pid); p.flags.push(...(b.flags ?? [])); return { ok: true }; },
    addGold: (pid, n) => log.gold.set(pid, (log.gold.get(pid) ?? 0) + n),
    setWorldFlag: f => { const had = world.has(f); world.add(f); return !had; },
    worldFlags: () => [...world], report: (pid, ev) => log.reports.push([pid, ev]),
    damage: (pid, n, src) => log.damage.push([pid, n, src]), send: (pid, m) => log.sent.push([pid, m]),
    rng: () => ((k = (k * 1664525 + 1013904223) >>> 0) / 4294967296),
  };
  return { host, log, state, world };
}
const at = (id: string, a: typeof EA, dx = 0, dz = 0): Ashore => ({ id, x: a.x + dx, z: a.z + dz });

describe('two lairs side by side', () => {
  it('each wakes only for players in its own cave and names its own boss', () => {
    const f = fakeHost(); const rt = new IslandRuntime(f.host, site(EA), site(GA));
    f.state.ashore = [at('g', GA, 5)];
    rt.step(0.1);
    expect(rt.hollow.state).not.toBeNull(); expect(rt.lair.state).toBeNull();
    expect(f.log.sent.every(([, m]) => m.t === 'isl_boss' && m.boss === G.id)).toBe(true);
    expect(f.log.sent[0]![1]).toMatchObject({ x: GA.x, z: GA.z, event: { t: 'telegraph', attack: 'intro' }, maxHp: 700 });
    f.state.ashore = [at('g', GA, 5), at('e', EA, 2)]; rt.step(0.1);
    expect(rt.lair.state).not.toBeNull(); expect(rt.lairs).toHaveLength(4);
    // each boss starts at his arena centre and has barely stepped toward his player (0.1 s of walking, 3-3.5 m/s)
    for (const [l, A] of [[rt.lair, EA], [rt.hollow, GA]] as const) expect(Math.hypot(l.pos()!.x - A.x, l.pos()!.z - A.z)).toBeLessThan(0.5);
  });
  it('a player at one lair cannot hit the other boss, and the hollow boss is only for those inside the arena + 3 m', () => {
    const f = fakeHost(); const rt = new IslandRuntime(f.host, site(EA), site(GA));
    f.state.ashore = [at('g', GA, 5), at('e', EA, 2), { id: 'edge', x: GA.x + GA.r + 20, z: GA.z }];
    rt.step(0.1);
    expect(rt.hollow.onPlayerHit('e', 50)).toBe(0); expect(rt.lair.onPlayerHit('g', 50)).toBe(0);
    expect(rt.hollow.onPlayerHit('edge', 50)).toBe(0); expect(rt.hollow.onPlayerHit('g', 50)).toBeGreaterThan(0);
  });
  it('Gorgath: strikes by radius, hits only players in range, sets his flag, pays once, and stays down; the Empress still rises again', () => {
    const f = fakeHost(); const hollow = new LairEncounter(f.host, G, site(GA), { stayDown: true });
    f.state.ashore = [at('near', GA, 3), at('far', GA, 20)];
    hollow.step(f.state.ashore, 0.1);
    for (let t = 0; t < 12; t += 0.1) hollow.step(f.state.ashore, 0.1);
    const hits = f.log.damage; expect(hits.length).toBeGreaterThan(0);
    expect(hits.every(h => h[0] === 'near')).toBe(true);   // 'far' (20 m) is out of every burst
    expect(hits.some(h => h[2] === 'boss:overhead_slam' && h[1] === 16)).toBe(true);
    for (let i = 0; i < 40 && hollow.state!.mode !== 'dead'; i++) hollow.onPlayerHit('near', 200);
    expect(hollow.state!.mode).toBe('dead');
    expect(f.world.has(KILLER_CROC_DOWN_FLAG)).toBe(true); expect(f.log.gold.get('near')).toBe(400);
    expect(f.log.reports.some(r => r[0] === 'near' && r[1].kind === 'boss' && (r[1] as { target: string }).target === G.id)).toBe(true);
    f.state.ashore = []; for (let t = 0; t < 21; t += 0.5) hollow.step(f.state.ashore, 0.5); expect(hollow.state).toBeNull();
    f.state.ashore = [at('near', GA, 3)]; hollow.step(f.state.ashore, 0.1); expect(hollow.state).toBeNull();   // stays down
    const emp = new LairEncounter(f.host, E, site(EA)); f.state.ashore = [at('x', EA)]; emp.step(f.state.ashore, 0.1); expect(emp.state).not.toBeNull();   // default lairs still rise (flag irrelevant)
  });
  it('earthshaker marks hurt only players standing on the cracks', () => {
    const f = fakeHost(); const hollow = new LairEncounter(f.host, G, site(GA));
    f.state.ashore = [at('stay', GA, 0, 12), at('other', GA, 14, 0), at('third', GA, -30, 0)];   // the two nearest get a crack each
    hollow.step(f.state.ashore, 0.1);
    for (let i = 0; i < 20 && hollow.state!.phase < 2; i++) hollow.onPlayerHit('stay', 200);
    expect(hollow.state!.phase).toBe(2);
    f.log.damage.length = 0;
    for (let t = 0; t < 60; t += 0.1) hollow.step(f.state.ashore, 0.1);
    const shakes = f.log.damage.filter(d => d[2] === 'boss:earthshaker');
    expect(shakes.length).toBeGreaterThan(0); expect(shakes.some(s => s[0] === 'stay') && shakes.some(s => s[0] === 'other')).toBe(true); expect(shakes.every(s => s[1] === 11 && s[0] !== 'third')).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import { BOSS_BLACKWING_EMPRESS as E, emptyLandProgress, type IslandsRuntimeS2C, type LandProgress, type QuestEvent } from '@ahoy/shared';
import { LairEncounter, type LairSite } from './lair.js';
import { IslandRuntime, type Ashore, type RuntimeHost } from './runtime.js';

const ARENA = { x: -900, z: -1200, r: 12 };
const siteWith = (arena: typeof ARENA | null): LairSite => ({ arena: () => arena, inCave: (x, z) => Math.abs(x - ARENA.x) < 60 && Math.abs(z - ARENA.z) < 60 });

function fakeHost() {
  const progress = new Map<string, LandProgress>(); const claimed = new Set<string>(); const world = new Set<string>();
  const log = { damage: [] as [string, number, string][], sent: [] as [string, IslandsRuntimeS2C][], reports: [] as [string, QuestEvent][], gold: new Map<string, number>() };
  const state = { ashore: [] as Ashore[] };
  let k = 7;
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
  };
  return { host, log, state, prog, world };
}
const at = (id: string, dx = 0, dz = 0): Ashore => ({ id, x: ARENA.x + dx, z: ARENA.z + dz });
const run = (l: LairEncounter, f: ReturnType<typeof fakeHost>, secs: number, dt = 0.1) => { for (let t = 0; t < secs; t += dt) l.step(f.state.ashore, dt); };

describe('LairEncounter (Blackwing Empress)', () => {
  it('stays asleep without players in the cave, and with no cave at all', () => {
    const f = fakeHost(); const l = new LairEncounter(f.host, E, siteWith(ARENA));
    f.state.ashore = [{ id: 'island', x: 100, z: 760 }, { id: 'edge', x: ARENA.x + ARENA.r + 20, z: ARENA.z }];   // on the island; in the cave but far from the arena
    run(l, f, 3); expect(l.state).toBeNull();
    const none = new LairEncounter(f.host, E, siteWith(null)); f.state.ashore = [at('a')]; run(none, f, 3); expect(none.state).toBeNull(); expect(none.pos()).toBeNull();
  });
  it('wakes with an intro for players inside, at the arena centre', () => {
    const f = fakeHost(); const l = new LairEncounter(f.host, E, siteWith(ARENA)); f.state.ashore = [at('a', 3)];
    l.step(f.state.ashore, 0.1);
    expect(l.state).not.toBeNull(); expect(l.pos()).toEqual({ x: ARENA.x, z: ARENA.z });
    expect(f.log.sent[0]![1]).toMatchObject({ t: 'isl_boss', boss: E.id, x: ARENA.x, z: ARENA.z, event: { t: 'telegraph', attack: 'intro' } });
    expect(l.state!.maxHp).toBe(360);
  });
  it('locks orbs on the players, and hurts only whoever is still on a mark at the strike', () => {
    const f = fakeHost(); const l = new LairEncounter(f.host, E, siteWith(ARENA));
    f.state.ashore = [at('stay', 3, 0), at('mover', -3, 0), at('safe', 0, 11)];
    // run until the first telegraph, then move one player away before the strike.
    let tel: Extract<IslandsRuntimeS2C, { t: 'isl_boss' }> | undefined;
    for (let i = 0; i < 100 && !tel; i++) { l.step(f.state.ashore, 0.1); tel = f.log.sent.map(s => s[1]).find((m): m is Extract<IslandsRuntimeS2C, { t: 'isl_boss' }> => m.t === 'isl_boss' && m.event?.t === 'telegraph' && m.event.attack === 'light_orbs'); }
    const ev = tel!.event as Extract<NonNullable<typeof tel>['event'], { t: 'telegraph' }>;
    expect(ev.marks).toHaveLength(3);
    for (const p of f.state.ashore) expect(ev.marks!.some(m => Math.hypot(m.x - p.x, m.z - p.z) < 0.001)).toBe(true);   // each player is marked
    f.state.ashore = f.state.ashore.map(p => p.id === 'mover' ? { ...p, x: p.x - 6 } : p);   // walks off its mark
    run(l, f, 1.5);
    const hits = f.log.damage.filter(d => d[2] === 'boss:light_orbs');
    expect(hits.find(h => h[0] === 'stay')?.[1]).toBe(9);
    expect(hits.some(h => h[0] === 'mover')).toBe(false);
    expect(hits.some(h => h[0] === 'safe')).toBe(true);   // marked too, and did not move
  });
  it('phase 3 nova hurts inside 7 m of her and spares those outside', () => {
    const f = fakeHost(); const l = new LairEncounter(f.host, E, siteWith(ARENA));
    f.state.ashore = [at('near', 2, 0), at('far', 11, 0)];
    l.step(f.state.ashore, 0.1);
    for (let i = 0; i < 6; i++) l.onPlayerHit('near', 75);   // 450 raw: well into phase 3
    expect(l.state!.phase).toBe(3);
    f.log.damage.length = 0; run(l, f, 90);
    const nova = f.log.damage.filter(d => d[2] === 'boss:radiant_nova');
    expect(nova.length).toBeGreaterThan(0); expect(nova.every(n => n[0] === 'near' && n[1] === 12)).toBe(true);
  });
  it('only players in the arena can hit her, one hit is capped, and hits credit contributors', () => {
    const f = fakeHost(); const l = new LairEncounter(f.host, E, siteWith(ARENA)); f.state.ashore = [at('a'), { id: 'x', x: 0, z: 0 }];
    l.step(f.state.ashore, 0.1);
    expect(l.onPlayerHit('x', 50)).toBe(0); expect(l.onPlayerHit('nobody', 50)).toBe(0);
    expect(l.onPlayerHit('a', 99999)).toBeLessThanOrEqual(300); expect(l.state!.hp).toBeGreaterThan(0);
  });
  it('defeat: pays each contributor once, sets the world flag, reports the quest event; then re-arms after everyone leaves', () => {
    const f = fakeHost(); const l = new LairEncounter(f.host, E, siteWith(ARENA));
    f.state.ashore = [at('a'), at('b', 2), at('lurker', -2)];
    l.step(f.state.ashore, 0.1);
    for (let i = 0; i < 20 && l.state!.mode !== 'dead'; i++) { l.onPlayerHit('a', 200); l.onPlayerHit('b', 100); }
    expect(l.state!.mode).toBe('dead');
    expect(f.world.has('flag_empress_down')).toBe(true);
    expect(f.prog('a').flags).toContain('flag_empress_down'); expect(f.prog('b').flags).toContain('flag_empress_down');
    expect(f.prog('lurker').flags).toEqual([]);
    expect(f.log.gold.get('a')).toBe(300); expect(f.log.gold.get('lurker')).toBeUndefined();
    expect(f.log.reports.filter(r => r[1].kind === 'boss').map(r => r[0]).sort()).toEqual(['a', 'b']);
    expect(f.log.reports[0]![1]).toMatchObject({ kind: 'boss', target: E.id });
    expect(l.pos()).toBeNull(); expect(l.onPlayerHit('a', 50)).toBe(0);
    run(l, f, 3); expect(l.state!.mode).toBe('dead');            // stays down while people are there
    f.state.ashore = []; run(l, f, 21); expect(l.state).toBeNull();   // everyone left: she may rise again
    f.state.ashore = [at('a')]; l.step(f.state.ashore, 0.1); expect(l.state!.hp).toBe(l.state!.maxHp);
    // the reward is once per player
    for (let i = 0; i < 20 && l.state!.mode !== 'dead'; i++) l.onPlayerHit('a', 200);
    expect(f.log.gold.get('a')).toBe(300);
  });
  it('resets to full health when everyone leaves', () => {
    const f = fakeHost(); const l = new LairEncounter(f.host, E, siteWith(ARENA)); f.state.ashore = [at('a')];
    l.step(f.state.ashore, 0.1); l.onPlayerHit('a', 100); f.state.ashore = []; run(l, f, 21);
    expect(l.state).toBeNull();
  });
  it('is wired into IslandRuntime.step (the real runtime drives it)', () => {
    const f = fakeHost(); const rt = new IslandRuntime(f.host, siteWith(ARENA)); f.state.ashore = [at('a')];
    rt.step(0.1); expect(rt.lair.state).not.toBeNull(); expect(rt.bossState).toBeNull();
  });
});

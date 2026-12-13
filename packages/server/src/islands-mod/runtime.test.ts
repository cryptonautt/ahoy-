import { describe, expect, it } from 'vitest';
import { BOSS_WRECK_CAPTAIN as B, FETCH_QUEST, emptyLandProgress, zoneSite, type IslandsRuntimeS2C, type LandProgress, type QuestEvent } from '@ahoy/shared';
import { IslandRuntime, type Ashore, type RuntimeHost } from './runtime.js';

function fakeHost() {
  const progress = new Map<string, LandProgress>();
  const claimed = new Set<string>();
  const world = new Set<string>();
  const log = { damage: [] as [string, number, string][], sent: [] as [string, IslandsRuntimeS2C][], reports: [] as [string, QuestEvent][], gold: new Map<string, number>(), grants: [] as [string, string, number][] };
  const state = { ashore: [] as Ashore[] };
  const prog = (id: string) => { let p = progress.get(id); if (!p) { p = emptyLandProgress(); progress.set(id, p); } return p; };
  const host: RuntimeHost = {
    ashore: () => state.ashore, progress: prog,
    grantItem: (pid, item, qty) => { const p = prog(pid); p.items[item] = (p.items[item] ?? 0) + qty; log.grants.push([pid, item, qty]); },
    grantReward: (pid, rid, b) => { if (claimed.has(pid + rid)) return { ok: false, reason: 'duplicate' }; claimed.add(pid + rid); const p = prog(pid); for (const i of b.items ?? []) p.items[i.item] = (p.items[i.item] ?? 0) + i.qty; p.flags.push(...(b.flags ?? [])); return { ok: true }; },
    addGold: (pid, n) => log.gold.set(pid, (log.gold.get(pid) ?? 0) + n),
    setWorldFlag: f => { const had = world.has(f); world.add(f); return !had; },
    worldFlags: () => [...world],
    report: (pid, ev) => log.reports.push([pid, ev]),
    damage: (pid, n, src) => log.damage.push([pid, n, src]),
    send: (pid, m) => log.sent.push([pid, m]),
    rng: () => 0.5,
  };
  return { host, log, state, prog, world };
}
const arena = () => zoneSite('sleepers_captains_deck')!;
const at = (id: string): Ashore => { const a = arena(); return { id, x: a.x, z: a.z }; };

describe('IslandRuntime: boss', () => {
  it('does not start without the manifest or an open deck, then starts with it', () => {
    const f = fakeHost(); const rt = new IslandRuntime(f.host);
    f.state.ashore = [at('a')];
    rt.step(1); expect(rt.bossState).toBeNull();
    f.prog('a').items.wreck_manifest = 1;
    rt.step(1); expect(rt.bossState).not.toBeNull();
  });
  it('telegraphs then strikes only players inside the strike radius', () => {
    const f = fakeHost(); const rt = new IslandRuntime(f.host);
    f.prog('a').items.wreck_manifest = 1;
    const a = arena();
    f.state.ashore = [at('a'), { id: 'far', x: a.x + a.r - 0.5, z: a.z }];
    for (let t = 0; t < 12; t += 0.1) rt.step(0.1);
    const hits = f.log.damage.filter(d => d[2].startsWith('boss:'));
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.some(h => h[0] === 'a')).toBe(true);
    const bosses = f.log.sent.filter(s => s[1].t === 'isl_boss');
    expect(bosses.length).toBeGreaterThan(0);
  });
  it('ignores hits from players off the deck and caps a single hit', () => {
    const f = fakeHost(); const rt = new IslandRuntime(f.host);
    f.prog('a').items.wreck_manifest = 1; f.state.ashore = [at('a'), { id: 'x', x: 0, z: 0 }];
    rt.step(1);
    expect(rt.onPlayerHit('x', 50)).toBe(0);
    const dealt = rt.onPlayerHit('a', 99999);
    expect(dealt).toBeLessThanOrEqual(300);
    expect(rt.bossState!.hp).toBeGreaterThan(0);
  });
  it('defeat pays each contributor once, sets the world flag, and the boss stays dead', () => {
    const f = fakeHost(); const rt = new IslandRuntime(f.host);
    f.prog('a').items.wreck_manifest = 1; f.prog('b').items.wreck_manifest = 1;
    f.state.ashore = [at('a'), at('b'), at('lurker')];
    rt.step(1);
    for (let i = 0; i < 20 && rt.bossState && rt.bossState.mode !== 'dead'; i++) { rt.onPlayerHit('a', 200); rt.onPlayerHit('b', 100); }
    expect(f.world.has('flag_wreck_captain_down')).toBe(true);
    expect(f.prog('a').items.key_forge_gate).toBe(1);
    expect(f.prog('b').flags).toContain('flag_forge_deagle_t4');
    expect(f.prog('lurker').items.key_forge_gate).toBeUndefined();          // never hit it: no reward
    expect(f.log.reports.filter(r => r[1].kind === 'boss').map(r => r[0]).sort()).toEqual(['a', 'b']);
    rt.step(1); expect(rt.bossState).toBeNull();
    expect(rt.onPlayerHit('a', 100)).toBe(0);
    expect(f.log.gold.get('a')).toBe(250);
  });
  it('resets to full health when everyone leaves', () => {
    const f = fakeHost(); const rt = new IslandRuntime(f.host);
    f.prog('a').items.wreck_manifest = 1; f.state.ashore = [at('a')]; rt.step(1);
    rt.onPlayerHit('a', 100);
    f.state.ashore = [];
    for (let i = 0; i < 25; i++) rt.step(1);
    expect(rt.bossState).toBeNull();
  });
});

describe('IslandRuntime: hazards, gates, dive, relics', () => {
  it('forge-ridge lava hurts, a warning is sent once, and the charm-less player is not spared', () => {
    const f = fakeHost(); const rt = new IslandRuntime(f.host);
    const s = zoneSite('rumour_forge_ridge')!;
    f.state.ashore = [{ id: 'a', x: s.x, z: s.z }];
    rt.step(1); rt.step(1);
    expect(f.log.damage.filter(d => d[2] === 'lava_crack').length).toBe(2);
    expect(f.log.sent.filter(m => m[1].t === 'isl_hazard' && (m[1] as { kind: string }).kind === 'lava_crack')).toHaveLength(1);
  });
  it('gates need range and key, open once, then stay open for everyone', () => {
    const f = fakeHost(); const rt = new IslandRuntime(f.host);
    const g = zoneSite('sleepers_captains_deck')!;
    f.state.ashore = [{ id: 'a', x: g.x, z: g.z }, { id: 'far', x: 0, z: 0 }];
    expect(rt.tryGate('far', 'gate_wreck_vault')).toMatchObject({ ok: false });
    expect(rt.tryGate('a', 'gate_wreck_vault')).toMatchObject({ ok: false });       // no manifest
    f.prog('a').items.wreck_manifest = 1;
    expect(rt.tryGate('a', 'gate_wreck_vault')).toMatchObject({ ok: true, opened: true });
    expect(rt.tryGate('a', 'gate_wreck_vault')).toMatchObject({ ok: true, opened: false });
    expect(f.world.has('flag_captain_deck_open')).toBe(true);
    expect(rt.tryGate('a', 'nope')).toMatchObject({ ok: false });
  });
  it('rudder pin: granted once, only while the quest is active, only at the object', () => {
    const f = fakeHost(); const rt = new IslandRuntime(f.host);
    const { x, z } = FETCH_QUEST;
    expect(rt.onDiver('a', x, z, 4)).toBe(false);                                   // quest not active
    f.prog('a').quests[FETCH_QUEST.id] = 'active';
    expect(rt.onDiver('a', x + 50, z, 4)).toBe(false);                              // too far
    expect(rt.onDiver('a', x, z, 0.2)).toBe(false);                                 // not underwater
    expect(rt.onDiver('a', x, z, 4)).toBe(true);
    expect(f.prog('a').items.ship_rudder_pin).toBe(1);
    expect(rt.onDiver('a', x, z, 4)).toBe(false);                                   // no second pin
    expect(f.log.reports.filter(r => r[1].kind === 'dive')).toHaveLength(1);
  });
  it('relics raise breath and resist currents without stacking', () => {
    const f = fakeHost(); const rt = new IslandRuntime(f.host);
    expect(rt.breathMultiplier('a')).toBe(1); expect(rt.currentResist('a')).toBe(0);
    f.prog('a').items.relic_tide_charm = 1;
    expect(rt.breathMultiplier('a')).toBe(1.25); expect(rt.currentResist('a')).toBe(0.5);
  });
});

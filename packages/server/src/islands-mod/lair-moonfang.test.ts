import { describe, expect, it } from 'vitest';
import { BOSS_MOONFANG as D, MOONFANG_CAVE_ID, MOONFANG_DOWN_FLAG, MOONFANG_ID, moonfangArena, emptyLandProgress, validateBossData, type IslandsRuntimeS2C, type LandProgress, type QuestEvent } from '@ahoy/shared';
import { LairEncounter, moonfangLairSite } from './lair.js';
import { IslandRuntime, type Ashore, type RuntimeHost } from './runtime.js';

const A = moonfangArena()!;
function fakeHost() {
  const progress = new Map<string, LandProgress>(); const claimed = new Set<string>(); const world = new Set<string>();
  const log = { damage: [] as [string, number, string][], sent: [] as [string, IslandsRuntimeS2C][], reports: [] as [string, QuestEvent][], gold: new Map<string, number>() };
  const state = { ashore: [] as Ashore[] };
  let k = 5;
  const prog = (id: string) => { let p = progress.get(id); if (!p) { p = emptyLandProgress(); progress.set(id, p); } return p; };
  const host: RuntimeHost = {
    ashore: () => state.ashore, progress: prog,
    grantItem: (pid, item, qty) => { const p = prog(pid); p.items[item] = (p.items[item] ?? 0) + qty; },
    grantReward: (pid, rid, b) => { if (claimed.has(pid + rid)) return { ok: false, reason: 'duplicate' }; claimed.add(pid + rid); const p = prog(pid); for (const i of b.items ?? []) p.items[i.item] = (p.items[i.item] ?? 0) + i.qty; return { ok: true }; },
    addGold: (pid, n) => log.gold.set(pid, (log.gold.get(pid) ?? 0) + n),
    setWorldFlag: f => { const had = world.has(f); world.add(f); return !had; },
    worldFlags: () => [...world], report: (pid, ev) => log.reports.push([pid, ev]),
    damage: (pid, n, src) => log.damage.push([pid, n, src]), send: (pid, m) => log.sent.push([pid, m]),
    rng: () => ((k = (k * 1664525 + 1013904223) >>> 0) / 4294967296),
  };
  return { host, log, state, prog, world };
}
const at = (id: string, dx = 8, dz = 0): Ashore => ({ id, x: A.x + dx, z: A.z + dz });
const run = (l: LairEncounter, f: ReturnType<typeof fakeHost>, secs: number, dt = 0.1) => { for (let t = 0; t < secs; t += dt) l.step(f.state.ashore, dt); };
const mk = (f: ReturnType<typeof fakeHost>) => new LairEncounter(f.host, D, moonfangLairSite, { stayDown: true });
const bossMsgs = (f: ReturnType<typeof fakeHost>) => f.log.sent.map(([, m]) => m).filter((m): m is Extract<IslandsRuntimeS2C, { t: 'isl_boss' }> => m.t === 'isl_boss');

describe('Fenrath the Moonfang as boss data', () => {
  it('passes the fairness validator and is bound to Turtle Cove\'s cave', () => {
    expect(validateBossData([D])).toEqual([]); expect(D.id).toBe(MOONFANG_ID); expect(MOONFANG_CAVE_ID).toContain('moonfang_den');
    expect(D.reward.playerFlags).toContain(MOONFANG_DOWN_FLAG);
  });
  it('is the toughest boss, with a growing attack list', () => {
    expect(D.hp).toBeGreaterThanOrEqual(800); expect(D.phases).toHaveLength(3);
    expect(D.phases[2]!.attacks).toContain('moon_leap'); expect(D.phases[0]!.attacks).not.toContain('whirlwind');
    expect(D.attacks.moon_leap!.chain).toBe('claw_slash'); expect(D.attacks.frenzy_claw!.chain).toBe('frenzy_maul');
  });
});

describe('Fenrath the Moonfang lair', () => {
  it('is the cave arena, and the runtime lists it as the fourth lair', () => {
    expect(moonfangLairSite.arena()).toEqual(A);
    const f = fakeHost(); const rt = new IslandRuntime(f.host); expect(rt.lairs).toHaveLength(4); expect(rt.lairs[3]).toBe(rt.moonfang);
  });
  it('wakes for a player in the arena with a 4 s intro, untargetable and silent while he rises, then roars', () => {
    const f = fakeHost(); const l = mk(f); f.state.ashore = [at('a')]; l.step(f.state.ashore, 0.1);
    expect(bossMsgs(f)[0]).toMatchObject({ boss: MOONFANG_ID, maxHp: D.hp, event: { t: 'telegraph', attack: 'intro', seconds: 4, radius: 0 } });
    run(l, f, 3); expect(l.state!.mode).toBe('rising'); expect(l.onPlayerHit('a', 100)).toBe(0); expect(l.state!.hp).toBe(D.hp); expect(f.log.damage).toEqual([]);
    run(l, f, 1.4);
    expect(bossMsgs(f).some(m => m.event?.t === 'phase' && m.event.cue === D.rise.roar)).toBe(true); expect(l.onPlayerHit('a', 40)).toBeGreaterThan(0);
  });
  it('slashes within a few seconds of waking, with the burst radius round him, and damages the player in it', () => {
    const f = fakeHost(); const l = mk(f); f.state.ashore = [at('a', 3)]; run(l, f, 14);
    const tel = bossMsgs(f).find(m => m.event?.t === 'telegraph' && m.event.attack !== 'intro'); expect(tel).toBeTruthy();
    const strike = bossMsgs(f).find(m => m.event?.t === 'strike'); expect(strike).toBeTruthy();
    expect(f.log.damage.length).toBeGreaterThan(0);
  });
  it('dies for good: the flag is set, the player is rewarded and he never wakes again', () => {
    const f = fakeHost(); const l = mk(f); f.state.ashore = [at('a', 3)]; run(l, f, 5);
    for (let i = 0; i < 300 && l.state && l.state.mode !== 'dead'; i++) { l.onPlayerHit('a', 60); l.step(f.state.ashore, 0.1); }
    expect(f.world.has(MOONFANG_DOWN_FLAG)).toBe(true); expect(bossMsgs(f).some(m => m.event?.t === 'defeated')).toBe(true); expect((f.log.gold.get('a') ?? 0)).toBeGreaterThanOrEqual(D.reward.gold);
    const before = f.log.sent.length; run(l, f, 400); f.state.ashore = [at('b', 2)]; run(l, f, 10);
    expect(f.log.sent.slice(before).filter(([, m]) => m.t === 'isl_boss' && m.event?.t === 'telegraph').length).toBe(0);
  });
});

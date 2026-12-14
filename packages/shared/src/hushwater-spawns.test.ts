import { describe, expect, it } from 'vitest';
import { ENEMIES, HUSHWATER_TUNING as H, KILLER_CROC_DOWN_FLAG, validateEnemy, validateEnemyTable } from './combat/enemies.js';
import { makeRng, newDefender, newEnemyAi, stepEnemy } from './combat/rules.js';
import { groundY, islandById, landAt } from './islands.js';
import { waterfallOf } from './hushwater.js';
import { pierOf } from './docking.js';
import { islandLayout, pushOutOfStructures } from './settlements.js';
import { LOOT_BY_ID } from './islands-mod/items.js';
import { BOSS_KILLER_CROC as G, BOSSES, bossById, bossRewardBundle, createBoss, damageBoss, pickMarks, stepBoss, validateBossData, type BossEvent } from './islands-mod/boss.js';
import { ECHO_HOLLOW_ID, KILLER_CROC_ID, echoArena } from './hushwater-lair.js';
import { hushwaterGuardPost, hushwaterSpawnPlan } from './hushwater-spawns.js';
import { ENEMY_ARCHETYPES } from './mod/contract.js';

describe('croc archetype', () => {
  const c = ENEMIES.croc;
  it('is valid and registered', () => { expect(validateEnemy(c)).toEqual([]); expect(validateEnemyTable()).toEqual([]); expect(ENEMY_ARCHETYPES).toContain('croc'); });
  it('is a four-legged ambush predator with the asked numbers', () => {
    expect(c.kit.animal).toBe('croc');
    expect([c.hp, c.armor, c.poise]).toEqual([40, 0.1, 6]);
    expect(c.perception.sightRange).toBe(7); expect(c.perception.hearRange).toBe(6); expect(c.perception.loseSec).toBe(3.5);
    expect(c.pursue).toEqual({ keepRange: 10, giveUpRange: 16 });
    expect(c.chaseSpeed).toBe(5.2); expect(c.chaseSpeed).toBeGreaterThan(2.5); expect(c.chaseSpeed).toBeLessThan(7.5);   // faster than a walk, slower than a run
    expect(c.wander).toBeUndefined();
  });
  it('has a bite and a death roll', () => {
    const bite = c.attacks.find(a => a.id === 'bite')!, roll = c.attacks.find(a => a.id === 'death_roll')!;
    expect(bite).toMatchObject({ kind: 'melee', windupSec: 0.45, reach: 1.6, halfArc: 0.7, damage: 9, recoverSec: 0.8 });
    expect(roll).toMatchObject({ kind: 'pounce', windupSec: 0.8, damage: 13, knockback: 1.2 });
    expect(roll.minDist).toBeGreaterThan(bite.reach);
  });
  it('wakes at 7 m, chases while the player stays within ~10 m and gives up past 16 m', () => {
    const run = (playerDist: (t: number) => number, secs: number) => {
      const ai = newEnemyAi({ x: 0, z: 0 }, 0), self = newDefender({ maxHp: c.hp, armor: 0, poise: c.poise, shielded: false, pos: ai.pos, heading: 0 }), rng = makeRng(3);
      const states: string[] = []; let maxAway = 0;
      for (let t = 0; t < secs; t += 0.05) { stepEnemy(ai, c, self, 0.05, { target: { x: 0, z: playerDist(t) }, occluded: false, noises: [] }, rng); states.push(ai.state); maxAway = Math.max(maxAway, Math.hypot(ai.pos.x, ai.pos.z)); }
      return { ai, states, maxAway };
    };
    expect(run(() => 8.5, 3).states.every(s => s === 'idle')).toBe(true);                       // outside the 7 m wake distance: stays asleep
    expect(run(() => 6.5, 3).states).toContain('approach');                                   // inside: wakes
    // Player wakes it at 6 m then backs off to 12 m (still within 16 m): it keeps chasing.
    const kept = run(t => (t < 1 ? 6 : 12), 4); expect(kept.states.at(-1)).not.toBe('idle'); expect(kept.states.at(-1)).not.toBe('return');
    // Player flees beyond 16 m: gives up and heads home (and ends resting at home).
    const gone = run(t => (t < 1 ? 6 : 30), 3); expect(gone.states).toContain('return');
    const home = run(t => (t < 1 ? 6 : 30), 40); expect(home.states.at(-1)).toBe('idle'); expect(Math.hypot(home.ai.pos.x, home.ai.pos.z)).toBeLessThan(0.5);
  });
  it('gives up after loseSec when the player is out of its sight range', () => {
    const ai = newEnemyAi({ x: 0, z: 0 }, 0), self = newDefender({ maxHp: c.hp, armor: 0, poise: c.poise, shielded: false, pos: ai.pos, heading: 0 }), rng = makeRng(5);
    for (let t = 0; t < 1.5; t += 0.05) stepEnemy(ai, c, self, 0.05, { target: { x: 0, z: 5 }, occluded: false, noises: [] }, rng);
    expect(ai.state).not.toBe('idle');
    let returnedAt = -1;
    for (let t = 0; t < 8; t += 0.05) { stepEnemy(ai, c, self, 0.05, { target: { x: 0, z: 11 }, occluded: true, noises: [] }, rng); if (ai.state === 'return') { returnedAt = t; break; } }
    expect(returnedAt).toBeGreaterThan(3); expect(returnedAt).toBeLessThan(4.5);
  });
  it('drops from its own loot table', () => { expect(LOOT_BY_ID.get(c.lootTable)?.source).toBe('enemy'); expect(c.lootTable).toBe('enemy.hushwater_croc'); });
});

describe('croc_brute (the Killer Croc guard)', () => {
  const b = ENEMIES.croc_brute;
  it('is valid, upright and lumbering', () => {
    expect(validateEnemy(b)).toEqual([]); expect(ENEMY_ARCHETYPES).toContain('croc_brute');
    expect(b.kit.animal).toBe('killer_croc');
    expect([b.hp, b.armor, b.poise, b.moveSpeed, b.chaseSpeed]).toEqual([140, 0.25, 14, 1.3, 3.6]);
    expect(b.chaseSpeed).toBeLessThan(7.5);
    expect(b.perception.sightRange).toBe(16); expect(b.callRadius).toBe(12); expect(b.blockChance).toBe(0); expect(b.flanks).toBe(false);
    expect(LOOT_BY_ID.get(b.lootTable)?.source).toBe('enemy'); expect(b.lootTable).toBe('enemy.hushwater_croc_guard');
  });
  it('fights with big arm swings', () => {
    expect(b.attacks.map(a => a.id)).toEqual(['overhead_slam', 'sweeping_haymaker', 'backhand']);
    const [slam, hay, back] = b.attacks;
    expect(slam).toMatchObject({ kind: 'melee', windupSec: 1.1, activeSec: 0.25, recoverSec: 1.3, reach: 2.8, halfArc: 0.7, damage: 16, staggerPower: 10, knockback: 2.5, parryable: false });
    expect(hay).toMatchObject({ windupSec: 0.9, reach: 3.4, halfArc: 1.3, damage: 13, knockback: 2 });
    expect(back).toMatchObject({ windupSec: 0.55, reach: 2.6, halfArc: 1, damage: 9 });
    expect(hay!.chain).toEqual({ id: 'backhand', within: H.guard.haymakerChainWithin });
    expect(back!.maxDist).toBe(0);   // never an opener
  });
  it('chains the haymaker into the backhand when the player stays close, but not when they are away', () => {
    const fight = (z: number) => {
      const ai = newEnemyAi({ x: 0, z: 0 }, 0), self = newDefender({ maxHp: b.hp, armor: b.armor, poise: b.poise, shielded: false, pos: ai.pos, heading: 0 });
      const hay = b.attacks[1]!; ai.state = 'attack'; ai.attack = hay; ai.phase = 'windup'; ai.phaseLeft = hay.windupSec;
      const started: string[] = [], struck: string[] = []; const rng = makeRng(1);
      for (let t = 0; t < 2.2; t += 0.05) { const ev = stepEnemy(ai, b, self, 0.05, { target: { x: 0, z }, occluded: false, noises: [] }, rng); if (ev.startedAttack) started.push(ev.startedAttack.id); if (ev.strike) struck.push(ev.strike.id); }
      return { started, struck };
    };
    const close = fight(2.5); expect(close.struck).toEqual(['sweeping_haymaker', 'backhand']); expect(close.started).toEqual(['backhand']);
    const far = fight(6); expect(far.struck).toEqual(['sweeping_haymaker']);
  });
});

describe('Hushwater spawn plan', () => {
  const plan = hushwaterSpawnPlan();
  const def = islandById('sleepers_isle')!, falls = waterfallOf(def);
  const crocs = plan.filter(p => p.role === 'croc'), guards = plan.filter(p => p.role === 'guard');
  it('has 14 crocs and 4 guards with unique ids', () => {
    expect(crocs).toHaveLength(14); expect(guards).toHaveLength(4);
    expect(new Set(plan.map(p => p.id)).size).toBe(18);
    expect(crocs.every(p => p.archetype === 'croc' && p.id.startsWith('croc:'))).toBe(true);
    expect(guards.every(p => p.archetype === 'croc_brute' && p.id.startsWith('croc_brute:'))).toBe(true);
  });
  it('is deterministic', () => { expect(hushwaterSpawnPlan()).toEqual(plan); });
  it('stands only on dry, open ground of Hushwater', () => {
    for (const p of plan) { expect(landAt(p.x, p.z)?.id).toBe('sleepers_isle'); expect(pushOutOfStructures(p.x, p.z, 0.45).blocked).toBe(false); }
    for (const p of plan.filter(q => q.water !== 'shore')) expect(groundY(p.x, p.z)).toBeGreaterThan(falls.pool.y);   // never in the plunge pool
  });
  it('puts six crocs round the pool, the rest on the shore, each 1-4 m from water', () => {
    const pool = crocs.filter(p => p.water === 'pool' || p.water === 'stream');
    expect(pool).toHaveLength(6);
    for (const p of pool) { const d = Math.hypot(p.x - falls.pool.x, p.z - falls.pool.z); expect(d).toBeGreaterThan(falls.pool.r * 0.6); expect(d).toBeLessThan(falls.pool.r * 1.6); }
    const shore = crocs.filter(p => p.water === 'shore'); expect(shore).toHaveLength(8);
    for (const p of shore) { expect(islandById('sleepers_isle') && Math.hypot(p.x - def.x, p.z - def.z)).toBeGreaterThan(def.radius * 0.6); }
  });
  it('spaces crocs >= 12 m apart and keeps them 18 m from the pier and the village', () => {
    for (const a of crocs) for (const b of crocs) if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(12);
    const pier = pierOf(def)!;
    for (const p of crocs) {
      expect(Math.hypot(p.x - pier.x, p.z - pier.z)).toBeGreaterThanOrEqual(18);
      for (const s of islandLayout(def).settlements) for (const bd of s.buildings) expect(Math.hypot(p.x - bd.x, p.z - bd.z)).toBeGreaterThanOrEqual(18);
    }
  });
  it('arcs the guards in front of the waterfall cave, facing out, inside their leash', () => {
    const post = hushwaterGuardPost();
    for (const g of guards) {
      expect(Math.hypot(g.x - post.x, g.z - post.z)).toBeLessThan(12); expect(g.leash).toBe(14); expect(g.respawnSec).toBe(300);
      expect(Math.abs(Math.atan2(Math.sin(g.heading - post.yaw), Math.cos(g.heading - post.yaw)))).toBeLessThan(0.5);
      expect(g.noRespawnFlag).toBe(KILLER_CROC_DOWN_FLAG);
      expect((g.x - post.x) * Math.sin(post.yaw) + (g.z - post.z) * Math.cos(post.yaw)).toBeGreaterThan(0);   // outside the mouth plane
    }
    for (const c of crocs) { expect(c.leash).toBe(18); expect(c.respawnSec).toBe(120); expect(c.noRespawnFlag).toBeUndefined(); }
  });
});

describe('Gorgath, the Killer Croc (boss data)', () => {
  it('is registered and valid (telegraph >= 0.9 s, recovery >= 1.2 s)', () => {
    expect(BOSSES).toContain(G); expect(bossById(KILLER_CROC_ID)).toBe(G); expect(validateBossData()).toEqual([]); expect(validateBossData([G])).toEqual([]);
    for (const a of Object.values(G.attacks)) { expect(a.telegraph).toBeGreaterThanOrEqual(0.9); expect(a.recover).toBeGreaterThanOrEqual(1.2); }
    expect(G.phases.map(p => p.below)).toEqual([1, 0.65, 0.3]); expect(G.phaseStagger).toBe(2.5);
    expect(G.hp).toBe(700); expect(G.reward.gold).toBe(400); expect(G.reward.worldFlags).toEqual([KILLER_CROC_DOWN_FLAG]);
    expect(echoArena()?.cave.id).toBe(ECHO_HOLLOW_ID); expect(echoArena()?.r).toBe(34);
  });
  it('has its reward table with guaranteed and rolled loot', () => {
    const t = LOOT_BY_ID.get('boss.killer_croc')!; expect(t.source).toBe('boss'); expect(t.guaranteed?.length).toBeGreaterThan(0); expect(t.entries.length).toBeGreaterThan(0);
    expect(bossRewardBundle(G).gold).toBe(400); expect(bossRewardBundle(G).flags).toEqual([KILLER_CROC_DOWN_FLAG]);
  });
  it('combos: the backhand strikes, then the overhead slam telegraphs at once (chained)', () => {
    let s = createBoss(1, G); const events: BossEvent[] = [];
    for (let i = 0; i < 400 && events.filter(e => e.t === 'strike').length < 6; i++) { const r = stepBoss(s, 0.05, G); s = r.state; events.push(...r.events); }
    const names = events.filter(e => e.t === 'telegraph' || e.t === 'strike').map(e => `${e.t}:${(e as { attack: string }).attack}`);
    expect(names.slice(0, 2)).toEqual(['telegraph:overhead_slam', 'strike:overhead_slam']);
    const i = names.indexOf('telegraph:backhand');
    expect(names.slice(i, i + 4)).toEqual(['telegraph:backhand', 'strike:backhand', 'telegraph:overhead_slam', 'strike:overhead_slam']);
    expect(events.filter(e => e.t === 'telegraph' && e.chained)).toHaveLength(1);
  });
  it('earthshaker cracks run from him to the nearest players, ending on their spot', () => {
    const a = G.attacks.earthshaker!, c = { x: 0, z: 0 };
    const one = pickMarks(a, { centre: c, players: [{ x: 0, z: 12 }] }, 1);
    expect(one).toHaveLength(4); expect(one[3]!.x).toBeCloseTo(0); expect(one[3]!.z).toBeCloseTo(12); expect(one[0]!.z).toBeCloseTo(3);
    const two = pickMarks(a, { centre: c, players: [{ x: 10, z: 0 }, { x: -6, z: 0 }] }, 1); expect(two).toHaveLength(4);
    const none = pickMarks(a, { centre: c, players: [] }, 1); expect(none).toHaveLength(4);
  });
  it('three phases at 65% and 30% with a roar stagger, ending in defeat', () => {
    let s = createBoss(1, G);
    let r = damageBoss(s, 260, G); s = r.state; expect(s.phase).toBe(2); expect(s.mode).toBe('stagger'); expect(s.t).toBe(2.5); expect(r.events[0]).toMatchObject({ t: 'phase', phase: 2 });
    r = damageBoss(s, 250, G); expect(r.state.phase).toBe(3); s = r.state;
    r = damageBoss(s, 9999, G); expect(r.events.some(e => e.t === 'defeated')).toBe(true);
  });
  it('phase 3 includes the enraged chain with shorter telegraphs', () => {
    expect(G.phases[2]!.attacks).toContain('frenzy_slam'); expect(G.attacks.frenzy_slam!.telegraph).toBeLessThan(G.attacks.overhead_slam!.telegraph);
    expect(G.attacks.frenzy_slam!.damage).toBeGreaterThan(G.attacks.overhead_slam!.damage); expect(G.attacks.frenzy_slam!.chain).toBe('frenzy_sweep');
  });
  it('validateBossData rejects a bad chain', () => {
    const bad = { ...G, attacks: { ...G.attacks, backhand: { ...G.attacks.backhand!, chain: 'nope' } } };
    expect(validateBossData([bad as never]).length).toBeGreaterThan(0);
  });
});

describe('wire shapes survive JSON', () => {
  it('boss events with crack marks and the chained flag, and enemy views of the new archetypes', () => {
    let s = damageBoss(createBoss(1, G), 260, G).state; const evs: BossEvent[] = [];
    for (let i = 0; i < 600; i++) { const r = stepBoss(s, 0.05, G, { centre: { x: 0, z: 0 }, players: [{ x: 3, z: 2 }] }); s = r.state; evs.push(...r.events); }   // within his reach: the melee list, not the acid
    const shaker = evs.find(e => e.t === 'telegraph' && e.attack === 'earthshaker')!; const chained = evs.find(e => e.t === 'telegraph' && e.chained)!;
    const msg = { t: 'isl_boss' as const, boss: KILLER_CROC_ID, event: shaker, hp: 500, maxHp: 700, phase: 2, x: -560, z: -872 };
    expect(JSON.parse(JSON.stringify(msg))).toEqual(msg); expect(JSON.parse(JSON.stringify(chained))).toEqual(chained);
    expect((shaker as { marks: unknown[] }).marks).toHaveLength(4);
    const view = { id: 'croc:0', archetype: 'croc', x: 1, z: 2, heading: 0.5, hp: 40, maxHp: 40, state: 'idle' };
    expect(JSON.parse(JSON.stringify(view))).toEqual(view); expect(ENEMIES[view.archetype]!.kit.animal).toBe('croc');
  });
});

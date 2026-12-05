import { describe, expect, it } from 'vitest';
import { BOSS_WRECK_CAPTAIN as B, createBoss, damageBoss, stepBoss, validateBossData, type BossEvent, type BossState } from './boss.js';
import { LOOT_BY_ID } from './items.js';
import { ISLAND_QUESTS } from './quests.js';
import { emptyLandProgress } from '../mod/contract.js';
import { acceptQuest, applyEvent, claimQuest, grantItem, indexQuests } from '../quests/engine.js';

const run = (s: BossState, secs: number, dt = 0.1) => {
  const ev: BossEvent[] = [];
  for (let t = 0; t < secs; t += dt) { const r = stepBoss(s, dt); s = r.state; ev.push(...r.events); }
  return { s, ev };
};

describe('wreck captain', () => {
  it('data is fair and valid', () => { expect(validateBossData()).toEqual([]); expect(LOOT_BY_ID.has(B.reward.lootTable)).toBe(true); });
  it('telegraphs every strike before it lands, with a recovery window after', () => {
    const { ev } = run(createBoss(1), 40);
    const seq = ev.map(e => e.t);
    expect(seq.length).toBeGreaterThan(4);
    for (let i = 0; i < seq.length; i++) if (seq[i] === 'strike') expect(seq[i - 1]).toBe('telegraph');
  });
  it('is exposed while recovering and takes bonus damage then', () => {
    let s = createBoss(1);
    while (s.mode !== 'recover') s = stepBoss(s, 0.1).state;
    expect(damageBoss(s, 10).dealt).toBe(Math.round(10 * B.exposedMult));
    expect(damageBoss(createBoss(1), 10).dealt).toBe(10);
  });
  it('moves through three phases by hp and staggers on each change', () => {
    let s = createBoss(1);
    const r = damageBoss(s, s.maxHp * 0.45); s = r.state;
    expect(s.phase).toBe(2); expect(s.mode).toBe('stagger'); expect(r.events[0]).toMatchObject({ t: 'phase', phase: 2 });
    s = damageBoss(s, s.maxHp * 0.3).state;
    expect(s.phase).toBe(3);
  });
  it('dies once, emits defeat once, and then does nothing', () => {
    const r = damageBoss(createBoss(1), 99999);
    expect(r.state.mode).toBe('dead'); expect(r.events.filter(e => e.t === 'defeated')).toHaveLength(1);
    expect(damageBoss(r.state, 5).events).toEqual([]);
    expect(stepBoss(r.state, 5).events).toEqual([]);
  });
  it('scales hp for groups and stays deterministic', () => {
    expect(createBoss(3).maxHp).toBe(Math.round(B.hp * 2.2));
    expect(run(createBoss(1), 30).ev).toEqual(run(createBoss(1), 30).ev);
  });
});

describe('island quests through the real quest engine', () => {
  const defs = indexQuests(ISLAND_QUESTS);
  it('fetch quest: dive -> return -> claim once, protected manifest granted', () => {
    let s = acceptQuest(defs, emptyLandProgress(), 'q_sleepers_rudder_pin').state;
    s = applyEvent(defs, s, { kind: 'return', target: 'npc_brannock' }).state; // too early
    expect(s.quests.q_sleepers_rudder_pin).toBe('active');
    s = applyEvent(defs, s, { kind: 'dive', target: 'first_bearer' }).state;
    s = applyEvent(defs, s, { kind: 'return', target: 'npc_brannock' }).state;
    expect(s.quests.q_sleepers_rudder_pin).toBe('completed');
    const c = claimQuest(defs, s, 'q_sleepers_rudder_pin');
    expect(c.state.items.wreck_manifest).toBe(1);
    expect(c.state.flags).toBeDefined();
    const again = claimQuest(defs, c.state, 'q_sleepers_rudder_pin');
    expect(again.state.items.wreck_manifest).toBe(1);
  });
  it('boss quest is locked until the fetch quest is claimed, then pays keys, recipes and forge gates once', () => {
    const p0 = emptyLandProgress();
    expect(acceptQuest(defs, p0, 'q_wreck_captain').effects[0]).toMatchObject({ t: 'rejected' });
    let s = acceptQuest(defs, p0, 'q_sleepers_rudder_pin').state;
    s = applyEvent(defs, s, { kind: 'dive', target: 'first_bearer' }).state;
    s = applyEvent(defs, s, { kind: 'return', target: 'npc_brannock' }).state;
    s = claimQuest(defs, s, 'q_sleepers_rudder_pin').state;
    s = acceptQuest(defs, s, 'q_wreck_captain').state;
    expect(s.quests.q_wreck_captain).toBe('active');
    expect(s.objectives.q_wreck_captain![0]).toBe(1); // the manifest from the fetch quest already counts as found
    s = applyEvent(defs, s, { kind: 'boss', target: 'boss_someone_else' }).state; // wrong target is ignored
    expect(s.quests.q_wreck_captain).toBe('active');
    s = applyEvent(defs, s, { kind: 'boss', target: B.id }).state;
    expect(s.quests.q_wreck_captain).toBe('completed');
    const c = claimQuest(defs, s, 'q_wreck_captain');
    expect(c.state.items.key_forge_gate).toBe(1);
    expect(c.state.items.recipe_cutlass_t2).toBe(1);
    expect(c.state.flags).toContain('flag_forge_deagle_t4');
    expect(c.effects.filter(e => e.t === 'flag').map(e => (e as { flag: string }).flag)).toContain('flag_wreck_vault_open');
    expect(claimQuest(defs, c.state, 'q_wreck_captain').state.items.key_forge_gate).toBe(1);
  });
});

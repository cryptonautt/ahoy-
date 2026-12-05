import { describe, expect, it } from 'vitest';
import { emptyIslandWorldState, emptyLandProgress, npcPosition, saltbornLayout, SALTBORN_NPCS, type LandProgress, type QuestS2C } from '@ahoy/shared';
import { QuestService, type QuestCtx } from './quests.js';

function harness() {
  let prog: LandProgress = emptyLandProgress();
  let at: { x: number; z: number } | null = null;
  let gold = 0, t = 0;
  const out: QuestS2C[] = [], world = emptyIslandWorldState();
  const ctx: QuestCtx = {
    progress: () => prog, setProgress: (_, p) => { prog = p; }, pos: () => at, addGold: (_, n) => { gold += n; },
    world, now: () => t, send: (_, m) => { out.push(m); }, broadcast: m => { out.push(m); },
  };
  const svc = new QuestService(ctx);
  return { svc, out, world, get prog() { return prog; }, get gold() { return gold; }, go: (p: { x: number; z: number } | null) => { at = p; }, tick: (ms: number) => { t += ms; } };
}
const L = saltbornLayout();
const npc = (id: string) => SALTBORN_NPCS.find(n => n.id === id)!;
const lastResult = (h: ReturnType<typeof harness>) => [...h.out].reverse().find(m => m.t === 'quest_result') as { ok: boolean; message: string } | undefined;

describe('quest server', () => {
  it('rejects land interactions when not ashore or out of range', () => {
    const h = harness(); h.svc.onJoin('p');
    h.svc.handle('p', { t: 'search_container', id: 'cont_wreck_captain' });
    expect(lastResult(h)?.ok).toBe(false);
    h.go({ x: L.village.x, z: L.village.z });          // standing in the village, far from the wreck
    h.svc.handle('p', { t: 'search_container', id: 'cont_wreck_captain' });
    expect(lastResult(h)?.message).toMatch(/Nothing/);
    expect(h.prog.items.deagle_t1).toBeUndefined();
  });
  it('loot is granted once per player, gold once, and forged ids do nothing', () => {
    const h = harness(); h.svc.onJoin('p');
    const c = L.containers.find(x => x.id === 'cont_wreck_captain')!;
    h.go({ x: c.x, z: c.z });
    h.svc.handle('p', { t: 'search_container', id: c.id });
    h.svc.handle('p', { t: 'search_container', id: c.id });
    expect(h.prog.items.deagle_t1).toBe(1);
    expect(h.prog.items.ammo_pistol).toBe(12);
    expect(h.gold).toBe(25);
    expect(lastResult(h)?.message).toBe('Already searched.');
    h.svc.handle('p', { t: 'search_container', id: 'nope' });
    expect(lastResult(h)?.ok).toBe(false);
  });
  it('hidden cache needs the weapons-found flag', () => {
    const h = harness(); h.svc.onJoin('p');
    const c = L.containers.find(x => x.hiddenUntil)!;
    h.go({ x: c.x, z: c.z });
    h.svc.handle('p', { t: 'search_container', id: c.id });
    expect(lastResult(h)?.ok).toBe(false);
    expect(h.prog.claimedRewards).not.toContain(`container:${c.id}`);
  });
  it('gatherables respawn per player on a timer', () => {
    const h = harness(); h.svc.onJoin('p');
    const g = L.gatherables[0]!;
    h.go({ x: g.x, z: g.z });
    h.svc.handle('p', { t: 'gather', id: g.id });
    h.svc.handle('p', { t: 'gather', id: g.id });
    expect(h.prog.items[g.item]).toBe(g.qty);
    h.tick(91_000);
    h.svc.handle('p', { t: 'gather', id: g.id });
    expect(h.prog.items[g.item]).toBe(g.qty * 2);
  });
  it('dialogue requires range; claiming through dialogue pays once and publishes nothing for met flags', () => {
    const h = harness(); h.svc.onJoin('p');
    const n = npc('npc_harbor_master'), at = npcPosition(n);
    h.svc.handle('p', { t: 'enter_zone', zone: 'saltborn_net_landing' });
    h.go({ x: L.village.x + 500, z: L.village.z });
    h.svc.handle('p', { t: 'npc_talk', npc: n.id });
    expect(lastResult(h)?.message).toBe('Too far away.');
    h.go(at);
    h.svc.handle('p', { t: 'enter_zone', zone: 'saltborn_net_landing' });
    h.svc.handle('p', { t: 'npc_talk', npc: n.id });
    const d = [...h.out].reverse().find(m => m.t === 'dialogue') as Extract<QuestS2C, { t: 'dialogue' }>;
    expect(d.view?.choices.length).toBeGreaterThan(0);
    h.svc.handle('p', { t: 'npc_choose', npc: n.id, node: d.view!.node, index: d.view!.choices[0]!.index });
    expect(h.prog.quests.q_saltborn_landing).toBeDefined();
    for (let i = 0; i < 3; i++) {
      h.svc.handle('p', { t: 'npc_talk', npc: n.id });
      const v = ([...h.out].reverse().find(m => m.t === 'dialogue') as Extract<QuestS2C, { t: 'dialogue' }>).view;
      if (v?.choices[0]) h.svc.handle('p', { t: 'npc_choose', npc: n.id, node: v.node, index: v.choices[0].index });
    }
    expect(h.gold).toBe(10);                 // landing reward once
  });
  it('a forged choice index is rejected', () => {
    const h = harness(); h.svc.onJoin('p');
    const n = npc('npc_harbor_master'); h.go(npcPosition(n));
    h.svc.handle('p', { t: 'npc_choose', npc: n.id, node: 'hub', index: 9 });
    expect(lastResult(h)?.message).toBe('That is not on offer.');
  });
  it('shared world flags broadcast once when a quest changes the world', () => {
    const h = harness();
    h.world.flags.push('x');
    h.svc.encounterCleared('p', 'enc_cove_scavengers', 'flag_saltborn_cove_cleared');
    h.svc.encounterCleared('p', 'enc_cove_scavengers', 'flag_saltborn_cove_cleared');
    expect(h.world.flags.filter(f => f === 'flag_saltborn_cove_cleared')).toHaveLength(1);
    expect(h.world.clearedEncounters).toEqual(['enc_cove_scavengers']);
  });
});

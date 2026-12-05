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
    expect(h.prog.weaponTiers.deagle).toBe(1);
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

describe('full Saltborn chain through the server path', () => {
  function player() {
    const h = harness(); h.svc.onJoin('p');
    const dlg = () => ([...h.out].reverse().find(m => m.t === 'dialogue') as Extract<QuestS2C, { t: 'dialogue' }> | undefined)?.view ?? null;
    /** Walk to the NPC, talk, and keep picking the first choice matching `want` (or the first choice) until it closes. */
    const talk = (id: string, ...wants: RegExp[]) => {
      const n = npc(id); h.go(npcPosition(n));
      h.svc.handle('p', { t: 'npc_talk', npc: id });
      for (let i = 0; i < 6; i++) {
        const v = dlg();
        if (!v || !v.choices.length) break;
        const w = wants[i] ? v.choices.find(c => wants[i]!.test(c.text)) : undefined;
        const pick = w ?? v.choices[0]!;
        h.svc.handle('p', { t: 'npc_choose', npc: id, node: v.node, index: pick.index });
        if (h.out.at(-1)?.t === 'quest_result') break;
        const after = dlg();
        if (!after || after === v) break;
      }
      h.svc.handle('p', { t: 'npc_end', npc: id });
    };
    const at = (x: number, z: number) => h.go({ x, z });
    const zone = (id: string) => { const z = L.zones.find(q => q.id === id)!; at(z.x, z.z); h.svc.handle('p', { t: 'enter_zone', zone: id }); };
    const search = (id: string) => { const c = L.containers.find(x => x.id === id)!; at(c.x, c.z); h.svc.handle('p', { t: 'search_container', id }); };
    const gatherAll = () => { for (const g of L.gatherables) { at(g.x, g.z); h.svc.handle('p', { t: 'gather', id: g.id }); } };
    return { h, talk, zone, search, gatherAll, at };
  }

  it('plays from landing to sailing with real coordinates and ids, and nothing pays twice', () => {
    const { h, talk, zone, search, gatherAll, at } = player();
    zone('saltborn_net_landing');
    talk('npc_harbor_master');                                   // greets -> landing done -> claimed in dialogue
    expect(h.prog.quests.q_saltborn_landing).toBe('claimed');
    talk('npc_harbor_master', /take a look/);                    // accept the wreck quest
    expect(h.prog.quests.q_saltborn_wreck).toBe('active');
    zone('saltborn_broken_hull');                                // discovers the wreck
    for (const c of ['cont_wreck_barrel', 'cont_wreck_locker', 'cont_wreck_captain']) search(c);
    expect(h.prog.quests.q_saltborn_wreck).toBe('completed');
    talk('npc_harbor_master');                                   // turn in
    expect(h.prog.quests.q_saltborn_wreck).toBe('claimed');
    expect(h.prog.items.dagger_t1).toBe(1); expect(h.prog.items.cutlass_t1).toBe(1); expect(h.prog.items.deagle_t1).toBe(1);
    talk('npc_blade_hand', /On it/);
    h.svc.report('p', { kind: 'kill', target: 'scavenger', qty: 3 });
    h.svc.encounterCleared('p', 'enc_cove_scavengers', 'flag_saltborn_cove_cleared');
    talk('npc_blade_hand'); talk('npc_blade_hand');
    expect(h.prog.quests.q_saltborn_scavengers).toBe('claimed');
    zone('saltborn_saltwick');
    talk('npc_cay_merchant', /Sell two/); talk('npc_cay_merchant');
    expect(h.prog.quests.q_saltborn_village).toBe('claimed');
    talk('npc_cay_merchant', /fetch/);
    gatherAll();
    talk('npc_cay_merchant'); talk('npc_cay_merchant');
    expect(h.prog.quests.q_saltborn_supplies).toBe('claimed');
    talk('npc_harbor_master', /gather/);
    gatherAll(); h.tick(100_000); gatherAll();
    const dock = L.structures[0]!; at(dock.x, dock.z);
    h.svc.handle('p', { t: 'repair_structure', id: dock.id });   // by the stage itself (needs the 4 driftwood: objective 'after' gate)
    talk('npc_harbor_master');
    talk('npc_harbor_master');
    expect(h.prog.quests.q_saltborn_dock).toBe('claimed');
    expect(h.world.flags).toContain('flag_net_landing_dock_repaired');
    talk('npc_saltfolk_elder', /I will go/);
    zone('saltborn_watchtower_ridge');
    h.svc.report('p', { kind: 'kill', target: 'raider', qty: 2 });
    search('cont_ridge_chest');
    talk('npc_saltfolk_elder'); talk('npc_saltfolk_elder');
    expect(h.prog.quests.q_saltborn_ridge).toBe('claimed');
    talk('npc_saltfolk_elder', /sail/);
    h.svc.departed('p');
    talk('npc_saltfolk_elder');
    expect(h.prog.quests.q_saltborn_sail).toBe('claimed');
    expect(h.world.flags).toContain('flag_saltborn_intro_done');
    const keys = [...h.prog.claimedRewards];
    talk('npc_saltfolk_elder'); talk('npc_harbor_master'); zone('saltborn_net_landing');
    expect(h.prog.claimedRewards).toEqual(keys);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('doing things before accepting the quest still counts afterwards (spec §15 any order)', () => {
    const { h, talk, zone, search } = player();
    zone('saltborn_net_landing'); talk('npc_harbor_master');
    zone('saltborn_broken_hull');
    for (const c of ['cont_wreck_barrel', 'cont_wreck_locker', 'cont_wreck_captain']) search(c);
    expect(h.prog.quests.q_saltborn_wreck).toBeUndefined();
    talk('npc_harbor_master', /take a look/);
    expect(h.prog.quests.q_saltborn_wreck).toBe('completed');
  });

  it('shared world flags do not leak personal progress: B still gets their own credit and cache is per player', () => {
    const h = harness(); h.svc.onJoin('p');
    h.world.flags.push('flag_saltborn_cove_cleared', 'flag_saltborn_weapons_found');   // someone else did it
    const c = L.containers.find(x => x.hiddenUntil)!;
    h.go({ x: c.x, z: c.z });
    h.svc.handle('p', { t: 'search_container', id: c.id });
    expect(lastResult(h)?.ok).toBe(false);                       // our own weapons-found flag is still missing
    h.svc.encounterCleared('p', 'enc_cove_scavengers');
    expect(h.prog.flags).toContain('cleared:enc_cove_scavengers');   // per-player credit exists for a later quest accept
  });
});

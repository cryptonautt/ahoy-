import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION, SALTBORN_NPCS, WEAPON_ECONOMY, TICK_RATE, npcPosition, npcPlaceAt, saltbornLayout } from '@ahoy/shared';
import { Game } from './game.js';

function setup() {
  let now = 1_800_000_000_000, seed = 9;
  const rng = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const game = new Game({ now: () => now, rng, log: () => {} });
  const steps = (sec: number) => { for (let i = 0; i < sec * TICK_RATE; i++) { now += 1000 / TICK_RATE; game.step(); } };
  const msgs: any[] = [];
  const conn = game.connect(m => msgs.push(m), () => {});
  const send = (m: unknown) => game.handle(conn, m);
  send({ t: 'hello', v: PROTOCOL_VERSION, name: 'Skipper' });
  send({ t: 'choose_faction', faction: 'tide_reavers' });
  const pid = msgs.find(m => m.t === 'welcome').playerId;
  game.store.get(pid)!.gold = 99999;
  send({ t: 'launch', shipClass: 'light_skiff' });
  /** Put the player ashore at a point by faking the swimmer record the real disembark creates. */
  const goAshore = (x: number, z: number) => {
    const ship = [...game.world.ships.values()].find(s => s.captainId === pid)!;
    ship.x = x; ship.z = z; ship.speed = 0;
    send({ t: 'jump_overboard' });
    const sw = game.world.swimmers.get(pid)!;
    sw.state.x = x; sw.state.z = z; sw.ashore = true;
    return sw;
  };
  const last = (t: string) => [...msgs].reverse().find(m => m.t === t);
  return { game, steps, send, pid, msgs, goAshore, last };
}

describe('IslandMod wiring', () => {
  it('rejects malformed island messages at the parser', () => {
    const t = setup();
    t.send({ t: 'npc_talk', npc: '../x y' });
    expect(t.last('error')?.message).toBeTruthy();
    t.send({ t: 'isl_buy', merchantId: 'm', item: 'x', qty: -3 });
    expect(t.last('error')?.message).toBeTruthy();
  });
  it('refuses merchant and combat actions while aboard', () => {
    const t = setup();
    const id = 'merchant_saltborn';
    t.send({ t: 'isl_shop_open', merchantId: id });
    const r = t.last('isl_tx');
    expect(r?.ok).toBe(false);
    t.send({ t: 'combat_attack', seq: 1, weapon: 'cutlass_t1', aim: 0 });
    expect(t.last('combat_result')).toMatchObject({ ok: false, reason: 'helm' });   // the captain starts at the helm
  });
  it('talks to a Saltborn NPC only when ashore and in range', () => {
    const t = setup();
    const npc = SALTBORN_NPCS[0]; const p = npcPlaceAt(npc, t.game.now());   // NPCs walk about by the clock
    t.send({ t: 'npc_talk', npc: npc.id });
    expect(t.last('dialogue')).toBeUndefined();               // aboard at the port: nothing
    t.goAshore(p.x, p.z);
    t.send({ t: 'npc_talk', npc: npc.id });
    expect(t.last('dialogue')?.view?.npc).toBe(npc.id);
  });
  it('an encounter spawns its enemies and ashore players receive them', () => {
    const t = setup();
    const enc = saltbornLayout().encounters[0];
    expect(t.game.island.combat.enemyCount()).toBeGreaterThanOrEqual(enc.spawns.length);
    t.goAshore(enc.x, enc.z);
    t.steps(1.5);
    expect(t.last('combat_enemies')?.enemies.length).toBeGreaterThan(0);
  });
  it('checkpoints and restores land progress', () => {
    const t = setup();
    t.game.land.grant(t.pid, 'test', { items: [{ item: 'salvage_scrap', qty: 2 }] });
    const snap = JSON.parse(JSON.stringify(t.game.land.snapshot()));
    const g2 = new Game({ log: () => {} }); g2.land.restore(snap);
    expect(g2.land.itemCount(t.pid, 'salvage_scrap')).toBe(2);
  });
  it('a found weapon item unlocks that weapon for combat', () => {
    const t = setup();
    t.goAshore(-380, -120);
    t.send({ t: 'combat_switch', seq: 1, weapon: 'dagger_t1' });
    expect(t.last('combat_result')).toMatchObject({ ok: false, reason: 'locked' });
    t.game.land.grant(t.pid, 'found', { items: [{ item: 'dagger_t1', qty: 1 }] });
    t.send({ t: 'combat_switch', seq: 2, weapon: 'dagger_t1' });
    expect(t.last('combat_result')).toMatchObject({ ok: true });
  });
  it('gate attempts are validated: far away is refused with a reason, junk is rejected', () => {
    const t = setup();
    t.send({ t: 'isl_gate', gateId: 'gate_captains_deck' });
    expect(t.last('isl_gate')).toMatchObject({ ok: false });
    t.send({ t: 'isl_gate', gateId: 'bad id!' });
    expect(t.last('error')?.message).toBeTruthy();
  });
  it('installs dive hooks and a boss target on the live world/combat', () => {
    const t = setup();
    expect(t.game.world.diveHooks?.breathMult(t.pid)).toBe(1);
    expect(t.game.island.combat.bossTarget).not.toBeNull();
  });

  describe('weapons: buy, equip, persist', () => {
    it('an unowned weapon cannot be used, even the starter fallback', () => {
      const t = setup(); t.goAshore(-380, -120);
      t.send({ t: 'combat_attack', seq: 1, weapon: 'cutlass_t1', aim: 0 });
      expect(t.last('combat_result')).toMatchObject({ ok: false, reason: 'locked' });
    });
    it('buying validates on the server: charges once, grants once, refuses repeats, and the client is told', () => {
      const t = setup(); t.goAshore(-380, -120);
      const gold0 = t.game.store.get(t.pid)!.gold;
      t.send({ t: 'isl_buy', merchantId: 'merch_saltborn', item: 'dagger_t1', qty: 1 });
      expect(t.last('isl_tx')).toMatchObject({ ok: true });
      const gold1 = t.game.store.get(t.pid)!.gold;
      expect(gold0 - gold1).toBe(WEAPON_ECONOMY.price.dagger);
      expect(t.game.land.itemCount(t.pid, 'dagger_t1')).toBe(1);
      expect(t.game.land.progress(t.pid).weaponTiers.dagger).toBe(1);
      expect(t.last('quest_state')?.progress.items.dagger_t1).toBe(1);   // client slots refresh from this
      t.send({ t: 'isl_buy', merchantId: 'merch_saltborn', item: 'dagger_t1', qty: 1 });
      expect(t.last('isl_tx')).toMatchObject({ ok: false, reason: 'already owned' });
      expect(t.game.store.get(t.pid)!.gold).toBe(gold1);
      expect(t.game.land.itemCount(t.pid, 'dagger_t1')).toBe(1);
    });
    it('cannot buy without the gold, or from a merchant on another island', () => {
      const t = setup(); t.goAshore(-380, -120);
      t.game.store.get(t.pid)!.gold = WEAPON_ECONOMY.price.cutlass - 1;
      t.send({ t: 'isl_buy', merchantId: 'merch_saltborn', item: 'cutlass_t1', qty: 1 });
      expect(t.last('isl_tx')).toMatchObject({ ok: false, reason: 'not enough gold' });
      t.game.store.get(t.pid)!.gold = 9999;
      t.send({ t: 'isl_buy', merchantId: 'merch_sleepers', item: 'dagger_t1', qty: 1 });
      expect(t.last('isl_tx')).toMatchObject({ ok: false });
      expect(t.game.land.itemCount(t.pid, 'dagger_t1')).toBe(0);
    });
    it('equipping validates ownership and the loadout survives a checkpoint restore', () => {
      const t = setup(); t.goAshore(-380, -120);
      t.send({ t: 'isl_buy', merchantId: 'merch_saltborn', item: 'dagger_t1', qty: 1 });
      t.send({ t: 'isl_buy', merchantId: 'merch_saltborn', item: 'cutlass_t1', qty: 1 });
      t.send({ t: 'combat_switch', seq: 1, weapon: 'deagle_t1' });
      expect(t.last('combat_result')).toMatchObject({ ok: false, reason: 'locked' });
      t.send({ t: 'combat_switch', seq: 2, weapon: 'dagger_t1' });
      expect(t.last('combat_result')).toMatchObject({ ok: true, weapon: 'dagger_t1' });
      expect(t.last('combat_state')?.weapon).toBe('dagger_t1');
      const snap = JSON.parse(JSON.stringify(t.game.land.snapshot()));
      const g2 = new Game({ log: () => {} }); g2.land.restore(snap);
      const p = g2.land.progress(t.pid);
      expect(p.equipped).toBe('dagger_t1');
      expect(p.items.dagger_t1).toBe(1); expect(p.items.cutlass_t1).toBe(1);
      expect(Object.keys(p.items).filter(k => /_t\d$/.test(k)).sort()).toEqual(['cutlass_t1', 'dagger_t1']);   // no duplicates, nothing extra
    });
    it('a restored profile whose equipped weapon is no longer owned falls back safely', () => {
      const t = setup();
      t.game.land.progress(t.pid).equipped = 'deagle_t1';
      t.game.island.onJoin(t.game.players.get(t.pid)!);
      expect(t.game.land.progress(t.pid).equipped).toBeUndefined();
    });
  });
});

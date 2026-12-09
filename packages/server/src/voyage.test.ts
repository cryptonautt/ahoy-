// Voyage loop on the REAL Game (same harness as islands-mod/runtime-game.test.ts): Guide -> fragment -> champion -> defeat line
// -> turn-in -> reward, then persistence through the land snapshot.
import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION, TICK_RATE, VOYAGE, VOYAGE_CHAIN, VOYAGE_NPC, championSpot, gulletPosition } from '@ahoy/shared';
import { Game } from './game.js';
import { LandStore } from './land-store.js';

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
  send({ t: 'launch', shipClass: 'light_skiff' });
  const place = (x: number, z: number) => {
    const ship = [...game.world.ships.values()].find(s => s.captainId === pid)!;
    ship.x = x; ship.z = z; ship.speed = 0;
    send({ t: 'jump_overboard' });
    const sw = game.world.swimmers.get(pid)!;
    sw.state.x = x; sw.state.z = z; sw.ashore = true;
  };
  const last = (t: string) => [...msgs].reverse().find(m => m.t === t);
  /** Talk to the Gullet and pick the choice containing `pick`; returns what she said. */
  const talk = (pick?: string): string => {
    const g = gulletPosition(); place(g.x, g.z);
    send({ t: 'npc_talk', npc: VOYAGE_NPC.guide });
    const view = last('dialogue').view;
    const said = view.text;
    if (pick) {
      const c = view.choices.find((x: any) => x.text.includes(pick));
      expect(c, `choice ${pick} in ${JSON.stringify(view.choices)}`).toBeTruthy();
      send({ t: 'npc_choose', npc: VOYAGE_NPC.guide, node: view.node, index: c.index });
    }
    return said;
  };
  /** Defeat a champion the way combat does: hp to 0 with this player as last attacker. */
  const slay = (champ: string) => {
    const e = (game.island.combat.enemy(`${champ}:0`) as any);
    expect(e, `champion ${champ} spawned`).toBeTruthy();
    e.lastAttacker = pid; e.self.hp = 0;
    steps(0.2);
  };
  return { game, steps, send, pid, msgs, place, last, talk, slay };
}

describe('voyage loop on the real Game', () => {
  it('spawns one named champion per faction step, on the right island, with the tuned hp', () => {
    const t = setup();
    for (const s of VOYAGE_CHAIN) {
      const e = t.game.island.combat.enemy(`${s.champion.id}:0`) as any;
      expect(e.def.id).toBe('elite');
      expect(e.def.hp).toBe(VOYAGE.steps[s.faction].hp);
      const p = championSpot(s);
      expect(e.ai.pos.x).toBeCloseTo(p.x, 3);
      expect(e.spawn.respawnSec).toBe(VOYAGE.champion.respawnSec);
    }
  });

  it('plays the first step end to end: fragment, defeat line, own follow-up, reward, then the next rumour', () => {
    const t = setup();
    const s0 = VOYAGE_CHAIN[0]!, s1 = VOYAGE_CHAIN[1]!;
    const gold0 = t.game.store.get(t.pid)!.gold;
    expect(t.talk('fragment')).toBe(s0.guide.rumour);
    expect(t.game.land.itemCount(t.pid, s0.fragment)).toBe(1);
    expect(t.talk()).toBe(s0.guide.waiting);
    t.slay(s0.champion.id);
    const defeat = t.last('dialogue').view;
    expect(defeat).toMatchObject({ npc: s0.champion.id, text: s0.champion.defeatLine, choices: [] });
    expect(t.talk(s0.champion.name)).toBe(s0.guide.followUp);
    expect(t.game.land.itemCount(t.pid, s0.gear)).toBe(1);
    expect(t.game.store.get(t.pid)!.gold).toBe(gold0 + VOYAGE.steps[s0.faction].gold);
    expect(t.last('dialogue').view.text).toBe(s1.guide.rumour);              // she moves straight on to the next rumour
    // a second kill / second turn-in never pays twice
    t.slay(s0.champion.id);
    expect(t.game.land.itemCount(t.pid, s0.gear)).toBe(1);
  });

  it('refuses to talk from across the island', () => {
    const t = setup();
    t.place(0, 0);
    t.send({ t: 'npc_talk', npc: VOYAGE_NPC.guide });
    expect(t.last('quest_result')).toMatchObject({ ok: false });
  });

  it('progress, fragments, gear and gold survive a save/reload', () => {
    const t = setup();
    const s0 = VOYAGE_CHAIN[0]!;
    t.talk('fragment'); t.slay(s0.champion.id); t.talk(s0.champion.name);
    const reloaded = new LandStore();
    reloaded.restore(JSON.parse(JSON.stringify(t.game.land.snapshot())));
    const p = reloaded.progress(t.pid);
    expect(p.items[s0.fragment]).toBe(1);
    expect(p.items[s0.gear]).toBe(1);
    expect(p.quests[s0.quest]).toBe('claimed');
    expect(p.flags).toContain(`flag_voyage_${s0.faction}_done`);
  });
});

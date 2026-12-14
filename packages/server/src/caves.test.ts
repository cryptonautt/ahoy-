// Island caves, end to end on the real server simulation: walk in through the entrance, through every passage to every
// chest, search them, find the Old Rusty Sword, come out again. Plus the trainer's hint through the real dialogue engine.
import { describe, expect, it } from 'vitest';
import {
  ISLANDS, PROTOCOL_VERSION, SALTBORN_NPCS, SWORD_CAVE_ID, SWORD_CONTAINER_ID, TICK_RATE, allCaves, caveAt, caveById, caveDepth, caveFloorY, cavesOf, npcPosition, npcPlaceAt, validateCaves,
  type CaveDef,
} from '@ahoy/shared';
import { Game } from './game.js';

function setup() {
  let now = 1_800_000_000_000, seed = 9;
  const rng = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const game = new Game({ now: () => now, rng, log: () => {} });
  const msgs: any[] = [];
  const conn = game.connect(m => msgs.push(m), () => {});
  const send = (m: unknown) => game.handle(conn, m);
  send({ t: 'hello', v: PROTOCOL_VERSION, name: 'Spelunker' });
  send({ t: 'choose_faction', faction: 'tide_reavers' });
  const pid = msgs.find(m => m.t === 'welcome').playerId;
  send({ t: 'launch', shipClass: 'light_skiff' });
  // A cave walk takes minutes of game time: keep NPC raiders away from the parked ship (this test is about the caves).
  let immortal = false;   // set by the walking tests: they are about walls and reach, so a boss waking in its arena must not kill the walker mid-route
  const tick = () => { now += 1000 / TICK_RATE; game.step(); if (immortal) { const w = game.world.swimmers.get(pid); if (w) w.state.hp = 100; } for (const s of [...game.world.ships.values()]) if (s.isNpc) game.world.ships.delete(s.id); };
  const goAshore = (x: number, z: number) => {
    const ship = [...game.world.ships.values()].find(s => s.captainId === pid)!;
    ship.x = x; ship.z = z; ship.speed = 0; ship.sail = 0; // parked: an unattended ship under sail would keep running aground
    send({ t: 'jump_overboard' });
    const sw = game.world.swimmers.get(pid)!;
    sw.state.x = x; sw.state.z = z; sw.ashore = true;
    return sw;
  };
  const last = (t: string) => [...msgs].reverse().find(m => m.t === t);
  /** Walk toward (x, z) with the real movement and collision; returns true on arrival. */
  const walkTo = (x: number, z: number, within = 1.2, maxSec = 25, stop?: () => boolean): boolean => {
    const sw = game.world.swimmers.get(pid)!;
    for (let i = 0; i < maxSec * TICK_RATE; i++) {
      const dx = x - sw.state.x, dz = z - sw.state.z, d = Math.hypot(dx, dz);
      if (d < within || stop?.()) { sw.dir = { x: 0, z: 0 }; return true; }
      sw.dir = { x: dx / d, z: dz / d };
      tick();
      if (!game.world.swimmers.get(pid)) return false;
    }
    sw.dir = { x: 0, z: 0 };
    return false;
  };
  return { game, send, pid, msgs, goAshore, last, tick, walkTo, setImmortal: (v: boolean) => { immortal = v; }, sw: () => game.world.swimmers.get(pid)! };
}

/** Node path from a node (default: the mouth) to another node (breadth first over the cave graph). */
function pathTo(c: CaveDef, target: number, from = 0): number[] {
  const prev = new Map<number, number>([[from, -1]]), q = [from];
  while (q.length) { const n = q.shift()!; for (const [a, b] of c.edges) for (const [u, v] of [[a, b], [b, a]] as const) if (u === n && !prev.has(v)) { prev.set(v, n); q.push(v); } }
  const out: number[] = []; for (let n = target; n !== -1; n = prev.get(n)!) out.unshift(n);
  return out;
}
const nodeNear = (c: CaveDef, p: { x: number; z: number }): number => c.nodes.reduce((best, n, i) => Math.hypot(n.x - p.x, n.z - p.z) < Math.hypot(c.nodes[best]!.x - p.x, c.nodes[best]!.z - p.z) ? i : best, 0);

describe('cave layout', () => {
  it('every island has at least one cave, and the data is valid', () => {
    expect(validateCaves()).toEqual([]);
    for (const isl of ISLANDS) expect(cavesOf(isl.id).length, isl.id).toBeGreaterThanOrEqual(1);
    expect(allCaves().length).toBeGreaterThan(ISLANDS.length);   // larger islands have more than one
  });
  it('entrances differ: not every mouth is equally hidden, and no two caves share a site', () => {
    const hidden = allCaves().filter(c => c.hidden).length;
    expect(hidden).toBeGreaterThan(0); expect(hidden).toBeLessThan(allCaves().length);
    const cs = allCaves();
    for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) expect(Math.hypot(cs[i]!.x - cs[j]!.x, cs[i]!.z - cs[j]!.z)).toBeGreaterThan(20);
  });
  it('interiors have varied floors and height, and open space everywhere along every passage', () => {
    for (const c of allCaves()) {
      const ys: number[] = [];
      for (const [a, b] of c.edges) for (let t = 0; t <= 1; t += 0.1) {
        const x = c.nodes[a]!.x + (c.nodes[b]!.x - c.nodes[a]!.x) * t, z = c.nodes[a]!.z + (c.nodes[b]!.z - c.nodes[a]!.z) * t;
        expect(caveDepth(c, x, z).d, `${c.id} passage`).toBeGreaterThan(0.9);
        ys.push(caveFloorY(c, x, z));
      }
      expect(Math.max(...ys) - Math.min(...ys), c.id).toBeGreaterThan(0.25);
    }
  });
  it('only one cave holds the Old Rusty Sword', () => {
    const holders = allCaves().filter(c => c.containers.some(k => k.loot.some(l => l.item === 'old_rusty_sword')));
    expect(holders.map(c => c.id)).toEqual([SWORD_CAVE_ID]);
    expect(caveById(SWORD_CAVE_ID)?.islandId).toBe('saltborn_cay');
  });
  it('the sword is deeper than the first chest (you have to explore)', () => {
    const c = caveById(SWORD_CAVE_ID)!;
    const sword = c.containers.find(k => k.id === SWORD_CONTAINER_ID)!;
    expect(pathTo(c, nodeNear(c, sword)).length).toBeGreaterThanOrEqual(6);
    for (const k of c.containers) if (k !== sword) expect(pathTo(c, nodeNear(c, k)).length).toBeLessThan(pathTo(c, nodeNear(c, sword)).length);
  });
});

describe('walking into caves on the real server', () => {
  for (const cave of allCaves()) {
    it(`${cave.id}: walk in, reach every chamber, come back out`, () => {
      const t = setup(); t.setImmortal(true);
      const ox = Math.sin(cave.yaw), oz = Math.cos(cave.yaw);
      // Start in front of the mouth and just walk at it (the recess is solid on both sides, so the way in is the only way). The recess is a
      // long, roomy tunnel now (about 20 m), so the walk in has a 40 s budget (it was 25 s for the old 10 m recess).
      t.goAshore(cave.x + ox * 9, cave.z + oz * 9);
      for (let i = 0; i < TICK_RATE; i++) t.tick();
      expect(t.sw().state.x).toBeCloseTo(cave.x + ox * 9, 0);
      expect(t.walkTo(cave.enter.x, cave.enter.z, 0.05, 40, () => !!caveAt(t.sw().state.x, t.sw().state.z))).toBe(true);
      for (let i = 0; i < 3; i++) t.tick();
      expect(caveAt(t.sw().state.x, t.sw().state.z)?.id).toBe(cave.id);
      expect(t.sw().ashore).toBe(true);
      // Visit every node: the walls hold, nothing is unreachable. The caves are long and branch, so each leg follows the passages
      // from wherever you stand (node to node through the graph), never a straight line through the rock to a far node.
      for (let n = 1; n < cave.nodes.length; n++) for (const k of pathTo(cave, n, nodeNear(cave, t.sw().state)).slice(1)) expect(t.walkTo(cave.nodes[k]!.x, cave.nodes[k]!.z, 1.3, 70), `${cave.id} node ${k}`).toBe(true);
      expect(caveAt(t.sw().state.x, t.sw().state.z)?.id).toBe(cave.id);
      // Back out through the mouth.
      for (const k of [...pathTo(cave, nodeNear(cave, t.sw().state))].reverse().filter(k => k !== 0)) t.walkTo(cave.nodes[k]!.x, cave.nodes[k]!.z, 1.3);
      expect(t.walkTo(cave.exit.x, cave.exit.z, 0.05, 70, () => !caveAt(t.sw().state.x, t.sw().state.z))).toBe(true);
      for (let i = 0; i < 3; i++) t.tick();
      expect(caveAt(t.sw().state.x, t.sw().state.z)).toBeNull();
      expect(Math.hypot(t.sw().state.x - cave.outside.x, t.sw().state.z - cave.outside.z)).toBeLessThan(2);
}, 120000);
  }

  it('walls hold: pushing straight into the rock does not leave the cave', () => {
    const t = setup(), cave = caveById(SWORD_CAVE_ID)!;
    t.goAshore(cave.x + Math.sin(cave.yaw) * 9, cave.z + Math.cos(cave.yaw) * 9);
    t.walkTo(cave.enter.x, cave.enter.z, 0.05, 40, () => !!caveAt(t.sw().state.x, t.sw().state.z));
    for (let i = 0; i < 3; i++) t.tick();
    for (const dir of [{ x: 1, z: 0 }, { x: -1, z: 0 }, { x: 0, z: -1 }]) {
      for (let i = 0; i < 4 * TICK_RATE; i++) { t.sw().dir = dir; t.tick(); }
      const p = t.sw().state;
      expect(caveAt(p.x, p.z)?.id).toBe(cave.id);
      expect(caveDepth(cave, p.x, p.z).d).toBeGreaterThan(0.3);
    }
  });

  it('the entrance rock is solid: you cannot walk through the side of the formation', () => {
    const t = setup(), cave = caveById(SWORD_CAVE_ID)!;
    const ox = Math.sin(cave.yaw), oz = Math.cos(cave.yaw), cx = Math.cos(cave.yaw), cz = -Math.sin(cave.yaw);
    t.goAshore(cave.x + ox * 3 + cx * 7, cave.z + oz * 3 + cz * 7);
    t.walkTo(cave.x - ox * 3 - cx * 1, cave.z - oz * 3 - cz * 1, 0.6, 12);   // aim through the buttress at the back wall
    expect(caveAt(t.sw().state.x, t.sw().state.z)).toBeNull();
  });
});

describe('treasure, the sword and the trainer', () => {
  // Every new player now starts with the Old Rusty Sword (default gear); these tests are about *finding* it, so take it away first.
  const noStarterSword = (t: ReturnType<typeof setup>) => { const p = t.game.land.progress(t.pid); delete p.items['old_rusty_sword']; if (p.equipped === 'old_rusty_sword') delete p.equipped; };
  const inside = (t: ReturnType<typeof setup>, cave: CaveDef) => {
    t.goAshore(cave.x + Math.sin(cave.yaw) * 9, cave.z + Math.cos(cave.yaw) * 9);
    t.walkTo(cave.enter.x, cave.enter.z, 0.05, 40, () => !!caveAt(t.sw().state.x, t.sw().state.z));
    for (let i = 0; i < 3; i++) t.tick();
  };
  it('finding the sword: search it deep in Tidewatch Hollow, it lands in the inventory once', () => {
    const t = setup(); noStarterSword(t); const cave = caveById(SWORD_CAVE_ID)!, k = cave.containers.find(c => c.id === SWORD_CONTAINER_ID)!;
    inside(t, cave);
    // Too far from it at the mouth.
    t.send({ t: 'search_container', id: k.id });
    expect(t.game.land.progress(t.pid).items['old_rusty_sword'] ?? 0).toBe(0);
    for (const n of pathTo(cave, nodeNear(cave, k)).filter(n => n !== 0)) t.walkTo(cave.nodes[n]!.x, cave.nodes[n]!.z, 1.3);
    expect(t.walkTo(k.x, k.z, 1.4)).toBe(true);
    t.send({ t: 'search_container', id: k.id });
    expect(t.game.land.progress(t.pid).items['old_rusty_sword']).toBe(1);
    expect(t.last('quest_state')?.progress.items['old_rusty_sword']).toBe(1);
    t.send({ t: 'search_container', id: k.id });
    expect(t.game.land.progress(t.pid).items['old_rusty_sword']).toBe(1);   // not duplicated
  });
  it('treasure chests pay out gold and items through the normal reward path', () => {
    const t = setup(), cave = caveById('saltborn_cay.smugglers_grotto')!, k = cave.containers.find(c => c.tier === 'rich')!;
    inside(t, cave);
    for (const n of pathTo(cave, nodeNear(cave, k)).filter(n => n !== 0)) t.walkTo(cave.nodes[n]!.x, cave.nodes[n]!.z, 1.3);
    t.walkTo(k.x, k.z, 1.4);
    const before = t.game.store.get(t.pid)!.gold;
    t.send({ t: 'search_container', id: k.id });
    expect(t.game.store.get(t.pid)!.gold).toBe(before + k.gold!);
    for (const l of k.loot) expect(t.game.land.progress(t.pid).items[l.item]).toBeGreaterThanOrEqual(l.qty);
  });
  it('cave treasure cannot be searched from the island above it', () => {
    const t = setup(); noStarterSword(t); const cave = caveById(SWORD_CAVE_ID)!, k = cave.containers.find(c => c.id === SWORD_CONTAINER_ID)!;
    t.goAshore(cave.x, cave.z);
    t.send({ t: 'search_container', id: k.id });
    expect(t.game.land.progress(t.pid).items['old_rusty_sword'] ?? 0).toBe(0);
  });
  it('the trainer hints at the cave, and stops once you hold the sword', () => {
    const t = setup(); noStarterSword(t); const kest = SALTBORN_NPCS.find(n => n.id === 'npc_blade_hand')!, p = npcPlaceAt(kest, t.game.now());
    t.goAshore(p.x, p.z);
    t.send({ t: 'npc_talk', npc: kest.id });
    let view = t.last('dialogue').view;
    // The hint is one choice away, whichever line the trainer opens with.
    const ask = view.choices.find((c: { text: string }) => /blade/i.test(c.text));
    expect(ask).toBeTruthy();
    t.send({ t: 'npc_choose', npc: kest.id, node: view.node, index: ask.index });
    view = t.last('dialogue').view;
    expect(view.text).toMatch(/cave/i);
    expect(view.text).toMatch(/rust/i);
    expect(view.text).not.toMatch(/Tidewatch/i);   // a clue, not a map reference
    t.game.land.progress(t.pid).items['old_rusty_sword'] = 1;
    t.send({ t: 'npc_end', npc: kest.id });
    t.send({ t: 'npc_talk', npc: kest.id });
    expect(t.last('dialogue').view.choices.some((c: { text: string }) => /blade/i.test(c.text))).toBe(false);
  });
});

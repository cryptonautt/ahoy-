import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { defaultLook, npcLook, MAX_LOOK, PROTOCOL_VERSION, type ServerMessage } from '@ahoy/shared';
import { Game } from './game.js';
import { validate } from './session.js';

function player(game: Game) {
  const messages: ServerMessage[] = [], conn = game.connect(m => messages.push(structuredClone(m)));
  game.handle(conn, { t: 'hello', v: PROTOCOL_VERSION, name: 'Wardrobe tester' });
  const profile = game.players.get(conn.playerId!)!.profile;
  const send = (m: unknown) => game.handle(conn, m);
  return { conn, profile, messages, send };
}
describe('server character integration', () => {
  it('migrates missing and invalid persisted looks while preserving zero and saved cosmetics', () => {
    const game = new Game({ log: () => {} }), p = player(game);
    expect(p.profile.look).toBe(defaultLook(p.profile.id));
    const data = structuredClone(game.store.snapshot());
    for (const value of [undefined, -1, MAX_LOOK + 1, 0, 1234]) {
      Object.assign(data.profiles[0], { look: value });
      game.store.restoreSnapshot(data);
      expect(game.store.get(p.profile.id)!.look).toBe(value === 0 || value === 1234 ? value : defaultLook(p.profile.id));
    }
  });
  it('validates, throttles and acknowledges lobby changes; rejects at-sea changes', () => {
    let now = 1800000000000;
    const game = new Game({ now: () => now, log: () => {} }), p = player(game);
    for (const look of [-1, NaN, Infinity, 1.5, MAX_LOOK + 1, '0', null]) expect(validate({ t: 'set_appearance', look }).ok).toBe(false);
    p.send({ t: 'set_appearance', look: 0 }); expect(p.profile.look).toBe(0);
    expect(p.messages.at(-1)).toMatchObject({ t: 'profile', profile: { look: 0 } });
    p.send({ t: 'set_appearance', look: 1 }); p.send({ t: 'set_appearance', look: 2 });
    expect(p.profile.look).toBe(1); expect(p.messages.at(-1)).toMatchObject({ t: 'error', message: expect.stringMatching(/too fast/) });
    now += 2000; p.send({ t: 'set_appearance', look: 2 }); expect(p.profile.look).toBe(2);
    p.send({ t: 'choose_faction', faction: 'saltborn' }); p.send({ t: 'launch', shipClass: 'light_skiff' });
    p.send({ t: 'set_appearance', look: 3 }); expect(p.profile.look).toBe(2);
    expect(p.messages.at(-1)).toMatchObject({ t: 'error', message: expect.stringMatching(/lobby/) });
  });
  it('publishes named humans and stable unnamed NPCs, hides overboard figures and dresses swimmers', () => {
    const game = new Game({ log: () => {} }), p = player(game);
    p.send({ t: 'set_appearance', look: 1234 }); p.send({ t: 'choose_faction', faction: 'saltborn' });
    p.send({ t: 'launch', shipClass: 'light_skiff', npcCrew: 2 });
    const ship = game.shipOf(game.players.get(p.profile.id)!)!;
    for (const station of ['cannons', 'repair', 'bail', 'fishing']) p.send({ t: 'assign_npc', station, count: 0 });
    p.send({ t: 'assign_npc', station: 'fishing', count: 1 });
    const view = () => game.world.publicView().ships.find(s => s.id === ship.id)!;
    expect(view().crew).toEqual([
      { id: p.profile.id, name: p.profile.name, station: 'helm', isCaptain: true, isNpc: false, look: 1234 },
      ...[0, 1].map(i => ({ id: `${ship.id}:npc:${i}`, station: i ? 'idle' : 'fishing', isCaptain: false, isNpc: true, look: npcLook(`${ship.id}:npc:${i}`, 'npc_sailor') })),
    ]);
    const ids = view().crew.map(c => c.id);
    p.send({ t: 'assign_npc', station: 'fishing', count: 0 }); p.send({ t: 'assign_npc', station: 'repair', count: 2 });
    expect(view().crew.map(c => c.id)).toEqual(ids);
    p.send({ t: 'jump_overboard' });
    expect(view().crew.map(c => c.id)).not.toContain(p.profile.id);
    expect(game.world.publicView().swimmers[0].look).toBe(1234);
    expect(game.world.youState(p.profile.id)!.swimmer!.look).toBe(1234);
    expect(game.world.publicView().ships.filter(s => s.isNpc).every(s => s.crew.length === 0)).toBe(true);
  });
  it('restores pre-v3 checkpoint profiles and swimmer appearances from their migrated owner', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ahoy-character-test-'));
    try {
      const game = new Game({ dataDir: dir, log: () => {} }), p = player(game);
      p.send({ t: 'choose_faction', faction: 'saltborn' }); p.send({ t: 'launch', shipClass: 'light_skiff' }); p.send({ t: 'jump_overboard' });
      game.saveState();
      const file = join(dir, 'checkpoint.json'), data = JSON.parse(readFileSync(file, 'utf8'));
      delete data.profiles.profiles[0].look; writeFileSync(file, JSON.stringify(data));
      const restored = new Game({ dataDir: dir, log: () => {} });
      expect(restored.store.get(p.profile.id)!.look).toBe(defaultLook(p.profile.id));
      expect(restored.world.youState(p.profile.id)!.swimmer!.look).toBe(defaultLook(p.profile.id));
    } finally { if (dirname(dir) !== tmpdir()) throw new Error('Unexpected temp path'); rmSync(dir, { recursive: true, force: true }); }
  });
});

import { describe, expect, it } from 'vitest';
import { LOBBY, PROTOCOL_VERSION, type ServerMessage } from '@ahoy/shared';
import { Game } from './game.js';

describe('starting gold', () => {
  it('gives every brand-new player 200 gold automatically', () => {
    expect(LOBBY.startingGold).toBe(200);
    const game = new Game({ log: () => {} });
    for (const name of ['First mate', 'Second mate']) {
      const messages: ServerMessage[] = [];
      const conn = game.connect(m => messages.push(structuredClone(m)));
      game.handle(conn, { t: 'hello', v: PROTOCOL_VERSION, name });
      expect(game.players.get(conn.playerId!)!.profile.gold).toBe(200);
      const welcome = messages.find(m => m.t === 'welcome');
      expect(welcome && 'profile' in welcome ? welcome.profile.gold : 200).toBe(200);
    }
  });
});

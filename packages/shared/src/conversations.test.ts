import { describe, expect, it } from 'vitest';
import {
  ConversationPlanner, EXCHANGES, GREETINGS, exchangeFits, greetingFor, lineSeconds, pickExchange, talkContext,
  type Speaker, type SpeakerKind, type TalkContext,
} from './conversations.js';
import { ISLANDS } from './islands.js';
import { CREATURE_ISLANDS } from './fauna.js';

const day: TalkContext = { place: 'village', time: 'day', weather: 'fair', islandId: 'saltborn_cay' };
const KINDS: SpeakerKind[] = ['villager', 'merchant', 'fisher', 'guard', 'child', 'elder'];
const sp = (id: string, x: number, z: number, kind: SpeakerKind = 'villager', free = true): Speaker => ({ id, x, z, kind, free });

/** Run a planner for `secs` and collect every line as it first appears. */
function listen(p: ConversationPlanner, speakers: () => Speaker[], ctx: TalkContext, secs: number, listener: { x: number; z: number } | null = { x: 0, z: 0 }) {
  const heard: { speaker: string; text: string }[] = [];
  let last = '';
  for (let t = 0; t < secs; t += 0.1) {
    p.update(0.1, speakers(), ctx, listener);
    const key = p.lines().map(l => l.speaker + l.text).join('|');
    if (key !== last) { for (const l of p.lines()) if (!last.includes(l.speaker + l.text)) heard.push({ speaker: l.speaker, text: l.text }); last = key; }
  }
  return heard;
}

describe('conversation content', () => {
  it('has short lines that fit a bubble, at least two to an exchange', () => {
    for (const ex of EXCHANGES) {
      expect(ex.lines.length).toBeGreaterThanOrEqual(2);
      for (const l of ex.lines) { expect(l.length, l).toBeLessThanOrEqual(48); expect(l.trim()).toBe(l); }
    }
    for (const list of Object.values(GREETINGS)) for (const l of list) expect(l.length, l).toBeLessThanOrEqual(40);
  });
  it('gives any two villagers something to say at any hour, in any weather, on every island', () => {
    for (const island of ISLANDS) for (const time of ['morning', 'day', 'evening', 'night'] as const) for (const weather of ['fair', 'rain', 'storm'] as const) {
      const ctx: TalkContext = { place: 'village', time, weather, islandId: island.id };
      for (const a of KINDS) for (const b of KINDS) {
        if (a === 'child' && b === 'child' || a !== 'child' || b !== 'child') expect(pickExchange(a, b, ctx, 0.5), `${a}/${b} ${time} ${weather}`).not.toBeNull();
      }
    }
    for (const time of ['morning', 'day', 'evening', 'night'] as const) for (const weather of ['fair', 'rain', 'storm'] as const) {
      const ctx: TalkContext = { place: 'deck', time, weather };
      expect(pickExchange('sailor', 'sailor', ctx, 0.3)).not.toBeNull();
      expect(pickExchange('captain', 'sailor', ctx, 0.3)).not.toBeNull();
    }
  });
  it('keeps deck talk on deck and island rumours on their island', () => {
    for (let r = 0; r < 1; r += 0.01) {
      const v = EXCHANGES[pickExchange('villager', 'fisher', day, r)!.exchange];
      expect(v.place).toBe('village');
      if (v.island) expect(v.island).toBe('saltborn_cay');
      expect(EXCHANGES[pickExchange('sailor', 'sailor', { place: 'deck', time: 'day', weather: 'fair' }, r)!.exchange].place).toBe('deck');
    }
    // Every island with strangers has villagers who gossip about them.
    for (const id of Object.keys(CREATURE_ISLANDS)) expect(EXCHANGES.some(e => e.island === id), id).toBe(true);
    for (const e of EXCHANGES) if (e.island) expect(ISLANDS.some(i => i.id === e.island), e.island).toBe(true);
  });
  it('lets the right one open: a fisher talks of nets, whoever was listed first', () => {
    const nets = EXCHANGES.findIndex(e => e.lines[0].startsWith('Nets came up'));
    expect(exchangeFits(EXCHANGES[nets], 'fisher', 'villager', { ...day, time: 'morning' })).toBe(true);
    expect(exchangeFits(EXCHANGES[nets], 'villager', 'fisher', { ...day, time: 'morning' })).toBe(false);
    let swapped = 0;
    for (let r = 0; r < 1; r += 0.004) { const s = pickExchange('villager', 'fisher', { ...day, time: 'morning' }, r)!; if (s.exchange === nets) { expect(s.swapped).toBe(true); swapped++; } }
    expect(swapped).toBeGreaterThan(0);
  });
  it('avoids what was heard a moment ago', () => {
    const first = pickExchange('villager', 'villager', day, 0.5)!.exchange;
    let again = 0;
    for (let r = 0; r < 1; r += 0.01) if (pickExchange('villager', 'villager', day, r, [first])!.exchange === first) again++;
    expect(again).toBeLessThanOrEqual(2);
  });
  it('greets by the hour and reads the sky', () => {
    expect(GREETINGS.villager.map((_, i) => greetingFor('villager', { ...day, time: 'evening' }, (i + 0.5) / GREETINGS.villager.length))).toContain('Good evening to you.');
    expect(talkContext('village', 3, 0, 0).time).toBe('night');
    expect(talkContext('village', 8, 0, 0).time).toBe('morning');
    expect(talkContext('village', 13, 0.5, 0).weather).toBe('rain');
    expect(talkContext('deck', 19, 1, 0.6)).toMatchObject({ place: 'deck', time: 'evening', weather: 'storm' });
    expect(lineSeconds('Aye.')).toBeLessThan(lineSeconds('The wind does not howl like that.'));
  });
});

describe('conversation planner', () => {
  it('two neighbours talk in turn, facing each other, then fall quiet for a while', () => {
    const p = new ConversationPlanner('t');
    const folk = () => [sp('a', 10, 0), sp('b', 12, 0), sp('far', 60, 0)];
    const heard = listen(p, folk, day, 30, { x: 10, z: 10 });
    expect(heard.length).toBeGreaterThanOrEqual(2);
    const who = heard.map(h => h.speaker);
    expect(new Set(who)).toEqual(new Set(['a', 'b']));          // the loner says nothing
    for (let i = 1; i < who.length; i++) expect(who[i]).not.toBe(who[i - 1]);   // strict turns
    const ex = EXCHANGES.find(e => e.lines[0] === heard[0].text)!;
    expect(heard.map(h => h.text)).toEqual(ex.lines.slice(0, heard.length));
    expect(p.active).toBe(0);
    expect(p.facing('a')).toBeNull();
  });
  it('says who to face while talking', () => {
    const p = new ConversationPlanner('t2');
    const folk = [sp('a', 0, 0), sp('b', 2, 1)];
    for (let t = 0; t < 6 && !p.active; t += 0.1) p.update(0.1, folk, day, { x: 0, z: 5 });
    expect(p.active).toBe(1);
    expect(p.facing('a')).toEqual({ x: 2, z: 1 });
    expect(p.facing('b')).toEqual({ x: 0, z: 0 });
    expect(p.lines()).toHaveLength(1);
  });
  it('breaks off when one walks away, and never talks unheard', () => {
    const p = new ConversationPlanner('t3');
    let walking = false;
    const folk = () => [sp('a', 0, 0), sp('b', 2, 0, 'villager', !walking)];
    for (let t = 0; t < 6 && !p.active; t += 0.1) p.update(0.1, folk(), day, { x: 0, z: 3 });
    expect(p.active).toBe(1);
    walking = true;
    p.update(0.1, folk(), day, { x: 0, z: 3 });
    expect(p.active).toBe(0);
    expect(p.lines()).toEqual([]);
    const q = new ConversationPlanner('t4');
    expect(listen(q, () => [sp('a', 0, 0), sp('b', 2, 0)], day, 40, { x: 500, z: 0 })).toEqual([]);
  });
  it('keeps to its limit of conversations at once', () => {
    const p = new ConversationPlanner('t5', { max: 2 });
    const folk: Speaker[] = [];
    for (let i = 0; i < 12; i++) folk.push(sp(`v${i}`, (i % 6) * 2, Math.floor(i / 6) * 2));
    let most = 0;
    for (let t = 0; t < 60; t += 0.1) { p.update(0.1, folk, day, { x: 5, z: 1 }); most = Math.max(most, p.active); }
    expect(most).toBe(2);
  });
  it('greets a player who walks up, once, and turns to them', () => {
    const p = new ConversationPlanner('t6');
    const folk = [sp('m', 0, 0, 'merchant')];
    const me = { x: 1.5, z: 1 };
    const heard = listen(p, () => folk, day, 20, me);
    expect(heard).toHaveLength(1);
    expect(GREETINGS.merchant.map(g => g.replace('{time}', 'day'))).toContain(heard[0].text);
    const q = new ConversationPlanner('t6');
    q.update(0.1, folk, day, me);
    expect(q.facing('m')).toEqual(me);
    // Far away: no greeting. On a deck (greetAt 0): never.
    expect(listen(new ConversationPlanner('t7'), () => folk, day, 20, { x: 9, z: 0 })).toEqual([]);
    expect(listen(new ConversationPlanner('t8', { greetAt: 0 }), () => folk, day, 20, me)).toEqual([]);
  });
  it('is repeatable', () => {
    const run = () => listen(new ConversationPlanner('same'), () => [sp('a', 0, 0, 'fisher'), sp('b', 2, 0, 'elder'), sp('c', 1, 2, 'guard')], day, 90, { x: 0, z: 8 });
    expect(run()).toEqual(run());
    expect(run().length).toBeGreaterThan(6);
  });
});

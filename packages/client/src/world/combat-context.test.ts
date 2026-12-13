import { describe, expect, it } from 'vitest';
import { combatStance, stanceCanFight, stanceNote } from './combat-context';

type You = Parameters<typeof combatStance>[0];
const deck = (o: Partial<NonNullable<NonNullable<You>['deck']>>) => ({ atPost: true, spot: 0, holeId: null, pos: { x: 0, z: 0, yaw: 0 }, corr: 0, arriveIn: 0, loading: false, ...o });
const you = (station: string, d?: ReturnType<typeof deck> | null, swimmer?: { ashore?: boolean } | null) => ({ station, deck: d, swimmer: swimmer ?? null }) as unknown as You;

describe('combatStance: when the weapon button may exist', () => {
  it('no player means no combat', () => { expect(combatStance(null)).toBe('none'); });
  it('steering the helm is not a fighting stance, and the button is hidden', () => {
    const s = combatStance(you('helm', deck({ spot: 0 })));
    expect(s).toBe('helm'); expect(stanceCanFight(s)).toBe(false); expect(stanceNote(s)).toMatch(/helm/i);
  });
  it('walking the deck (left the station) can fight', () => {
    const s = combatStance(you('helm', deck({ atPost: false, spot: null })));
    expect(s).toBe('deck'); expect(stanceCanFight(s)).toBe(true);
  });
  it('quick-travelling to a post, or working cannons / repairs / the crate, cannot fight', () => {
    expect(combatStance(you('cannons', deck({ spot: 1 })))).toBe('post');
    expect(combatStance(you('helm', deck({ atPost: false, spot: 0, arriveIn: 2 })))).toBe('helm');
    expect(combatStance(you('repair', deck({ atPost: true, spot: null, holeId: 3 })))).toBe('post');
    expect(combatStance(you('cannons', deck({ atPost: false, spot: null, loading: true })))).toBe('post');
  });
  it('ashore (island or cave) fights; swimming does not', () => {
    expect(combatStance(you('helm', null, { ashore: true }))).toBe('island');
    expect(stanceCanFight(combatStance(you('helm', null, { ashore: false })))).toBe(false);
    expect(combatStance(you('helm', null, { ashore: false }))).toBe('water');
  });
  it('an older server with no deck data keeps you at your station', () => {
    expect(combatStance(you('helm', undefined))).toBe('helm');
    expect(combatStance(you('cannons', undefined))).toBe('post');
  });
});

import { describe, expect, it } from 'vitest';
import { FISTS_ID } from '@ahoy/shared';
import { fightLabelWithKey, fightView } from './fight-button';
import { controls } from '../state/controls';

const base = { live: true, owned: [] as string[], weapon: null as string | null, drawn: false };
describe('fightView', () => {
  it('no weapon owned: "Fight" with fists, no sheathe / swap', () => {
    expect(fightView(base)).toMatchObject({ visible: true, label: 'Fight', action: 'fists', canSheathe: false, canSwap: false });
    expect(fightView({ ...base, weapon: FISTS_ID, drawn: true })).toMatchObject({ label: 'Fight', action: 'fists', canSheathe: false });
  });
  it('sword / cutlass: Draw sword -> Attack + Sheathe', () => {
    for (const id of ['cutlass_t2', 'old_rusty_sword']) {
      expect(fightView({ ...base, owned: [id], weapon: id })).toMatchObject({ label: 'Draw sword', action: 'draw', canSheathe: false });
      expect(fightView({ ...base, owned: [id], weapon: id, drawn: true })).toMatchObject({ label: 'Attack', action: 'attack', canSheathe: true });
    }
  });
  it('Old Rifle: Draw rifle -> Fire; with the sword too, Swap is offered', () => {
    expect(fightView({ ...base, owned: ['old_rifle'], weapon: 'old_rifle' })).toMatchObject({ label: 'Draw rifle', action: 'draw', canSwap: false });
    expect(fightView({ ...base, owned: ['old_rifle'], weapon: 'old_rifle', drawn: true })).toMatchObject({ label: 'Fire', action: 'fire', canSheathe: true });
    const both = ['old_rusty_sword', 'old_rifle'];
    expect(fightView({ ...base, owned: both, weapon: 'old_rusty_sword', drawn: true })).toMatchObject({ label: 'Attack', canSheathe: true, canSwap: true });
    expect(fightView({ ...base, owned: both, weapon: 'old_rifle' })).toMatchObject({ label: 'Draw rifle', canSwap: true });
  });
  it('dagger and pistol', () => {
    expect(fightView({ ...base, owned: ['dagger_t1'], weapon: 'dagger_t1' }).label).toBe('Draw dagger');
    expect(fightView({ ...base, owned: ['deagle_t1'], weapon: 'deagle_t1' }).label).toBe('Draw pistol');
    expect(fightView({ ...base, owned: ['deagle_t1'], weapon: 'deagle_t1', drawn: true })).toMatchObject({ label: 'Fire', action: 'fire', canSheathe: true });
  });
  it('mixed inventory offers Swap and the label follows the equipped weapon', () => {
    const owned = ['dagger_t1', 'cutlass_t1', 'deagle_t1'];
    expect(fightView({ ...base, owned, weapon: 'dagger_t1' })).toMatchObject({ label: 'Draw dagger', canSwap: true });
    expect(fightView({ ...base, owned, weapon: 'cutlass_t1' }).label).toBe('Draw sword');
    expect(fightView({ ...base, owned, weapon: 'deagle_t1' }).label).toBe('Draw pistol');
  });
  it('hidden when not live (helm, swimming, dialogue, menu)', () => {
    expect(fightView({ ...base, live: false, owned: ['cutlass_t1'], weapon: 'cutlass_t1' }).visible).toBe(false);
  });
  it('key hints', () => {
    expect(fightLabelWithKey(fightView({ ...base, owned: ['cutlass_t1'], weapon: 'cutlass_t1' }))).toBe('Draw sword [X]');
    expect(fightLabelWithKey(fightView(base))).toBe('Fight [F]');
  });
  it('key hints follow a rebind', () => {
    try {
      controls.setKey('onfoot.attack', 'KeyG'); controls.setKey('onfoot.draw', 'Semicolon');
      expect(fightLabelWithKey(fightView({ ...base, owned: ['cutlass_t1'], weapon: 'cutlass_t1' }))).toBe('Draw sword [;]');
      expect(fightLabelWithKey(fightView(base))).toBe('Fight [G]');
    } finally { controls.resetAll(); }
  });
});

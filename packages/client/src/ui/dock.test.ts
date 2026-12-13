import { describe, expect, it } from 'vitest';
import { DOCK, type DockInfo } from '@ahoy/shared';
import { dockKeyAction, dockPrompt, dockToast, isCaptainOf } from './dock';
import { marketLabel } from './trade';
import { pierHighlighted } from './minimap';

const info = (state: DockInfo['state'], extra: Partial<DockInfo> = {}): DockInfo => ({ islandId: 'saltborn_cay', village: 'Saltwick', dist: 30, state, ...extra });

describe('dock prompt', () => {
  it('invites the captain to moor when near, and asks others to ask the captain', () => {
    expect(dockPrompt(info('near'), true)).toEqual({ text: 'Press B to moor at Saltwick pier', tone: 'go' });
    expect(dockPrompt(info('near'), false)?.text).toMatch(/Ask your captain/);
  });
  it('says what to do while moored and while mooring', () => {
    expect(dockPrompt(info('docked'), true)?.text).toBe('Moored at Saltwick: T trade · F step onto the pier · B cast off');
    expect(dockPrompt(info('docked'), false)?.text).not.toMatch(/cast off/);
    expect(dockPrompt(info('mooring'), true)?.text).toBe('Mooring…');
  });
  it('shows the reason when too fast or too far, but only inside the prompt range, and nothing otherwise', () => {
    expect(dockPrompt(info('far', { reason: 'Slow down to 4 m/s or less to moor', dist: 40 }), true)).toEqual({ text: 'Slow down to 4 m/s or less to moor', tone: 'warn' });
    expect(dockPrompt(info('far', { reason: 'x', dist: DOCK.promptRange + 1 }), true)).toBeNull();
    expect(dockPrompt(info('far'), true)).toBeNull();
    expect(dockPrompt(null, true)).toBeNull();
    expect(dockPrompt(undefined, true)).toBeNull();
  });
});

describe('B key', () => {
  it('moors when near, casts off when moored or mooring, and does nothing otherwise or for a non-captain', () => {
    expect(dockKeyAction(info('near'), true)).toBe('moor');
    expect(dockKeyAction(info('docked'), true)).toBe('cast_off');
    expect(dockKeyAction(info('mooring'), true)).toBe('cast_off');
    expect(dockKeyAction(info('far', { reason: 'x' }), true)).toBeNull();
    expect(dockKeyAction(info('near'), false)).toBeNull();
    expect(dockKeyAction(null, true)).toBeNull();
  });
});

describe('captain check and toasts', () => {
  const you = (crew: { playerId: string; isCaptain: boolean }[]) => ({ ship: { crew } }) as never;
  it('finds out whether you are the captain', () => {
    expect(isCaptainOf(you([{ playerId: 'a', isCaptain: true }, { playerId: 'b', isCaptain: false }]), 'a')).toBe(true);
    expect(isCaptainOf(you([{ playerId: 'a', isCaptain: true }, { playerId: 'b', isCaptain: false }]), 'b')).toBe(false);
    expect(isCaptainOf(null, 'a')).toBe(false);
    expect(isCaptainOf(you([]), null)).toBe(false);
  });
  it('toasts on arrival and on casting off, not in between', () => {
    expect(dockToast('mooring', 'docked', 'Saltwick')).toBe('Moored at Saltwick');
    expect(dockToast('docked', 'docked', 'Saltwick')).toBeNull();
    expect(dockToast('docked', 'near', 'Saltwick')).toBe('Cast off');
    expect(dockToast('mooring', 'near', 'Saltwick')).toBe('Cast off');
    expect(dockToast('near', 'mooring', 'Saltwick')).toBeNull();
    expect(dockToast(null, 'far', 'Saltwick')).toBeNull();
  });
});

describe('village market title', () => {
  it('names the window after the village for a dock market, and "Merchant" otherwise', () => {
    expect(marketLabel('dock_saltborn_cay', 'Saltwick')).toEqual({ title: 'Saltwick Market', village: true });
    expect(marketLabel('dock_lone_palm', undefined)).toEqual({ title: 'Village Market', village: true });
    expect(marketLabel('m1', 'Saltwick')).toEqual({ title: 'Merchant', village: false });
    expect(marketLabel(null, undefined)).toEqual({ title: 'Merchant', village: false });
  });
});

describe('minimap pier highlight', () => {
  it('lights the pier you can moor at or are moored at', () => {
    expect(pierHighlighted(info('near'), 'saltborn_cay')).toBe(true);
    expect(pierHighlighted(info('docked'), 'saltborn_cay')).toBe(true);
    expect(pierHighlighted(info('mooring'), 'saltborn_cay')).toBe(true);
    expect(pierHighlighted(info('far'), 'saltborn_cay')).toBe(false);
    expect(pierHighlighted(info('near'), 'lone_palm')).toBe(false);
    expect(pierHighlighted(null, 'saltborn_cay')).toBe(false);
  });
});

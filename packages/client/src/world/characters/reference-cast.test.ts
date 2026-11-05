import { describe, expect, it } from 'vitest';
import { REFERENCE_CAST, REFERENCE_IDS, REFERENCE_VARIANTS, referenceDims, referenceFor, referenceSpec } from './reference-cast';

describe('referenceFor', () => {
  it('gives only the own captain the player-captain model', () => {
    expect(referenceFor('captain', 'tide_reavers', 0, true)).toBe('player-captain');
    expect(referenceFor('captain', 'npc', 3, true)).toBe('player-captain');
  });

  it('dresses other captains in their faction model', () => {
    expect(referenceFor('captain', 'tide_reavers', 0)).toBe('tide-reaver-boarder');
    expect(referenceFor('captain', 'ember_fleet', 0)).toBe('ember-fleet-gunner');
    expect(referenceFor('captain', 'saltborn', 0, false)).toBe('saltborn-marauder');
    expect(referenceFor('captain', 'stormcallers', 1, false)).toBe('stormcaller-saboteur');
  });

  it('gives smugglers the dark variant', () => {
    expect(referenceFor('smuggler', 'npc', 0)).toBe('smuggler-runner');
    expect(referenceFor('smuggler', 'npc', 7)).toBe('smuggler-runner');
    expect(referenceSpec('smuggler-runner').name).toBe('Smuggler Runner');
    expect(referenceDims('smuggler-runner')).toBeTruthy();
  });

  it('dresses NPC sailors in their ship faction, harbor hands otherwise', () => {
    expect(referenceFor('npc_sailor', 'ember_fleet', 0)).toBe('ember-fleet-gunner');
    expect(referenceFor('npc_sailor', 'stormcallers', 1)).toBe('stormcaller-saboteur');
    expect(referenceFor('npc_sailor', 'npc', 0)).toBe('shipwright-repair-master');
    expect(referenceFor('npc_sailor', 'npc', 1)).toBe('fisher-deckhand');
  });

  it('keeps crew and merchants as before', () => {
    expect(referenceFor('crew', 'saltborn', 0)).toBe('saltborn-marauder');
    expect(referenceFor('merchant', 'merchant', 0)).toBe('merchant-captain');
  });

  it('keeps the cast at ten and lists variants separately', () => {
    expect(REFERENCE_CAST).toHaveLength(10);
    expect(REFERENCE_VARIANTS.map((v) => v.id)).toEqual(['smuggler-runner']);
    expect(REFERENCE_IDS).toHaveLength(11);
  });
});

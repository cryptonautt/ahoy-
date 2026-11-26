import { describe, expect, it } from 'vitest';
import { DIVE, SPECIES_IDS } from '@ahoy/shared';
import { breathState, newSpecies, parseDiscovered } from './dive';

describe('dive UI helpers', () => {
  it('reads saved discoveries, dropping junk', () => {
    expect(parseDiscovered(null)).toEqual([]);
    expect(parseDiscovered('not json')).toEqual([]);
    expect(parseDiscovered('{"a":1}')).toEqual([]);
    expect(parseDiscovered('["turtle","dragon","manta_ray"]')).toEqual(['turtle', 'manta_ray']);
  });
  it('finds only the species that are new, once', () => {
    const known = new Set(['turtle'] as const);
    expect(newSpecies(known, ['turtle', 'dolphin', 'dolphin'])).toEqual(['dolphin']);
    expect(newSpecies(new Set(SPECIES_IDS), SPECIES_IDS)).toEqual([]);
  });
  it('grades the breath bar', () => {
    expect(breathState(DIVE.maxBreath)).toEqual({ frac: 1, level: 'ok' });
    expect(breathState(DIVE.maxBreath * 0.3).level).toBe('low');
    expect(breathState(2).level).toBe('critical');
    expect(breathState(-5).frac).toBe(0);
    expect(breathState(999).frac).toBe(1);
  });
});

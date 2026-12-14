import { describe, expect, it } from 'vitest';
import { REFERENCE_CAST, REFERENCE_IDS, REFERENCE_VARIANTS, referenceDims, referenceFor, referenceSpec } from './reference-cast';
import * as THREE from 'three';
import { buildReferenceBody } from './reference-body';
import { PROP_IDS, propGeometry } from './props';
import { CharMaterial, ownCharacterMaterial } from './materials';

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

describe('merged character surface shading', () => {
  it.each(['low', 'medium', 'high'] as const)('keeps complete, finite surface attributes for %s bodies and hand props', (quality) => {
    for (const id of REFERENCE_IDS) {
      const geometry = buildReferenceBody(id, quality);
      const surface = geometry.getAttribute('characterSurface');
      expect(surface.count).toBe(geometry.getAttribute('position').count);
      expect(surface.itemSize).toBe(3);
      expect(Array.from(surface.array).every(Number.isFinite)).toBe(true);
      // Every dressed pirate has both dielectric fabric/skin and metallic fittings.
      const metalness = Array.from({ length: surface.count }, (_, i) => surface.getY(i));
      expect(metalness.some(v => v > 0.7)).toBe(true);
      expect(metalness.some(v => v === 0)).toBe(true);
      geometry.dispose();
    }
    for (const id of PROP_IDS) {
      const geometry = propGeometry(id, quality);
      const surface = geometry.getAttribute('characterSurface');
      expect(surface.count).toBe(geometry.getAttribute('position').count);
      expect(Array.from(surface.array).every(Number.isFinite)).toBe(true);
    }
  }, 60000);

  it('preserves the surface shader and independent uniforms when a figure clones its material to fade', () => {
    const original = ownCharacterMaterial();
    original.selfLit.value = 0.07;
    const clone = original.clone();
    expect(clone).toBeInstanceOf(CharMaterial);
    expect(clone.rim.equals(original.rim)).toBe(true);
    expect(clone.rim).not.toBe(original.rim);
    expect(clone.selfLit).not.toBe(original.selfLit);
    expect(clone.selfLit.value).toBe(original.selfLit.value);
    const shader = {
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
      uniforms: {},
    } as Parameters<CharMaterial['onBeforeCompile']>[0];
    clone.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    expect(shader.vertexShader).toContain('vCharacterSurface = characterSurface');
    expect(shader.fragmentShader).toContain('metalnessFactor = vCharacterSurface.y');
    expect(shader.uniforms.uSelfLit).toBe(clone.selfLit);
    clone.selfLit.value = 0;
    expect(original.selfLit.value).toBeGreaterThan(0);
    clone.dispose();
  });
});

import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  CharMaterial, CHARACTER_SURFACES, characterMaterial, ownCharacterMaterial, type CharacterSurface,
} from './materials';
import {
  SURFACE_IDS, SURFACE_NAMES, SURFACE_DETAIL, decodeSurfaceId, encodeSurfaceId, detailLevel, detailDefines, detailGlsl,
  hash31, hashString, characterDetailUniform, setCharacterDetailQuality,
} from './surface-detail';

const balanced = (s: string) => { let d = 0; for (const c of s) { if (c === '{') d++; if (c === '}') d--; if (d < 0) return false; } return d === 0; };
const parens = (s: string) => { let d = 0; for (const c of s) { if (c === '(') d++; if (c === ')') d--; if (d < 0) return false; } return d === 0; };

describe('surface ids', () => {
  it('round-trip for every surface and has table entries', () => {
    for (const name of Object.keys(CHARACTER_SURFACES) as CharacterSurface[]) {
      expect(encodeSurfaceId(CHARACTER_SURFACES[name]), name).toBe(SURFACE_IDS[name]);
      expect(SURFACE_DETAIL[name], name).toBeDefined();
    }
    expect(SURFACE_NAMES.length).toBe(Object.keys(CHARACTER_SURFACES).length);
    expect(decodeSurfaceId(0.5, 0, 0.0001)).toBe(SURFACE_IDS.skin);
  });
});

describe('hashes', () => {
  it('are deterministic, in [0,1) and not constant', () => {
    expect(hash31(1.5, 2.5, 3.5)).toBe(hash31(1.5, 2.5, 3.5));
    const vs = Array.from({ length: 50 }, (_, i) => hash31(i, i * 2, 7));
    expect(vs.every((v) => v >= 0 && v < 1)).toBe(true);
    expect(new Set(vs).size).toBeGreaterThan(40);
    expect(hashString('smuggler')).toBe(hashString('smuggler'));
    expect(hashString('a')).not.toBe(hashString('b'));
  });
});

describe('quality tiers', () => {
  it('map to different levels and defines; setter drives the shared uniform', () => {
    expect([detailLevel('low'), detailLevel('medium'), detailLevel('high')]).toEqual([0, 1, 2]);
    expect(detailDefines('low')).not.toEqual(detailDefines('medium'));
    expect(detailDefines('medium')).not.toEqual(detailDefines('high'));
    setCharacterDetailQuality('low'); expect(characterDetailUniform.value).toBe(0);
    setCharacterDetailQuality('high'); expect(characterDetailUniform.value).toBe(2);
  });
});

describe('GLSL snippets', () => {
  const g = detailGlsl();
  it('are balanced and declare what they use', () => {
    for (const [k, v] of Object.entries(g)) { expect(balanced(v), k).toBe(true); expect(parens(v), k).toBe(true); }
    expect(g.pars).toContain('uniform float uAhoyDetail');
    for (const v of ['aH', 'aRough', 'aSheen', 'aEye', 'aHx', 'aHy']) expect(g.color).toContain(`float ${v}`);
    expect(g.normal).toContain('aHx'); expect(g.emissive).toContain('aSheen'); expect(g.wrap).toContain('aSkinW');
    for (const fn of ['ahoyN', 'ahoyH31', 'ahoyBlob']) expect(g.pars).toContain(`float ${fn}(`);
    expect(g.color).not.toMatch(/NaN|undefined/);
  });
  it('only call helpers that exist and avoid reversed smoothstep edges', () => {
    const calls = new Set([...(g.color + g.emissive).matchAll(/\bahoy[A-Za-z0-9]+(?=\()/g)].map((m) => m[0]));
    for (const c of calls) expect(g.pars, c).toContain(`float ${c}(`);
    for (const m of (g.color + g.emissive).matchAll(/smoothstep\((-?[\d.]+), (-?[\d.]+),/g)) expect(parseFloat(m[1])).toBeLessThan(parseFloat(m[2]));
  });
});

describe('CharMaterial detail integration', () => {
  const stdShader = () => ({
    vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader, uniforms: {} as Record<string, unknown>,
  }) as unknown as Parameters<CharMaterial['onBeforeCompile']>[0];
  it('patches the program, shares one uniform across clones and changes the cache key', () => {
    const m = new CharMaterial(), c = m.clone();
    expect(m.customProgramCacheKey()).toBe('ahoy-char-v4-skin-cloth-detail');
    expect(c.customProgramCacheKey()).toBe(m.customProgramCacheKey());
    const a = stdShader(), b = stdShader();
    m.onBeforeCompile(a, {} as THREE.WebGLRenderer); c.onBeforeCompile(b, {} as THREE.WebGLRenderer);
    expect(a.uniforms.uAhoyDetail).toBe(characterDetailUniform);
    expect(b.uniforms.uAhoyDetail).toBe(characterDetailUniform);
    expect(a.fragmentShader).toContain('uniform float uAhoyDetail');
    expect(a.fragmentShader).toContain('aSkinW > 0.0'); // wrap-diffuse spliced into RE_Direct_Physical
    expect(a.fragmentShader).not.toContain('#include <normal_fragment_maps>\n#include'); // sanity
    expect(a.fragmentShader).toContain('aHx * aR1');
    expect(a.fragmentShader).toBe(b.fragmentShader);
    m.dispose(); c.dispose();
  });
  it('shared materials still construct and dispose in Node', () => {
    expect(characterMaterial()).toBeInstanceOf(CharMaterial);
    expect(ownCharacterMaterial().clone()).toBeInstanceOf(CharMaterial);
  });
});

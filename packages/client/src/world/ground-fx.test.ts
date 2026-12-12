import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GROUND_FX_CAPS, GroundFx, contactStrength, footSurface, shadowFromSun, sunOf, type SunInfo } from './ground-fx';

describe('ground fx', () => {
  it('classifies the surface under a foot', () => {
    expect(footSurface(-0.3)).toBe('shallow');
    expect(footSurface(0.2)).toBe('wet-sand');
    expect(footSurface(0.9)).toBe('sand');
    expect(footSurface(3)).toBe('dirt');
  });
  it('contact shadow: faint under a real shadow map, strong on low, fading with distance', () => {
    expect(contactStrength('low', 5)).toBeGreaterThan(contactStrength('high', 5));
    expect(contactStrength('low', 200)).toBe(0);
    expect(contactStrength('high', 200)).toBe(0);
    expect(contactStrength('high', 80)).toBeGreaterThan(contactStrength('high', 5) * 0.8);   // blob takes over past the map
  });
  it('shadow points away from the sun, longer at low sun; none at night', () => {
    const o = { dx: 0, dz: 0, len: 0 };
    expect(shadowFromSun(1, 1, 0, o)).toBe(true);
    expect(o.dx).toBeCloseTo(-1, 6);
    const l1 = o.len;
    shadowFromSun(1, 0.3, 0, o);
    expect(o.len).toBeGreaterThan(l1);
    expect(shadowFromSun(1, -0.2, 0, o)).toBe(false);
  });
  it('finds the key light', () => {
    const scene = new THREE.Scene();
    const out: SunInfo = { dx: 0, dy: 0, dz: 0, light: 0 };
    expect(sunOf(scene, out)).toBe(false);
    const l = new THREE.DirectionalLight(0xffffff, 1.2);
    l.position.set(0, 100, 0);
    scene.add(l, l.target);
    expect(sunOf(scene, out)).toBe(true);
    expect(out.dy).toBeCloseTo(1, 6);
    expect(out.light).toBeCloseTo(0.5, 6);
  });
  for (const q of ['low', 'medium', 'high'] as const) {
    it(`pool respects its cap (${q}) and frees resources`, () => {
      const scene = new THREE.Scene();
      const sun = new THREE.DirectionalLight(0xffffff, 2.4);
      sun.position.set(30, 80, 20);
      scene.add(sun, sun.target);
      const fx = new GroundFx(scene, q);
      const caps = GROUND_FX_CAPS[q];
      for (let f = 0; f < 200; f++) {
        for (let i = 0; i < 20; i++) fx.footfall(i, 0.8, f, 0.3, 1, 'sand', 6, 5);
        for (let i = 0; i < 20; i++) fx.footfall(i, -0.5, f, 0.3, -1, 'shallow', 6, 5);
        for (let i = 0; i < 100; i++) fx.shadow(i, 0, 0, 0, 1, 0, 1, 0.5);
        fx.update(0.016, scene);
        expect(fx.active).toBeLessThanOrEqual(caps.fx);
        expect(fx.mesh.count).toBeLessThanOrEqual(caps.fx + caps.shadows);
      }
      expect(fx.mesh.count).toBeGreaterThan(0);
      // Far away or too many: nothing spawned beyond the tier's range.
      const before = fx.active;
      fx.footfall(0, 0.8, 0, 0, 1, 'sand', 5, caps.range + 1);
      expect(fx.active).toBe(before);
      fx.dispose();
      expect(fx.mesh.parent).toBeNull();
      expect(fx.active).toBe(0);
      fx.update(0.016, scene);   // safe after dispose
    });
  }
  it('low tier leaves no footprints and no spray', () => {
    expect(GROUND_FX_CAPS.low.footprints).toBe(false);
    expect(GROUND_FX_CAPS.low.spray).toBe(0);
    expect(GROUND_FX_CAPS.high.fx).toBeGreaterThan(GROUND_FX_CAPS.medium.fx);
  });
  it('effects age out', () => {
    const scene = new THREE.Scene();
    const fx = new GroundFx(scene, 'medium');
    fx.footfall(0, 0.8, 0, 0, 1, 'sand', 5, 3);
    expect(fx.active).toBeGreaterThan(0);
    for (let i = 0; i < 60; i++) fx.update(1, scene);
    expect(fx.active).toBe(0);
    fx.dispose();
  });
});

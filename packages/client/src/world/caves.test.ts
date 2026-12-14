import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { allCaves, MOONFANG_CAVE_ID } from '@ahoy/shared';
import { CaveLayer, PREBUILD_RADIUS } from './caves';

// A minimal DOM: the layer only needs a fade <div> and 2D canvases (a recording-nothing proxy) for the glow and arena textures.
const ctx2d = (): unknown => new Proxy(function () {} as unknown as object, { get: (_t, k) => (k === Symbol.toPrimitive ? () => 0 : ctx2d()), apply: () => ctx2d(), set: () => true });
const fakeCanvas = () => ({ width: 0, height: 0, getContext: () => ctx2d(), style: {} });
beforeAll(() => {
  vi.stubGlobal('document', { createElement: (t: string) => (t === 'canvas' ? fakeCanvas() : { style: {}, remove() {} }), body: { appendChild() {} } });
});
afterAll(() => vi.unstubAllGlobals());

const lightsOf = (scene: THREE.Scene): THREE.Light[] => { const out: THREE.Light[] = []; scene.traverseVisible(o => { if ((o as THREE.Light).isLight) out.push(o as THREE.Light); }); return out; };
const frame = (own: { x: number; y: number; z: number } | null, t = 0) => ({ t, dt: 1 / 60, camera: new THREE.PerspectiveCamera(), own });
function world(): { scene: THREE.Scene; layer: CaveLayer; sun: THREE.DirectionalLight } {
  const scene = new THREE.Scene(); scene.fog = new THREE.Fog(0x88aacc, 50, 900); scene.background = new THREE.Color(0x88aacc);
  const sun = new THREE.DirectionalLight(0xffffff, 2.4); scene.add(sun, new THREE.HemisphereLight(0xffffff, 0x444444, 1.6));
  return { scene, layer: new CaveLayer(scene, () => 'medium'), sun };
}
const inside = (c: ReturnType<typeof allCaves>[number]) => { const n = c.nodes[1] ?? c.nodes[0]!; return { x: n.x, y: c.padY, z: n.z }; };

describe('CaveLayer transitions', () => {
  const caves = allCaves();
  it('builds an interior in bounded steps and reports ready', () => {
    const { layer } = world(), c = caves[0]!;
    expect(layer.isReady(c.id)).toBe(false);
    let steps = 0;
    while (!layer.prepare(c, 0)) { steps++; if (steps > 20000) throw new Error('never finishes'); }
    expect(steps).toBeGreaterThan(30);   // many small time-sliced steps (the shell alone is dozens), never one big build
    expect(layer.isReady(c.id)).toBe(true);
  });
  it('builds in the background when you approach, then entering costs no build', () => {
    const { layer } = world(), c = caves[0]!;
    const near = { x: c.x + PREBUILD_RADIUS * 0.8, y: 0, z: c.z };
    let frames = 0;
    while (!layer.isReady(c.id) && frames++ < 200) expect(layer.update(frame(near, frames / 60))).toBe(false);
    expect(layer.isReady(c.id)).toBe(true);
    expect(frames).toBeGreaterThan(1);
    const inner = layer.inner.children.filter(o => o.name.startsWith('cave:'));
    expect(layer.update(frame(inside(c)))).toBe(true);
    expect(layer.inner.children.filter(o => o.name.startsWith('cave:')).length).toBe(inner.length);   // nothing new was built
  });
  it('never changes the set of visible lights across enter / leave', () => {
    const { scene, layer, sun } = world(), c = caves[0]!;
    const far = { x: c.x + 600, y: 0, z: c.z };
    const key = () => lightsOf(scene).map(l => l.uuid).sort().join();
    layer.update(frame(far)); const outside = key(), count = lightsOf(scene).length;
    for (let i = 0; i < 400 && !layer.isReady(c.id); i++) layer.update(frame({ x: c.x + 100, y: 0, z: c.z }, i / 60));
    expect(key()).toBe(outside);
    sun.intensity = 2.4;
    expect(layer.update(frame(inside(c), 5))).toBe(true);
    expect(key()).toBe(outside); expect(lightsOf(scene).length).toBe(count);
    expect(sun.visible).toBe(true); expect(sun.intensity).toBe(0);   // dimmed, never hidden
    layer.update(frame(inside(c), 5.1));
    expect(layer.update(frame(far, 6))).toBe(false);
    expect(key()).toBe(outside);
    expect(sun.visible).toBe(true);
  });
  it('re-enters from the cache (same interior object, no rebuild) and hides the world while inside', () => {
    const { scene, layer } = world(), c = caves[0]!, ocean = new THREE.Object3D(); ocean.name = 'ocean'; scene.add(ocean);
    layer.update(frame(inside(c)));
    const g = layer.inner.getObjectByName(`cave:${c.id}`)!;
    expect(g.visible).toBe(true); expect(ocean.visible).toBe(false);
    layer.update(frame({ x: c.x + 400, y: 0, z: c.z }, 1));
    expect(g.visible).toBe(false); expect(ocean.visible).toBe(true);
    layer.update(frame(inside(c), 2));
    expect(layer.inner.getObjectByName(`cave:${c.id}`)).toBe(g); expect(g.visible).toBe(true);
    expect(layer.inner.children.filter(o => o.name === `cave:${c.id}`).length).toBe(1);
  });
  it('keeps the Moonfang den brighter than the other caves', () => {
    const moon = caves.find(c => c.id === MOONFANG_CAVE_ID), other = caves.find(c => c.id !== MOONFANG_CAVE_ID)!;
    if (!moon) return;
    const a = world(), b = world();
    a.layer.update(frame(inside(moon))); b.layer.update(frame(inside(other)));
    const amb = (w: ReturnType<typeof world>) => lightsOf(w.scene).find(l => (l as THREE.AmbientLight).isAmbientLight)!.intensity;
    expect(amb(a)).toBeGreaterThan(amb(b));
    expect((a.scene.fog as THREE.Fog).far).toBeGreaterThan((b.scene.fog as THREE.Fog).far);
  });
});

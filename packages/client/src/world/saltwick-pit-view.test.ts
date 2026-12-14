import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GORILLA_KING_ID, ISLANDS, PIT_RING_R, pitRing, saltwickPit } from '@ahoy/shared';
import { buildSaltwickPitView, buildPitStatic, type PitView } from './saltwick-pit-view';
import { feedPitMessage, pitEruptionState } from './pit-eruption';
import { ERUPT_SECONDS, PIT_TIERS } from './pit-timeline';
import { worldShake } from './camera-shake';

const def = ISLANDS.find(i => i.id === 'saltborn_cay')!;
const pit = saltwickPit();
const ctx = (t: number, dt: number, camNear = true) => ({ t, dt, focus: new THREE.Vector3(), cam: new THREE.Vector3(pit.x + (camNear ? 20 : 900), pit.floorY + 6, pit.z), daylight: 1, rain: 0, wind: 0.2, close: true });
const msg = (event: unknown, hp = 500) => ({ t: 'isl_boss', boss: GORILLA_KING_ID, event, hp, maxHp: 500, phase: 1, x: pit.x, z: pit.z });

describe('saltwick pit view', () => {
  it('is only mounted on Saltwick', () => {
    expect(buildSaltwickPitView(ISLANDS.find(i => i.id === 'lone_palm')!, 'low')).toBeNull();
  });
  it('builds merged geometry within budget on every tier', () => {
    for (const q of ['low', 'medium', 'high'] as const) {
      const s = buildPitStatic(def, q);
      expect(s.stats.stones).toBe(pitRing().stones.length);
      expect(s.stats.drawCalls).toBeLessThan(40);
      expect(s.stats.stoneTris + s.stats.propTris).toBeLessThan(q === 'low' ? 60000 : 100000);
      expect(s.stats.glyphs).toBeLessThanOrEqual(PIT_TIERS[q].glyphs);
      for (const g of s.geoms) { const p = g.geometry.getAttribute('position').array as Float32Array; for (let i = 0; i < p.length; i += 97) expect(Number.isFinite(p[i])).toBe(true); }
      // Everything stays inside a sensible box round the arena (stones, props, lane).
      s.geoms[0]!.geometry.computeBoundingBox(); const b = s.geoms[0]!.geometry.boundingBox!;
      expect(b.max.y).toBeGreaterThan(5); expect(Math.abs(b.max.x)).toBeLessThan(PIT_RING_R + 4);
      s.dispose();
    }
  });
  it('erupts on the intro, rises, shakes near the pit and not far away, and ends as a broken crater', () => {
    const view = buildSaltwickPitView(def, 'high') as PitView;
    expect(view).not.toBeNull();
    expect(pitEruptionState()!.phase).toBe('buried');
    let maxShake = 0, t = 0;
    const dt = 1 / 30;
    for (let i = 0; i < 30; i++) view.update!(ctx(t += dt, dt));
    expect(worldShake.level(0)).toBe(0);
    feedPitMessage(msg({ t: 'telegraph', attack: 'intro', seconds: 7, cue: '', radius: 0 }, 500));
    expect(pitEruptionState()!.phase).toBe('erupting');
    let rocksUp = 0;
    for (let i = 0; i < Math.round((ERUPT_SECONDS + 0.5) / dt); i++) {
      view.update!(ctx(t += dt, dt));
      maxShake = Math.max(maxShake, worldShake.level(0));
      const mats = view.eruption.group.children.find(c => (c as THREE.InstancedMesh).isInstancedMesh && (c as THREE.InstancedMesh).count >= 24) as THREE.InstancedMesh | undefined;
      if (mats) { const m = new THREE.Matrix4(), v = new THREE.Vector3(); for (let k = 0; k < mats.count; k++) { mats.getMatrixAt(k, m); v.setFromMatrixPosition(m); expect(Number.isFinite(v.y)).toBe(true); if (v.y > 3) rocksUp++; } }
    }
    expect(maxShake).toBeGreaterThan(0.3);
    expect(rocksUp).toBeGreaterThan(20);
    expect(pitEruptionState()!.phase).toBe('risen');
    expect(view.stat.mound.wedges[0]!.mesh.position.length()).toBeGreaterThan(4);       // the mound slid apart
    expect(view.stat.mound.heap.scale.x).toBeGreaterThan(0.9);                         // the heap of earth round his waist
    // Far from the pit the same sequence does not shake the camera.
    view.eruption.reset();
    feedPitMessage(msg({ t: 'telegraph', attack: 'intro', seconds: 7, cue: '', radius: 0 }, 500));
    let farShake = 0;
    for (let i = 0; i < 100; i++) { view.update!(ctx(t += dt, dt, false)); farShake = Math.max(farShake, worldShake.level(0)); }
    expect(farShake).toBe(0);
    // Defeat then reset: glyphs dark, mound rebuilt.
    feedPitMessage(msg({ t: 'defeated', text: '' }, 0));
    for (let i = 0; i < 300; i++) view.update!(ctx(t += dt, dt));
    expect(pitEruptionState()!.phase).toBe('defeated');
    expect(view.stat.glyphMats.every(m => m.color.r < 0.2)).toBe(true);
    view.eruption.reset();
    for (let i = 0; i < 60; i++) view.update!(ctx(t += dt, dt));
    expect(pitEruptionState()!.phase).toBe('buried');
    expect(view.stat.mound.wedges[0]!.mesh.position.length()).toBeLessThan(0.5);
    view.dispose();
    expect(pitEruptionState()).toBeNull();
    expect(worldShake.level(0)).toBe(0);
  });
});

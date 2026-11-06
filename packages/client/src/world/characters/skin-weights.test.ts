import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { B, BUILD_DIMS, LEN, PARENT, Y } from './rig';
import { CHARACTER_SURFACES } from './materials';
import { REFERENCE_IDS, referenceDims, type ReferenceId } from './reference-cast';
import type { Quality } from '../../state/store';
import { sculptReferenceBody } from './reference-body';
import { smoothJointWeights } from './skin-weights';

/** Rigid geometry like Sculpt.add() produces: one bone per vertex, weight 1. */
function rigid(verts: [number, number, number, number][], surface: readonly number[] = CHARACTER_SURFACES.cloth) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts.flatMap(v => [v[0], v[1], v[2]]), 3));
  const idx = new Uint16Array(verts.length * 4), wt = new Float32Array(verts.length * 4);
  verts.forEach((v, i) => { idx[i * 4] = v[3]; wt[i * 4] = 1; });
  g.setAttribute('skinIndex', new THREE.BufferAttribute(idx, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(wt, 4));
  g.setAttribute('characterSurface', new THREE.Float32BufferAttribute(verts.flatMap(() => [...surface]), 3));
  return g;
}
const weightOf = (g: THREE.BufferGeometry, i: number, bone: number) => {
  const si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
  let w = 0;
  for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === bone) w += sw.getComponent(i, k);
  return w;
};

describe('smoothJointWeights', () => {
  const d = BUILD_DIMS[1];
  const elbowY = Y.shoulder - LEN.upperArm;

  it('splits a vertex at the elbow about 50/50 and keeps the mid upper arm rigid', () => {
    const g = rigid([
      [d.sh, elbowY, 0, B.faL], [d.sh, elbowY, 0, B.uaL],               // exactly at the elbow, from both sides
      [d.sh + d.arm, elbowY, 0, B.faL],                                  // elbow, on the limb surface
      [d.sh, elbowY + LEN.upperArm * 0.5, 0, B.uaL],                     // far up the upper arm
      [-d.sh, elbowY - LEN.foreArm * 0.5, 0, B.faR],                     // mid forearm
    ]);
    smoothJointWeights(g, d);
    for (const i of [0, 1]) {
      expect(weightOf(g, i, B.faL)).toBeCloseTo(0.5, 2);
      expect(weightOf(g, i, B.uaL)).toBeCloseTo(0.5, 2);
    }
    expect(weightOf(g, 2, B.faL)).toBeGreaterThan(0.4);
    expect(weightOf(g, 2, B.faL)).toBeLessThan(0.6);
    expect(weightOf(g, 3, B.uaL)).toBe(1);
    expect(weightOf(g, 4, B.faR)).toBe(1);
  });

  it('keeps items well off the limb axis near a joint rigid', () => {
    // A pouch hanging 0.3 m out from the elbow, and a hip-side bag well outside the thigh.
    const g = rigid([[d.sh + 0.3, elbowY, 0, B.uaL], [-d.hw - 0.3, Y.hipJoint - 0.02, 0.1, B.hips]]);
    smoothJointWeights(g, d);
    expect(weightOf(g, 0, B.uaL)).toBe(1);
    expect(weightOf(g, 1, B.hips)).toBe(1);
  });

  it('leaves skirt, root and hair vertices alone', () => {
    const skirt = rigid([[d.hw, Y.hipJoint, 0.05, B.skL], [-d.hw, Y.knee, 0, B.skR], [0, 0, 0, B.root]]);
    const before = Array.from(skirt.getAttribute('skinWeight').array);
    smoothJointWeights(skirt, d);
    expect(Array.from(skirt.getAttribute('skinWeight').array)).toEqual(before);
    const hair = rigid([[0, Y.neck - 0.02, -0.06, B.head]], CHARACTER_SURFACES.hair);
    smoothJointWeights(hair, d);
    expect(weightOf(hair, 0, B.head)).toBe(1);
  });

  it('on real bodies: 4-wide weights sum to 1, stay in the bone chain, skirt/root untouched, deterministic', () => {
    const cases: [ReferenceId, Quality][] = [['player-captain', 'high'], ...REFERENCE_IDS.map(i => [i, 'low'] as [ReferenceId, Quality])];
    for (const [id, q] of cases) {
      const geo = sculptReferenceBody(id, q).finish();
      const si = geo.getAttribute('skinIndex'), sw = geo.getAttribute('skinWeight');
      expect(si.itemSize).toBe(4); expect(sw.itemSize).toBe(4);
      const idx0 = (si.array as Uint16Array).slice(), wt0 = (sw.array as Float32Array).slice();
      smoothJointWeights(geo, referenceDims(id));
      const idx = si.array as Uint16Array, wt = sw.array as Float32Array;
      let blended = 0, skirtVerts = 0;
      const bad: string[] = [];
      for (let i = 0; i < si.count; i++) {
        const own = idx0[i * 4];
        let sum = 0;
        for (let k = 0; k < 4; k++) {
          const w = wt[i * 4 + k], b = idx[i * 4 + k];
          sum += w;
          if (w < 0 || w > 1) bad.push(`${id} v${i} weight ${w}`);
          if (w === 0 && b !== 0) bad.push(`${id} v${i} unused slot ${k} has bone ${b}`);
          if (w > 0 && b !== own && b !== PARENT[own] && PARENT[b] !== own) bad.push(`${id} v${i} bone ${b} outside chain of ${own}`);
        }
        if (Math.abs(sum - 1) > 1e-6) bad.push(`${id} v${i} sum ${sum}`);
        // The own bone stays in slot 0 unless the vertex was handed over to a neighbour entirely.
        if (idx[i * 4] !== own && ((idx[i * 4 + 1] === own && wt[i * 4 + 1] > 0) || (idx[i * 4 + 2] === own && wt[i * 4 + 2] > 0) || (idx[i * 4 + 3] === own && wt[i * 4 + 3] > 0))) bad.push(`${id} v${i} slot 0 moved`);
        if (own === B.skL || own === B.skR || own === B.root) {
          skirtVerts++;
          for (let k = 0; k < 4; k++) if (idx[i * 4 + k] !== idx0[i * 4 + k] || wt[i * 4 + k] !== wt0[i * 4 + k]) { bad.push(`${id} v${i} skirt/root changed`); break; }
        }
        if (wt[i * 4] < 1 || idx[i * 4] !== own) blended++;
        if (bad.length > 5) break;
      }
      expect(bad).toEqual([]);
      expect(blended).toBeGreaterThan(si.count * 0.05);
      if (id === 'player-captain') {
        expect(skirtVerts).toBeGreaterThan(0);
        // Deterministic: an identical rebuild gives identical weights.
        const again = sculptReferenceBody(id, q).finish();
        smoothJointWeights(again, referenceDims(id));
        const idx2 = again.getAttribute('skinIndex').array, wt2 = again.getAttribute('skinWeight').array;
        expect(idx2.length).toBe(idx.length);
        let diff = 0;
        for (let i = 0; i < idx.length; i++) if (idx2[i] !== idx[i] || wt2[i] !== wt[i]) diff++;
        expect(diff).toBe(0);
        again.dispose();
      }
      geo.dispose();
    }
  }, 120_000);
});

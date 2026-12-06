import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Mesher, hashStr } from './mesher';

/** Face normals (cross product of the winding) and centroids of every triangle. */
function faces(m: Mesher): { n: THREE.Vector3; c: THREE.Vector3 }[] {
  const out: { n: THREE.Vector3; c: THREE.Vector3 }[] = [];
  for (let i = 0; i < m.pos.length; i += 9) {
    const a = new THREE.Vector3(m.pos[i], m.pos[i + 1], m.pos[i + 2]);
    const b = new THREE.Vector3(m.pos[i + 3], m.pos[i + 4], m.pos[i + 5]);
    const c = new THREE.Vector3(m.pos[i + 6], m.pos[i + 7], m.pos[i + 8]);
    out.push({ n: b.clone().sub(a).cross(c.clone().sub(a)).normalize(), c: a.clone().add(b).add(c).divideScalar(3) });
  }
  return out;
}

describe('Mesher winding (every face points outward)', () => {
  it('box', () => {
    const m = new Mesher().base(5, 2, -3, 0.7);
    m.box(0, 0, 0, 4, 2, 3, '#fff');
    expect(m.triangles).toBe(12);
    const centre = new THREE.Vector3(...m.to(0, 1, 0));
    for (const f of faces(m)) expect(f.n.dot(f.c.clone().sub(centre))).toBeGreaterThan(0);
  });
  it('cylinder sides and cap, and a cone', () => {
    const cyl = new Mesher().cyl(0, 0, 0, 1, 0.6, 3, 8, '#fff', true);
    for (const f of faces(cyl)) {
      if (f.n.y > 0.99) continue; // the cap
      const radial = new THREE.Vector3(f.c.x, 0, f.c.z);
      expect(f.n.dot(radial)).toBeGreaterThan(0);
    }
    expect(faces(cyl).some(f => f.n.y > 0.99)).toBe(true);
    const cone = new Mesher().cone(0, 0, 0, 1, 2, 8, '#fff');
    for (const f of faces(cone)) expect(f.n.dot(new THREE.Vector3(f.c.x, 0.2, f.c.z))).toBeGreaterThan(0);
  });
  it('gable roofs (both ridge directions), lean-to and pyramid face outward / upward', () => {
    for (const ridgeX of [false, true]) {
      const m = new Mesher().gable(0, 3, 0, 6, 4, 1.5, 0.4, '#a00', '#eee', ridgeX);
      const slopes = faces(m).filter(f => f.n.y > 0.3);
      expect(slopes.length).toBe(4); // two slopes, two triangles each
      const centre = new THREE.Vector3(0, 3, 0);
      for (const f of faces(m)) expect(f.n.dot(f.c.clone().sub(centre))).toBeGreaterThan(-0.01);
    }
    const lean = faces(new Mesher().lean(0, 2, 0, 4, 3, 1, 0.3, '#222'));
    expect(lean.filter(f => f.n.y > 0.3).length).toBe(2); // the slope
    for (const f of lean.filter(f => Math.abs(f.n.y) < 0.01)) expect(f.n.x * Math.sign(f.c.x)).toBeGreaterThan(0.99); // the two ends
    for (const f of faces(new Mesher().pyramid(0, 2, 0, 4, 4, 2, '#222'))) { expect(f.n.y).toBeGreaterThan(0); expect(f.n.dot(new THREE.Vector3(f.c.x, 0, f.c.z))).toBeGreaterThan(0); }
  });
  it('base() is a proper rotation: local +Z (the door) faces (sin yaw, cos yaw)', () => {
    const m = new Mesher().base(0, 0, 0, Math.PI / 2);
    const p = m.to(0, 0, 1);
    expect(p[0]).toBeCloseTo(1); expect(p[2]).toBeCloseTo(0);
    const q = m.to(1, 0, 0); // local +X → (cos, 0, -sin) = (0, 0, -1)
    expect(q[0]).toBeCloseTo(0); expect(q[2]).toBeCloseTo(-1);
  });
  it('builds a geometry with positions, colours and normals', () => {
    const g = new Mesher().box(0, 0, 0, 1, 1, 1, '#ff0000').toGeometry();
    expect(g.getAttribute('position').count).toBe(36);
    expect(g.getAttribute('color').count).toBe(36);
    expect(g.getAttribute('normal').count).toBe(36);
    expect(g.boundingSphere!.radius).toBeGreaterThan(0.5);
  });
  it('hashStr is deterministic and in [0, 1)', () => {
    expect(hashStr('a')).toBe(hashStr('a'));
    expect(hashStr('a')).not.toBe(hashStr('b'));
    expect(hashStr('a', 3)).not.toBe(hashStr('a'));
    for (const s of ['x', 'saltborn_cay.v.house3', '']) { expect(hashStr(s)).toBeGreaterThanOrEqual(0); expect(hashStr(s)).toBeLessThan(1); }
  });
});

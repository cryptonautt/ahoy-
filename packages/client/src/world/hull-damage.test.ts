// hull-damage.ts: decals sit ON the real hull mesh (ray-cast against ShipVisual's hull), list sign, plank patching,
// effect driving. Runs in node (no WebGL): only geometry, Object3D transforms and raycasting are used.
import { describe, expect, it, vi } from 'vitest';
vi.mock('./textures', async () => {
  const T = await import('three');
  return { surfaceUVs: (g: unknown) => g, surfaceMaps: () => ({}), woodMaterial: (color: string) => new T.MeshStandardMaterial({ color }), glowTexture: () => new T.Texture(), additiveSprite: () => new T.Sprite() };
});
import * as THREE from 'three';
import { SHIP_CLASS_ORDER, type Hole, type ShipPublic } from '@ahoy/shared';
import { ShipVisual } from './ships';
import { HullDamage, HullProfile, listRoll, sailTatter, type HullDamageFx } from './hull-damage';

function ship(over: Partial<ShipPublic> = {}): ShipPublic {
  return {
    id: 's1', name: 'Test', faction: 'npc', shipClass: 'storm_brig', x: 0, z: 0, heading: 0, speed: 0,
    hullHealth: 100, maxHullHealth: 100, waterLevel: 0, sail: 3, sinking: false, crewCount: 0, isNpc: true,
    sabotage: [], crew: [], holes: [], sailDamage: 0, ...over,
  };
}

function recorder() {
  const calls = { leak: [] as { sev: number; sub: boolean; out: [number, number] }[], gush: 0, smoke: [] as number[], tear: [] as number[] };
  const fx: HullDamageFx = {
    holeLeak: (_x, _y, _z, ox, oz, sev, sub) => { calls.leak.push({ sev, sub, out: [ox, oz] }); },
    breachGush: () => { calls.gush++; },
    lowHullSmoke: (_x, _y, _z, _dt, k) => { calls.smoke.push(k); },
    sailTear: (_x, _y, _z, n) => { calls.tear.push(n); },
  };
  return { fx, calls };
}

const ray = new THREE.Raycaster();
/** Distance from `p + n` back along −n to the hull mesh (1 = p is exactly on the hull). */
function hullDist(hull: THREE.Mesh, p: THREE.Vector3, n: THREE.Vector3): number {
  ray.set(p.clone().addScaledVector(n, 1), n.clone().negate());
  ray.far = 3;
  const hit = ray.intersectObject(hull, false)[0];
  return hit ? hit.distance : Infinity;
}

describe('HullProfile matches the ships.ts hull mesh', () => {
  for (const cls of SHIP_CLASS_ORDER) {
    it(`${cls}: surface points lie on the hull`, () => {
      const vis = ShipVisual.forClass(cls, { kind: 'neutral' });
      vis.root.updateMatrixWorld(true);
      const hull = vis.body.children[0] as THREE.Mesh;
      const prof = new HullProfile(vis);
      for (const side of [1, -1] as const) {
        for (const along of [-0.44, -0.2, 0, 0.2, 0.44]) {
          const z = along * vis.length;
          for (const f of [0.02, 0.3, 0.6, 0.9]) {
            const y = prof.bilgeAt(z) + 0.05 + (prof.gunwaleAt(z) - 0.1 - prof.bilgeAt(z)) * f;
            const sp = prof.surface(z, y, side);
            const p = new THREE.Vector3(sp.x, sp.y, sp.z), n = new THREE.Vector3(sp.nx, sp.ny, sp.nz);
            expect(Math.sign(sp.x)).toBe(side);
            expect(hullDist(hull, p, n)).toBeCloseTo(1, 2);
          }
        }
      }
      vis.dispose();
    });
  }
});

describe('HullDamage decals', () => {
  it('decal vertices and triangle centroids sit just outside the hull (no floating, no sinking)', () => {
    let lo = Infinity, hi = -Infinity, checks = 0;
    for (const cls of SHIP_CLASS_ORDER) {
      const vis = ShipVisual.forClass(cls, { kind: 'neutral' });
      const dmg = new HullDamage(vis);
      const holes: Hole[] = [];
      let id = 1;
      // Bow / midships / stern, low (across the waterline knuckle) and high (paint band), both sides, plus a breach.
      for (const side of ['port', 'starboard'] as const)
        for (const along of [-0.44, 0, 0.44])
          for (const height of [0.05, 0.75]) holes.push({ id: id++, severity: 0.6, side, along, height });
      holes.push({ id: id++, severity: 1.5, side: 'port', along: -0.2, height: 0 });
      const { fx } = recorder();
      dmg.update(0, 0.016, ship({ shipClass: cls, holes }), fx, { fx: false });
      // Patched → plank patches too (the check below walks every index, whatever the drawRange).
      dmg.update(0, 0.016, ship({ shipClass: cls, holes: holes.map((h) => ({ ...h, severity: h.severity * 0.3 })) }), fx, { fx: false });
      expect(dmg.anchors().every((a) => a.planksShown === 3)).toBe(true);
      vis.root.updateMatrixWorld(true);
      const hull = vis.body.children[0] as THREE.Mesh;
      const p = new THREE.Vector3(), n = new THREE.Vector3(), q = new THREE.Vector3();
      const gap = () => { checks++; const g = hullDist(hull, p, n) - 1; lo = Math.min(lo, g); hi = Math.max(hi, g); };
      for (const m of dmg.group.children as THREE.Mesh[]) {
        const pos = m.geometry.getAttribute('position'), nor = m.geometry.getAttribute('normal');
        const index = m.geometry.getIndex()!;
        for (let i = 0; i < pos.count; i += 2) { p.fromBufferAttribute(pos, i); n.fromBufferAttribute(nor, i); gap(); }
        for (let i = 0; i < index.count; i += 6) {
          p.set(0, 0, 0); n.set(0, 0, 0);
          for (let k = 0; k < 3; k++) { p.add(q.fromBufferAttribute(pos, index.getX(i + k))); n.add(q.fromBufferAttribute(nor, index.getX(i + k))); }
          p.multiplyScalar(1 / 3); n.normalize(); gap();
        }
      }
      dmg.dispose();
      expect(dmg.group.parent).toBeNull();
      vis.dispose();
    }
    expect(checks).toBeGreaterThan(1000);
    expect(lo).toBeGreaterThan(-0.002); // never inside the hull
    expect(hi).toBeLessThan(0.1);       // never floating off it
  }, 20_000);

  it('caps decals per ship at the 16 most severe holes', () => {
    const vis = ShipVisual.forClass('light_skiff', { kind: 'neutral' });
    const dmg = new HullDamage(vis);
    const holes: Hole[] = Array.from({ length: 31 }, (_, i) => ({ id: i + 1, severity: 0.2 + i * 0.01, side: i % 2 ? 'port' : 'starboard', along: -0.4 + i * 0.025, height: 0.4 }));
    dmg.update(0, 0.016, ship({ shipClass: 'light_skiff', holes }), recorder().fx, { fx: false });
    expect(dmg.decalCount).toBe(16);
    expect(Math.min(...dmg.anchors().map((a) => a.id))).toBe(16);
    dmg.dispose();
    vis.dispose();
  });

  it('decal side, height and plank patching follow the hole', () => {
    const vis = ShipVisual.forClass('storm_brig', { kind: 'neutral' });
    const dmg = new HullDamage(vis);
    const { fx } = recorder();
    const h = (severity: number): Hole[] => [{ id: 7, severity, side: 'starboard', along: 0.2, height: 0.5 }];
    dmg.update(0, 0.016, ship({ holes: h(0.6) }), fx);
    let a = dmg.anchors()[0];
    expect(a.pos.x).toBeLessThan(0);              // starboard = −X
    expect(a.normal.x).toBeLessThan(0);
    expect(a.pos.z).toBeCloseTo(0.2 * vis.length, 5);
    expect(a.pos.y).toBeCloseTo(0.5 * vis.freeboard, 5);
    expect(a.planksShown).toBe(0);
    dmg.update(0, 0.016, ship({ holes: h(0.5) }), fx);
    expect(dmg.anchors()[0].planksShown).toBe(1);
    dmg.update(0, 0.016, ship({ holes: h(0.05) }), fx);
    a = dmg.anchors()[0];
    expect(a.planksShown).toBe(3);
    expect(a.peak).toBe(0.6);
    dmg.update(0, 0.016, ship({ holes: [] }), fx);
    expect(dmg.decalCount).toBe(0);
    expect(dmg.group.children.length).toBe(0);
    dmg.dispose();
    vis.dispose();
  });
});

describe('listRoll', () => {
  it('port holes heel the ship down to port in the renderer', () => {
    const roll = listRoll(ship({ holes: [{ id: 1, severity: 0.5, side: 'port', along: 0, height: 0.3 }], waterLevel: 1 }));
    expect(roll).toBeLessThan(0);
    // Through ShipVisual.animate's heel argument: the port gunwale must end up lower than with no list.
    const portY = (heel: number) => {
      const v = ShipVisual.forClass('storm_brig', { kind: 'neutral' });
      v.animate(3, 0.016, 0, 0, heel);
      v.root.updateMatrixWorld(true);
      const y = v.body.localToWorld(new THREE.Vector3(v.beam / 2, 0, 0)).y;
      v.dispose();
      return y;
    };
    expect(portY(roll)).toBeLessThan(portY(0) - 0.1);
  });
  it('starboard holes heel to starboard; no water → no list', () => {
    expect(listRoll(ship({ holes: [{ id: 1, severity: 0.5, side: 'starboard', along: 0, height: 0.3 }], waterLevel: 0.5 }))).toBeGreaterThan(0);
    expect(listRoll(ship({ holes: [{ id: 1, severity: 0.5, side: 'port', along: 0, height: 0.3 }], waterLevel: 0 }))).toBe(0);
  });
  it('sailTatter clamps and guards', () => {
    expect(sailTatter(ship({ sailDamage: 0.4 }))).toBe(0.4);
    expect(sailTatter(ship({ sailDamage: 3 }))).toBe(1);
    expect(sailTatter({ sailDamage: undefined as unknown as number })).toBe(0);
  });
});

describe('ShipVisual v4 (W1)', () => {
  it('freeboard comes from the shared hullFreeboard (unchanged formula)', () => {
    for (const cls of SHIP_CLASS_ORDER) {
      const v = ShipVisual.forClass(cls, { kind: 'neutral' });
      expect(v.freeboard).toBeCloseTo(0.75 + v.length * 0.045, 10);
      v.dispose();
    }
  });
  it('setSailTatter swaps sails to alpha-tested per-ship materials and back', () => {
    const v = ShipVisual.forClass('storm_brig', { kind: 'neutral' });
    const sails = () => v.body.children.filter((o) => (o as THREE.Mesh).isMesh && ((o as THREE.Mesh).geometry as THREE.BufferGeometry).getAttribute('uv') && (o as THREE.Mesh).position.y > v.freeboard) as THREE.Mesh[];
    const base = sails()[0].material as THREE.MeshLambertMaterial;
    v.setSailTatter(0.5);
    const torn = sails()[0].material as THREE.MeshLambertMaterial;
    expect(torn).not.toBe(base);
    expect(torn.alphaMap).toBeTruthy();
    expect(torn.alphaTest).toBeCloseTo(0.25, 5);
    v.setSailTatter(0);
    expect(sails()[0].material).toBe(base);
    v.dispose();
  });
});

describe('HullDamage drives effects', () => {
  it('leaks per hole (capped), breach gush, low-hull smoke, sail tear on increase', () => {
    const vis = ShipVisual.forClass('iron_frigate', { kind: 'neutral' });
    const dmg = new HullDamage(vis);
    const holes: Hole[] = [];
    for (let i = 0; i < 9; i++) holes.push({ id: i + 1, severity: 0.3 + i * 0.02, side: i % 2 ? 'port' : 'starboard', along: -0.3 + i * 0.07, height: 0.6 });
    holes.push({ id: 99, severity: 1.5, side: 'port', along: 0, height: 0 });
    const { fx, calls } = recorder();
    vis.animate(0, 0.016, 0, 0, 0);
    dmg.update(0, 0.016, ship({ shipClass: 'iron_frigate', holes, hullHealth: 50, maxHullHealth: 420, sailDamage: 0.1 }), fx);
    expect(calls.leak.length).toBe(6);        // MAX_FX_HOLES
    expect(calls.leak[0].sev).toBe(1.5);       // most severe first
    expect(calls.gush).toBe(1);
    expect(calls.smoke.length).toBe(3);        // 3 points on a 28 m hull
    expect(calls.smoke[0]).toBeGreaterThan(0.6);
    expect(calls.tear.length).toBe(0);         // first sight of sailDamage is not a tear
    // Outward directions point away from the hull side (heading 0: port = +X world).
    const portLeak = calls.leak.find((c, i) => i > 0 && c.out[0] > 0);
    expect(portLeak).toBeTruthy();
    const s2 = ship({ shipClass: 'iron_frigate', holes, hullHealth: 400, maxHullHealth: 420, sailDamage: 0.22 });
    dmg.update(0.1, 0.016, s2, fx);
    expect(calls.tear.length).toBe(1);
    expect(calls.smoke.length).toBe(3);        // healthy enough now → no new smoke
    // Particles off (far / leaving): decals keep updating, no effects.
    const before = calls.leak.length;
    dmg.update(0.2, 0.016, s2, fx, { fx: false });
    dmg.update(0.3, 0.016, { ...s2, sinking: true }, fx);
    expect(calls.leak.length).toBe(before);
    dmg.dispose();
    vis.dispose();
  });
});

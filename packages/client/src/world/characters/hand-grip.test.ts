import * as T from 'three';
import { describe, expect, it } from 'vitest';
import { LEN, Y } from './rig';
import { REFERENCE_IDS, referenceDims } from './reference-cast';
import { makeRefCtx } from './sculpt';
import { GRIP, buildHand } from './reference-hands';

const WRIST = Y.shoulder - LEN.upperArm - LEN.foreArm;

/** Hand-local vertices (offset from the wrist joint, x mirrored so both hands share the right hand's frame). */
function handVerts(id: typeof REFERENCE_IDS[number], quality: 'low' | 'medium' | 'high', side: 1 | -1) {
  const r = makeRefCtx(id, quality), x = side * referenceDims(id).sh;
  buildHand(r, side, x, WRIST, side > 0 ? 7 : 10);
  const out: T.Vector3[] = [];
  let tris = 0;
  for (const g of r.s.parts) {
    const p = g.getAttribute('position');
    tris += p.count / 3;
    for (let i = 0; i < p.count; i++) out.push(new T.Vector3((p.getX(i) - x) * -side, p.getY(i) - WRIST, p.getZ(i)));
  }
  return { verts: out, tris };
}

describe('reference hands', () => {
  it.each(['low', 'medium', 'high'] as const)('keep the grip channel clear and stay compact (%s)', (q) => {
    const bad: string[] = [];
    for (const id of REFERENCE_IDS) for (const side of [1, -1] as const) {
      const { verts, tris } = handVerts(id, q, side);
      // Each hand gets half the region ceiling (reference-budget.test.ts).
      const cap = { low: 190, medium: 1075, high: 2000 }[q];
      if (tris > cap) bad.push(`${id} ${side} ${tris} tris > ${cap}`);
      for (const v of verts) {
        expect(Number.isFinite(v.x + v.y + v.z)).toBe(true);
        // Hands stay near their wrist (no stray parts).
        if (v.length() > 0.22) { bad.push(`${id} ${side}: vertex ${v.length().toFixed(3)} m from the wrist`); break; }
      }
      // Nothing of the hand inside the handle channel around the grip point (props are held there).
      let inside = 0;
      for (const v of verts) {
        const d = v.clone().sub(GRIP.point), a = d.dot(GRIP.axis);
        if (Math.abs(a) < 0.05 && d.addScaledVector(GRIP.axis, -a).length() < GRIP.R - 0.004) inside++;
      }
      if (inside) bad.push(`${id} ${side} ${q}: ${inside} vertices inside the grip channel`);
    }
    expect(bad).toEqual([]);
  }, 60_000);

  it('is deterministic and mirrors left/right', () => {
    const a = handVerts('player-captain', 'high', 1).verts, b = handVerts('player-captain', 'high', -1).verts;
    expect(a.length).toBe(b.length);
    // Mirroring flips triangle winding, so compare the vertex sets, not their order.
    const key = (v: T.Vector3) => `${v.x.toFixed(5)},${v.y.toFixed(5)},${v.z.toFixed(5)}`.replace(/-0\.00000/g, '0.00000');
    expect(a.map(key).sort()).toEqual(b.map(key).sort());
    expect(handVerts('player-captain', 'high', 1).verts.map(key)).toEqual(a.map(key));
  }, 60_000);
});

import { describe, expect, it } from 'vitest';
import { REFERENCE_CAST } from './reference-cast';
import { HEAD } from './sculpt';
import { HeadSurface, headMesh } from './head-mesh';
import { faceShapeFor } from './reference-head';

// (The test follows the face parameter set a model actually uses: faceKind when given, e.g. the male 'sea-captain'.)
// reference-hair.ts places hair, beards and hats against the frozen HEAD envelope, so the sculpted head mesh must keep
// the skull silhouette and the jaw/chin front where the envelope says they are.
describe('displaced head mesh stays inside the frozen HEAD envelope', () => {
  const cases = REFERENCE_CAST.flatMap(c => ([0, 1, 2] as const).map(lod => ({ id: c.id, kind: 'faceKind' in c ? c.faceKind : c.kind, F: c.female, lod })));
  it.each(cases)('$id lod $lod', ({ kind, F, lod }) => {
    const k = F ? 'f' : 'm';
    const surf = new HeadSurface(faceShapeFor(kind, F, lod));
    const g = headMesh(surf), p = g.getAttribute('position'), n = g.getAttribute('normal');
    let top = -1, half = 0, back = 0, outward = 0;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      top = Math.max(top, y);
      if (Math.abs(y - HEAD.cy) < .03) { half = Math.max(half, Math.abs(x)); back = Math.min(back, z); }
      // Normals point away from the skull centre almost everywhere (winding check).
      if (n.getX(i) * x + n.getY(i) * (y - HEAD.cy) + n.getZ(i) * z > 0) outward++;
    }
    expect(Math.abs(top - HEAD.top[k])).toBeLessThan(.004);
    expect(Math.abs(half - HEAD.rx[k])).toBeLessThan(.004);
    expect(Math.abs(-back - HEAD.rz[k])).toBeLessThan(.004);
    expect(outward / p.count).toBeGreaterThan(.97);
    // Jaw/chin front within 8 mm of where the envelope put it (front of the skull ∪ jaw ellipsoids), below the lips
    // where beards and stubble sit.
    const jaw = HEAD.jaw[k], sk = { rx: HEAD.rx[k], ry: HEAD.ry[k], rz: HEAD.rz[k] };
    const front = (x: number, y: number) => Math.max(
      sk.rz * Math.sqrt(Math.max(0, 1 - (x / sk.rx) ** 2 - ((y - HEAD.cy) / sk.ry) ** 2)),
      jaw.cz + jaw.rz * Math.sqrt(Math.max(0, 1 - (x / jaw.rx) ** 2 - ((y - jaw.cy) / jaw.ry) ** 2)));
    for (const y of [HEAD.mouthY - .03, HEAD.mouthY - .045, HEAD.mouthY - .06]) for (const x of [0, .03, -.05]) {
      expect(Math.abs(surf.at(x, y).z - front(x, y)), `jaw front at ${x},${y}`).toBeLessThan(.008);
    }
    // Eye, brow and mouth heights still sit on the front of the face (no hole, no runaway relief).
    for (const [x, y] of [[HEAD.eyeX * 1.6, HEAD.browY], [0, HEAD.mouthY], [0, HEAD.noseY]]) {
      const z = surf.at(x, y).z;
      expect(z).toBeGreaterThan(.075);
      expect(z).toBeLessThan(.17);
    }
    g.dispose();
  });

  it('is deterministic', () => {
    const a = headMesh(new HeadSurface(faceShapeFor('gunner', false, 2))).getAttribute('position').array;
    const b = headMesh(new HeadSurface(faceShapeFor('gunner', false, 2))).getAttribute('position').array;
    expect(Array.from(a)).toEqual(Array.from(b));
  });
});

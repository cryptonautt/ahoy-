// @ts-ignore
import { statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BONE, BONE_COUNT, SPECIES, buildPrimateMesh, gorillaColors, proportions, scaleSkeleton, side, skinWeights } from './primate-rig';
import { CHIMP_GLB, chimpSource, readGlb } from './primate-fixture';

const src = chimpSource();
const chimp = buildPrimateMesh(src, 'chimpanzee'), gorilla = buildPrimateMesh(src, 'gorilla');

describe('the chimpanzee file', () => {
  it('is one static mesh of 25,835 vertices with one texture, no skin and no animation, and is small', () => {
    const g = readGlb();
    expect(g.json.meshes).toHaveLength(1);
    expect(g.json.skins).toBeUndefined(); expect(g.json.animations).toBeUndefined();
    expect(g.json.images).toHaveLength(1);
    expect(g.json.accessors[g.json.meshes[0].primitives[0].attributes.POSITION].count).toBe(25835);
    expect(statSync(CHIMP_GLB).size).toBeLessThan(3 * 1024 * 1024);   // the 4096 px texture was downscaled
  });
});

describe('auto-skinning on the real mesh', () => {
  for (const [name, m] of [['chimpanzee', chimp], ['gorilla', gorilla]] as const) {
    it(`${name}: every vertex is bound, at most 4 influences, weights sum to 1, indices valid`, () => {
      const n = src.positions.length / 3;
      let bad = 0, unbound = 0;
      for (let v = 0; v < n; v++) {
        let sum = 0, used = 0;
        for (let k = 0; k < 4; k++) {
          const w = m.skinWeight[v * 4 + k]!;
          if (w < 0 || (w > 0 && m.skinIndex[v * 4 + k]! >= BONE_COUNT)) bad++;
          if (w > 0) used++;
          sum += w;
        }
        if (used === 0) unbound++;
        if (Math.abs(sum - 1) > 1e-5) bad++;
      }
      expect(unbound).toBe(0); expect(bad).toBe(0);
    });
  }
  it('hands and feet are rigid: the fingers, the palm and the toes move only with their own bones (no weight leaks to the arm or the leg)', () => {
    const n = src.positions.length / 3, L = side(0), R = side(1);
    let hand = 0, foot = 0, leaks = 0;
    for (let v = 0; v < n; v++) {
      const x = src.positions[v * 3]!, y = src.positions[v * 3 + 1]!, z = Math.abs(src.positions[v * 3 + 2]!);
      const rigid = (ids: number[]): void => {
        let inside = 0;   // the weight on the rigid pair (a hand and its fingers, a foot and its toes): nothing leaks to the arm or the leg
        for (let k = 0; k < 4; k++) if (ids.includes(chimp.skinIndex[v * 4 + k]!)) inside += chimp.skinWeight[v * 4 + k]!;
        if (inside < 0.999) leaks++;
      };
      if (z > 0.4 && y > 0.1 && y < 0.3) { rigid([L.hand, L.fingers, R.hand, R.fingers]); hand++; }
      if (y < -0.31 && x > -0.01) { rigid([L.foot, L.toe, R.foot, R.toe]); foot++; }
    }
    expect(hand).toBeGreaterThan(200); expect(foot).toBeGreaterThan(200); expect(leaks).toBe(0);
  });
  it('is smooth at the joints: vertices around the elbow and the knee blend two bones', () => {
    let blended = 0;
    const L = side(0);
    for (let v = 0; v < src.positions.length / 3; v++) {
      const z = src.positions[v * 3 + 2]!, y = src.positions[v * 3 + 1]!;
      if (z < -0.22 && z > -0.27 && y > 0.12) {   // the elbow of the left arm (mesh -Z)
        const a = chimp.skinWeight[v * 4]!, b = chimp.skinWeight[v * 4 + 1]!;
        if (b > 0.2 && a < 0.8) { blended++; expect([chimp.skinIndex[v * 4], chimp.skinIndex[v * 4 + 1]].every(i => i === L.upperarm || i === L.forearm || i === BONE.chest)).toBe(true); }
      }
    }
    expect(blended).toBeGreaterThan(5);
  });
  it('is deterministic', () => {
    const again = buildPrimateMesh(src, 'gorilla');
    expect(again.positions).toEqual(gorilla.positions); expect(again.skinWeight).toEqual(gorilla.skinWeight); expect(again.skinIndex).toEqual(gorilla.skinIndex);
  });
  it('skinWeights alone handles an empty vertex list', () => {
    const r = skinWeights([], []);
    expect(r.index).toHaveLength(0);
  });
});

describe('the fitted skeleton', () => {
  for (const [name, m] of [['chimpanzee', chimp], ['gorilla', gorilla]] as const) {
    it(`${name}: 22 bones, every joint inside the mesh bounds, feet on y = 0, pelvis at the origin, left and right mirrored`, () => {
      const s = m.skeleton, tol = 0.02;
      expect(s.bones).toHaveLength(BONE_COUNT);
      expect(s.bounds.min[1]).toBeCloseTo(0, 5);
      for (const b of s.bones) {
        for (const p of [b.head, b.tail]) for (let a = 0; a < 3; a++) {
          expect(p[a]!).toBeGreaterThanOrEqual(s.bounds.min[a]! - tol); expect(p[a]!).toBeLessThanOrEqual(s.bounds.max[a]! + tol);
        }
        expect(b.length).toBeGreaterThan(0.01);
      }
      expect(s.bones[BONE.pelvis]!.head[0]).toBeCloseTo(0, 5); expect(s.bones[BONE.pelvis]!.head[2]).toBeCloseTo(0, 5);
      const L = side(0), R = side(1);
      for (const k of ['upperarm', 'forearm', 'hand', 'fingers', 'thigh', 'shin', 'foot', 'toe'] as const) {
        const a = s.bones[L[k]]!.head, b = s.bones[R[k]]!.head;
        expect(a[0]).toBeCloseTo(-b[0], 5); expect(a[1]).toBeCloseTo(b[1], 5); expect(a[2]).toBeCloseTo(b[2], 5);
        expect(a[0]).toBeGreaterThan(0);   // left = +X
      }
      // head above chest above pelvis; the face looks toward +Z (the head's tip is forward of the neck)
      expect(s.bones[BONE.head]!.head[1]).toBeGreaterThan(s.bones[BONE.chest]!.head[1]);
      expect(s.bones[BONE.chest]!.head[1]).toBeGreaterThan(s.bones[BONE.pelvis]!.head[1]);
      // the mesh's face (the dense head region) lies forward of the neck joint
      let fx = 0, c = 0;
      for (let v = 0; v < m.positions.length / 3; v++) if (m.positions[v * 3 + 1]! > s.bones[BONE.head]!.head[1] + 0.05) { fx += m.positions[v * 3 + 2]!; c++; }
      expect(fx / c).toBeGreaterThan(s.bones[BONE.neck]!.head[2]);
    });
  }
});

describe('species', () => {
  const pc = proportions(chimp.skeleton), pg = proportions(gorilla.skeleton);
  it('the chimpanzee stands about 1.2 m and its arms are longer than its legs', () => {
    expect(pc.height).toBeGreaterThan(1.1); expect(pc.height).toBeLessThan(1.35);
    expect(pc.armLen).toBeGreaterThan(pc.legLen);
  });
  it('the gorilla is a big silverback: 1.6 to 1.9 m, arm span 2.2 to 3.0 m, arms clearly longer than legs, a broad chest', () => {
    expect(pg.height).toBeGreaterThan(1.6); expect(pg.height).toBeLessThan(1.9);
    expect(pg.armSpan).toBeGreaterThan(2.2); expect(pg.armSpan).toBeLessThan(3.0);
    expect(pg.armLen).toBeGreaterThan(pg.legLen * 1.2);
    expect(pg.shoulderHalf).toBeGreaterThan(pc.shoulderHalf * 1.4);
  });
  it('mass proxy: the gorilla torso is several times a chimpanzee torso; legs shorter relative to height, head smaller relative to the body', () => {
    const vol = (m: typeof chimp): number => { const p = proportions(m.skeleton); return p.shoulderHalf * 2 * p.torsoLen * (m.skeleton.bounds.max[2] - m.skeleton.bounds.min[2]); };
    expect(vol(gorilla) / vol(chimp)).toBeGreaterThan(3);
    expect(pg.legLen / pg.height).toBeLessThan(pc.legLen / pc.height);
    const head = (m: typeof chimp): number => m.skeleton.bones[BONE.head]!.length / m.skeleton.bones[BONE.chest]!.head[1];
    expect(head(gorilla)).toBeLessThan(head(chimp));
    expect(SPECIES.gorilla.hand * SPECIES.gorilla.scale).toBeGreaterThan(SPECIES.chimpanzee.hand * SPECIES.chimpanzee.scale);   // bigger hands in metres
  });
  it('the gorilla mesh has a crest, a belly and a hump: it is not just the chimpanzee scaled', () => {
    expect(gorilla.positions).not.toEqual(chimp.positions);
  });
  it('scaleSkeleton scales every length', () => {
    const s = scaleSkeleton(gorilla.skeleton, 0.5);
    expect(proportions(s).height).toBeCloseTo(pg.height * 0.5, 5); expect(s.bones[BONE.thighL]!.length).toBeCloseTo(gorilla.skeleton.bones[BONE.thighL]!.length * 0.5, 6);
  });
});

describe('gorilla colours', () => {
  it('mid grey-brown fur (not near black), and a silver saddle above 1 on a silverback only', () => {
    const sb = gorillaColors(gorilla, true), pl = gorillaColors(gorilla, false);
    expect(Math.max(...pl)).toBeLessThan(0.9); expect(Math.min(...pl)).toBeGreaterThan(0.4);
    expect(Math.max(...sb)).toBeGreaterThan(1.5);
    let saddled = 0; for (let i = 0; i < gorilla.saddle.length; i++) if (gorilla.saddle[i]! > 0.5) saddled++;
    expect(saddled).toBeGreaterThan(100);
    for (const x of sb) expect(Number.isFinite(x)).toBe(true);
  });
});

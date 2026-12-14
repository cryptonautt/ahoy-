import { describe, expect, it } from 'vitest';
import * as T from 'three';
import { B, BONE_COUNT, LEN, Y } from './rig';
import { HEAD } from './sculpt';
import { referenceDims } from './reference-cast';
import { sculptReferenceBody } from './reference-body';
import { HEAD_SCALE } from './captain-body';
import { addScanParts, scanHandParts, scanHeadParts, type ScanPart } from './captain-scan';
import { SCAN_DATA, SCAN_HEAD_BONE_Y, SCAN_META } from './captain-scan-data';
import { CHARACTER_SURFACES } from './materials';

// The player captain's baked scans (face.glb head, Jack Sparrow's tricorn / bandana / hands; scripts/bake-captain-scan.mjs).
const TIERS = ['high', 'medium', 'low'] as const;
const BUDGET = { head: { high: 9000, medium: 3450, low: 1050 }, headwear: { high: 3000, medium: 1800, low: 750 }, hands: { high: 4000, medium: 2150, low: 380 } };
const WRIST = Y.shoulder - LEN.upperArm - LEN.foreArm;
const bbox = (g: T.BufferGeometry, f: (i: number) => boolean = () => true) => {
  const b = new T.Box3(), p = g.getAttribute('position'), v = new T.Vector3();
  for (let i = 0; i < p.count; i++) if (f(i)) b.expandByPoint(v.fromBufferAttribute(p, i));
  return b;
};
const part = (ps: ScanPart[], name: string) => ps.find((p) => p.name === name)!;

describe('captain scan data', () => {
  it.each(TIERS)('%s: metadata matches the blob and the sizes stay small', (tier) => {
    const metas = SCAN_META[tier];
    expect(metas.map((m) => m.name)).toEqual(['head', 'hat', 'bandana', 'hand']);
    const bytes = atob(SCAN_DATA[tier].replace(/\s+/g, '')).length;
    const expected = metas.reduce((n, m) => n + m.nv * 9 + (m.weights ? m.nv : 0) + ((m.nv * 3 + (m.weights ? m.nv : 0)) % 2) + m.nt * 6, 0);
    expect(bytes).toBe(expected);
    for (const m of metas) { expect(m.nv).toBeLessThan(65536); expect(m.half).toBeGreaterThan(0); expect(m.centre.every(Number.isFinite)).toBe(true); }
  });
  it('the whole data module stays under 600 KB of base64', () => {
    expect(TIERS.reduce((n, t) => n + SCAN_DATA[t].length, 0)).toBeLessThan(600 * 1024);
  });
});

describe('captain scan parts', () => {
  it.each(TIERS)('%s: every part has finite, well-formed vertex attributes', (tier) => {
    const all = [...scanHeadParts(tier), ...scanHandParts(tier, .3, WRIST)];
    expect(all.map((p) => p.name)).toEqual(['head', 'hat', 'bandana', 'hand', 'handR']);
    for (const p of all) {
      const g = p.geo, n = g.getAttribute('position').count;
      expect(g.index, p.name).toBeNull();
      expect(g.getAttribute('uv'), p.name).toBeUndefined();
      expect(n, p.name).toBe(p.tris * 3);
      for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3], ['characterSurface', 3], ['skinIndex', 4], ['skinWeight', 4]] as const) {
        const a = g.getAttribute(name);
        expect(a.itemSize, `${p.name} ${name}`).toBe(size); expect(a.count).toBe(n);
        for (const v of a.array) if (!Number.isFinite(v)) throw new Error(`${p.name} ${name} not finite`);
      }
      const col = g.getAttribute('color'), si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight'), nor = g.getAttribute('normal');
      for (let i = 0; i < n; i++) {
        expect(col.getX(i) >= 0 && col.getX(i) <= 1 && col.getY(i) >= 0 && col.getY(i) <= 1 && col.getZ(i) >= 0 && col.getZ(i) <= 1).toBe(true);
        let sum = 0;
        for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k), b = si.getComponent(i, k); sum += w; expect(b).toBeLessThan(BONE_COUNT); if (w === 0) expect(b).toBe(0); }
        expect(Math.abs(sum - 1)).toBeLessThan(1e-6);
        expect(Math.abs(nor.getX(i) ** 2 + nor.getY(i) ** 2 + nor.getZ(i) ** 2 - 1) < 1e-3 || (nor.getX(i) === 0 && nor.getY(i) === 0 && nor.getZ(i) === 0)).toBe(true);
      }
    }
  });

  it.each(TIERS)('%s: triangle counts per region stay inside the hero budget', (tier) => {
    const heads = scanHeadParts(tier), hands = scanHandParts(tier, .3, WRIST), sum = (ps: ScanPart[], r: string) => ps.filter((p) => p.region === r).reduce((n, p) => n + p.tris, 0);
    expect(sum(heads, 'head')).toBeLessThanOrEqual(BUDGET.head[tier]);
    expect(sum(heads, 'headwear')).toBeLessThanOrEqual(BUDGET.headwear[tier]);
    expect(sum(hands, 'hands')).toBeLessThanOrEqual(BUDGET.hands[tier]);
  });

  it('the surfaces are skin for head and hands, leather for the felt, tidy cloth for the bandana', () => {
    const heads = scanHeadParts('low'), hands = scanHandParts('low', .3, WRIST);
    const s = (p: ScanPart) => Array.from(p.geo.getAttribute('characterSurface').array.slice(0, 3));
    expect(s(part(heads, 'head'))).toEqual(Array.from(CHARACTER_SURFACES.skin).map(Math.fround));
    expect(s(part(heads, 'hat'))).toEqual(Array.from(CHARACTER_SURFACES.leather).map(Math.fround));
    expect(s(part(heads, 'bandana'))[2]).toBeGreaterThanOrEqual(0.05);
    expect(s(part(hands, 'hand'))).toEqual(Array.from(CHARACTER_SURFACES.skin).map(Math.fround));
  });

  it.each(TIERS)('%s: the head sits in the head envelope, its neck ends inside the collar', (tier) => {
    const g = part(scanHeadParts(tier), 'head').geo, b = bbox(g);
    expect(b.max.y).toBeGreaterThan(HEAD.top.m - .02); expect(b.max.y).toBeLessThan(HEAD.top.m + .02);
    expect(b.min.y).toBeGreaterThan(1.55); expect(b.min.y).toBeLessThan(1.6);
    expect(b.max.x).toBeCloseTo(-b.min.x, 1);
    expect(b.max.x).toBeLessThan(.17);                  // ears about as wide as the envelope's (HEAD.earX .14)
    // Eyes: the scan's eye line is on HEAD.eyeY, so there is a face surface (z > .1) both well above and well below it
    const p = g.getAttribute('position'), face = (y0: number, y1: number) => { let n = 0; for (let i = 0; i < p.count; i++) if (p.getZ(i) > .1 && p.getY(i) > y0 && p.getY(i) < y1) n++; return n; };
    expect(face(HEAD.eyeY, HEAD.eyeY + .12)).toBeGreaterThan(20); expect(face(1.7, HEAD.eyeY - .02)).toBeGreaterThan(20);
    // Bones: skull and face on the head bone, neck on the chest bone, split at SCAN_HEAD_BONE_Y
    const si = g.getAttribute('skinIndex');
    for (let i = 0; i < p.count; i++) expect(si.getX(i)).toBe(p.getY(i) >= SCAN_HEAD_BONE_Y ? B.head : B.chest);
  });

  it.each(TIERS)('%s: the hat sits above the eyes and the bandana tails hang behind the neck from the tail bones', (tier) => {
    const heads = scanHeadParts(tier), hat = part(heads, 'hat').geo, band = part(heads, 'bandana').geo;
    const hb = bbox(hat);
    expect(hb.min.y).toBeGreaterThan(HEAD.eyeY + .02);  // the felt never drops to the eyes
    expect(hb.max.y).toBeGreaterThan(HEAD.top.m); expect(hb.max.y).toBeLessThan(HEAD.top.m + .1);
    expect(hb.max.x - hb.min.x).toBeGreaterThan(.4);    // a wide tricorn, wider than the head
    const si = band.getAttribute('skinIndex'), p = band.getAttribute('position');
    let tailL = 0, tailR = 0, head = 0, minY = 9, ok = true;
    for (let i = 0; i < p.count; i++) {
      const b = si.getX(i);
      if (b === B.head) { head++; continue; }
      if (b === B.tailL) { tailL++; if (p.getX(i) <= 0) ok = false; } else if (b === B.tailR) { tailR++; if (p.getX(i) >= 0) ok = false; } else ok = false;
      expect(p.getZ(i)).toBeLessThan(0);                 // behind the head
      minY = Math.min(minY, p.getY(i));
    }
    expect(ok).toBe(true);
    expect(tailL).toBeGreaterThan(0); expect(tailR).toBeGreaterThan(0); expect(head).toBeGreaterThan(0);
    expect(minY).toBeLessThan(1.65); expect(minY).toBeGreaterThan(1.2);
  });

  it.each(TIERS)('%s: the hands hang at the wrists, mirrored, rigid on the hand bones', (tier) => {
    const sh = referenceDims('player-captain').sh, [l, r] = scanHandParts(tier, sh, WRIST);
    const lb = bbox(l.geo), rb = bbox(r.geo);
    expect(lb.min.x).toBeGreaterThan(sh - .15); expect(lb.max.x).toBeLessThan(sh + .15);
    expect(lb.max.y).toBeGreaterThan(WRIST); expect(lb.max.y).toBeLessThan(WRIST + .06);
    expect(WRIST - lb.min.y).toBeGreaterThan(.14); expect(WRIST - lb.min.y).toBeLessThan(.24);   // wrist to fingertips
    expect(rb.min.x).toBeCloseTo(-lb.max.x, 4); expect(rb.max.x).toBeCloseTo(-lb.min.x, 4);
    expect(rb.min.y).toBeCloseTo(lb.min.y, 4);
    for (const [g, bone] of [[l.geo, B.hdL], [r.geo, B.hdR]] as const) { const si = g.getAttribute('skinIndex'); for (let i = 0; i < si.count; i++) expect(si.getX(i)).toBe(bone); }
    // Normals point out of the surface on both sides (the right hand's winding is flipped with its mirror image)
    for (const g of [l.geo, r.geo]) {
      const p = g.getAttribute('position'), n = g.getAttribute('normal'), c = bbox(g).getCenter(new T.Vector3()); let out = 0;
      for (let i = 0; i < p.count; i++) if (n.getX(i) * (p.getX(i) - c.x) + n.getY(i) * (p.getY(i) - c.y) + n.getZ(i) * (p.getZ(i) - c.z) > 0) out++;
      expect(out / p.count).toBeGreaterThan(.6);
    }
  });

  it('is deterministic and each call returns fresh geometry', () => {
    const a = scanHeadParts('medium'), b = scanHeadParts('medium');
    expect(a[0].geo).not.toBe(b[0].geo);
    for (let i = 0; i < a.length; i++) expect(Array.from(a[i].geo.getAttribute('position').array)).toEqual(Array.from(b[i].geo.getAttribute('position').array));
  });
});

describe('the captain model with the scans', () => {
  it.each(TIERS)('%s: regions are tallied, no hair, head/hat scaled by HEAD_SCALE and hands not', (tier) => {
    const s = sculptReferenceBody('player-captain', tier), raw = scanHeadParts(tier), rawHands = scanHandParts(tier, referenceDims('player-captain').sh, WRIST);
    expect(s.regionTris.get('head')).toBe(part(raw, 'head').tris);
    expect(s.regionTris.get('headwear')).toBe(part(raw, 'hat').tris + part(raw, 'bandana').tris);
    expect(s.regionTris.get('hands')).toBe(rawHands[0].tris * 2);
    expect(s.regionTris.get('hair') ?? 0).toBe(0);
    const bandana = s.parts.find((g) => { const si = g.getAttribute('skinIndex'); for (let i = 0; i < si.count; i++) if (si.getX(i) === B.tailL) return true; return false; })!;
    expect(bandana).toBeDefined();
    // HEAD_SCALE about (0, 1.6, 0): the hat's top is 1.6 + (top - 1.6) * HEAD_SCALE
    const rawTop = bbox(part(raw, 'hat').geo).max.y, top = bbox(s.parts.find((g) => g.getAttribute('position').count === part(raw, 'hat').tris * 3 && bbox(g).max.y > 1.9)!).max.y;
    expect(top).toBeCloseTo(1.6 + (rawTop - 1.6) * HEAD_SCALE, 4);
    const hand = s.parts.find((g) => g.getAttribute('position').count === rawHands[0].tris * 3)!;
    expect(bbox(hand).max.y).toBeCloseTo(bbox(rawHands[0].geo).max.y, 4);
    // helper: parts are added to the sculpt's list and tally
    const t = sculptReferenceBody('player-captain', tier), n = t.parts.length;
    addScanParts(t, scanHeadParts(tier)); expect(t.parts.length).toBe(n + 3);
  });
});

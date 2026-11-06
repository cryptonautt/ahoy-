import { describe, expect, it } from 'vitest';
import { REFERENCE_IDS, type ReferenceId } from './reference-cast';
import { HEAD, makeRefCtx } from './sculpt';
import { buildHair, buildHeadwear } from './reference-hair';
import { headEnv, skullR } from './hair-geo';

// Fit checks for hair, beards and headwear against the frozen HEAD envelope only (the face is re-sculpted separately):
// the eyes, brows and mouth stay visible from the front, nothing above the brow line sinks into the skull, and every
// build is deterministic.
const QUALITIES = ['low', 'medium', 'high'] as const;
function build(id: ReferenceId, q: typeof QUALITIES[number], which: 'hair' | 'headwear') {
  const r = makeRefCtx(id, q);
  (which === 'hair' ? buildHair : buildHeadwear)(r);
  const pts: number[] = [];
  for (const g of r.s.parts) { const p = g.getAttribute('position'); for (let i = 0; i < p.count; i++) pts.push(p.getX(i), p.getY(i), p.getZ(i)); g.dispose(); }
  return { r, pts };
}

describe('hair and headwear fit', () => {
  it.each(REFERENCE_IDS.flatMap(id => QUALITIES.map(q => [id, q] as const)))('%s %s keeps the face clear and sits on the skull', (id, q) => {
    for (const which of ['hair', 'headwear'] as const) {
      const { r, pts } = build(id, q, which), e = headEnv(r), bad: string[] = [];
      for (let i = 0; i < pts.length; i += 3) {
        const x = pts[i], y = pts[i + 1], z = pts[i + 2], at = `${which} (${x.toFixed(3)}, ${y.toFixed(3)}, ${z.toFixed(3)})`;
        if (z > .08) {
          for (const side of [-1, 1]) {
            // Eye box: the iris and most of the white (spectacle rims may circle it).
            if (Math.abs(x - side * HEAD.eyeX) < .016 && Math.abs(y - HEAD.eyeY) < .012) bad.push(`eye: ${at}`);
            if (Math.abs(x - side * .055) < .03 && y > HEAD.browY - .006 && y < HEAD.browY + .008) bad.push(`brow: ${at}`);
          }
          if (Math.abs(x) < .03 && Math.abs(y - HEAD.mouthY) < .008) bad.push(`mouth: ${at}`);
        }
        // Locks bury their roots in the scalp, so hair only flags gross sinking; headwear must sit on top.
        if (y > HEAD.browY + .03 && skullR(e, [x, y, z]) < (which === 'hair' ? .9 : .965)) bad.push(`sunk: ${at} r=${skullR(e, [x, y, z]).toFixed(3)}`);
      }
      expect(bad.slice(0, 5), `${id} ${q}`).toEqual([]);
    }
  });

  it('is deterministic', () => {
    for (const id of ['player-captain', 'stormcaller-saboteur', 'fisher-deckhand'] as const) for (const which of ['hair', 'headwear'] as const) {
      const a = build(id, 'high', which).pts, b = build(id, 'high', which).pts;
      expect(a.length > 0 || (id === 'player-captain' && which === 'headwear')).toBe(true);
      expect(a).toEqual(b);
    }
  });
});

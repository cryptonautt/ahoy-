// v4 Phase C (design §2.3, D5): the shared deck copy must produce EXACTLY the client's anchors.
// (a) client/src/world/deck.ts is pure (no imports): both builders get the same shared hullInfo → identical layouts.
// (b) the client's real hull: ShipVisual.forClass(cls).layout (HullInfo built inside ships.ts from three.js geometry
//     code) vs deckLayoutFor(cls) within 1 mm — catches drift between ships.ts and shared hullInfo().
import { describe, expect, it } from 'vitest';
import { buildDeckLayout as clientBuild, type DeckLayout as ClientLayout } from '../../../client/src/world/deck';
import { SHIP_CLASS_ORDER, type ShipClassId } from '../types.js';
import { hullInfo } from './hull.js';
import { buildDeckLayout, type DeckLayout } from './layout.js';
import { deckLayoutFor } from './spots.js';

type AnyLayout = DeckLayout | ClientLayout;
const KEYS = ['helm', 'cannons', 'repair', 'bail', 'fishing', 'idle'] as const;

/** Every number a layout exposes: anchors, showcase, obstacles, castle, stairs, and surfaceAt / maxX samples. */
function flat(l: AnyLayout): Record<string, number> {
  const out: Record<string, number> = { length: l.length };
  const put = (k: string, o: object) => { for (const [f, v] of Object.entries(o)) if (typeof v === 'number') out[`${k}.${f}`] = v; };
  for (const k of KEYS) { out[`${k}.n`] = l[k].length; l[k].forEach((s, i) => put(`${k}[${i}]`, s)); }
  put('showcase', l.showcase);
  out['obstacles.n'] = l.obstacles.length;
  l.obstacles.forEach((o, i) => put(`obstacles[${i}]`, { clear: -1, ...o }));
  if (l.castle) put('castle', l.castle);
  l.stairs.forEach((s, i) => put(`stairs[${i}]`, s));
  for (let t = 0; t <= 20; t++) {
    const z = -l.length / 2 + (t / 20) * l.length;
    out[`maxX@${t}`] = l.maxX(z);
    out[`surface@${t}`] = l.surfaceAt(0, z);
  }
  return out;
}

describe('deck parity: shared copy vs client deck.ts', () => {
  it.each(SHIP_CLASS_ORDER)('%s: identical layout from the same HullInfo', (cls: ShipClassId) => {
    const h = hullInfo(cls);
    expect(flat(buildDeckLayout(h))).toEqual(flat(clientBuild(h)));
  });

  it('every anchor matches the client ShipVisual hull within 1 mm (ships.ts hullInfo parity)', async () => {
    // Non-literal path: keeps three.js / DOM client code out of the shared tsc program; vitest still resolves it.
    const shipsPath = '../../../client/src/world/ships';
    // The client builds canvas textures for the hull materials; Node has no DOM, so give it a no-op canvas for this test only.
    const g = globalThis as { document?: unknown };
    const hadDocument = 'document' in g;
    if (!hadDocument) {
      const noop: unknown = new Proxy(function () { /* no-op */ }, { get: () => noop, apply: () => noop });
      g.document = { createElement: () => ({ width: 0, height: 0, getContext: () => noop }) };
    }
    try {
    const { ShipVisual } = (await import(/* @vite-ignore */ shipsPath)) as { ShipVisual: { forClass(c: ShipClassId, look: { kind: 'neutral' }): { layout: ClientLayout } } };
    for (const cls of SHIP_CLASS_ORDER) {
      const client = flat(ShipVisual.forClass(cls, { kind: 'neutral' }).layout);
      const shared = flat(deckLayoutFor(cls));
      expect(Object.keys(shared).sort(), cls).toEqual(Object.keys(client).sort());
      for (const k of Object.keys(shared)) expect(Math.abs(shared[k] - client[k]), `${cls} ${k}`).toBeLessThanOrEqual(1e-3);
    }
    } finally { if (!hadDocument) delete g.document; }
  }, 30_000);
});

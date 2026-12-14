import { describe, expect, it } from 'vitest';
import { REFERENCE_IDS } from './reference-cast';
import { sculptReferenceBody } from './reference-body';

// Triangle ceilings for the reference-cast bodies (max over all 11 ids). Baseline before the 2026-11-05 asset pass, in
// low / medium / high: total 4956 / 15496 / 26000; body 2993 / 8891 / 14559; head 950 / 2476 / 4318;
// hands 336 / 1440 / 2688; hair 1122 / 4424 / 7184; headwear 308 / 1264 / 1872.
// Deck crew render one quality step down, so 'low' is what most figures cost on medium settings: keep it nearly flat.
// A region may go over its own line only by taking triangles from another region's allowance with that owner's agreement.
// Check with: npx tsx scripts/character-stats.ts --regions
const TOTAL = { low: 5250, medium: 18700, high: 32500 };
const REGION: Record<string, { low: number; medium: number; high: number }> = {
  body: { low: 3050, medium: 9600, high: 16000 },
  head: { low: 1050, medium: 3300, high: 6000 },
  hands: { low: 380, medium: 2150, high: 4000 },
  hair: { low: 1200, medium: 5200, high: 8800 },
  headwear: { low: 320, medium: 1450, high: 2200 },
};

// The video captain ('player-captain') is the hero model: a full coat with thickness, nine buttons a side, tricorn,
// baldric, necklaces, boots and a detailed face. It gets its own moderately higher ceilings (measured 2026-12: total
// ~6.2k / 18.3k / 34.5k); every other model keeps the shared ceilings above. Its head, hat, bandana and hands are the baked scans
// of captain-scan.ts (head 999 / 3399 / 8799, headwear 470 / 1080 / 2931, hands 378 / 1238 / 3658 triangles).
const HERO_TOTAL = { low: 7000, medium: 19500, high: 36000 };
const HERO_REGION: Record<string, { low: number; medium: number; high: number }> = {
  body: { low: 4900, medium: 12000, high: 21500 },
  head: { low: 1050, medium: 3450, high: 9000 }, // the face scan (captain-scan.ts: ~1.0k / 3.4k / 8.8k triangles) replaces the procedural head
  hands: { low: 380, medium: 2150, high: 4000 },
  hair: { low: 1200, medium: 5200, high: 8800 },
  headwear: { low: 750, medium: 1800, high: 3000 },
};

describe('reference-cast triangle budget', () => {
  it.each(['low', 'medium', 'high'] as const)('keeps every %s body and each region under its ceiling', (quality) => {
    const over: string[] = [];
    for (const id of REFERENCE_IDS) {
      const s = sculptReferenceBody(id, quality);
      let total = 0;
      for (const [region, tris] of s.regionTris) {
        total += tris;
        const limit = (id === 'player-captain' ? HERO_REGION : REGION)[region]?.[quality];
        expect(limit, `unknown region '${region}'`).toBeDefined();
        if (tris > limit) over.push(`${id} ${region}: ${tris} > ${limit}`);
      }
      const cap = (id === 'player-captain' ? HERO_TOTAL : TOTAL)[quality];
      if (total > cap) over.push(`${id} total: ${total} > ${cap}`);
      s.parts.forEach(p => p.dispose());
    }
    expect(over).toEqual([]);
  }, 60000);
});

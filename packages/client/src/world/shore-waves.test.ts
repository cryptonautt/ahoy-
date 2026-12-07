import { describe, expect, it } from 'vitest';
import { ISLANDS, LAND_MIN, SHORE, groundY, seabedDepth, shoreRadius, walksAt } from '@ahoy/shared';
import { WAVE_SCALE_MAX, setWaveScale, setWaveCenter, shoalAt, waveHeight } from './waves';

/** Highest crest (m) at a point over a long window of wave phases, at storm sea state. */
function crest(x: number, z: number): number {
  let m = -Infinity;
  for (let t = 0; t < 240; t += 0.9) m = Math.max(m, waveHeight(x, z, t));
  return m;
}

describe('waves at the shore', () => {
  it('never wash over walkable ground: crest <= beach level on dry land, shallow while wading, in the worst storm', () => {
    setWaveScale(WAVE_SCALE_MAX);
    for (const i of ISLANDS) {
      setWaveCenter(i.x, i.z);
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2, sr = shoreRadius(i, a);
        for (let d = sr * 0.5; d < sr * 1.3; d += 0.75) {
          const x = i.x + Math.cos(a) * d, z = i.z + Math.sin(a) * d, g = groundY(x, z);
          if (g > LAND_MIN) {
            // Dry walkable beach: the sea surface may not rise above the sand by more than a ripple.
            expect(crest(x, z), `${i.id} a#${k} d=${d.toFixed(1)} dry`).toBeLessThan(g + 0.03);
          } else if (walksAt(x, z, false)) {
            // Wading (feet on the seabed): water over the feet stays knee-high, even at crest.
            expect(crest(x, z) - g, `${i.id} a#${k} d=${d.toFixed(1)} wade`).toBeLessThan(SHORE.wadeExit + 0.4);
          }
        }
      }
    }
    setWaveScale(1);
  });

  it('keeps full open-sea waves away from islands (ships still ride the swell)', () => {
    expect(shoalAt(0, 0)).toBe(1);
    expect(shoalAt(-5000, 5000)).toBe(1);
    const i = ISLANDS[0]!;
    // Deep water just beyond the shelf.
    for (let r = 2.5; r < 3.2; r += 0.1) {
      const x = i.x + shoreRadius(i, 0) * r, z = i.z;
      if (seabedDepth(x, z) >= SHORE.waveFullDepth) expect(shoalAt(x, z)).toBeGreaterThan(0.99);
    }
  });
});

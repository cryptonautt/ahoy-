// The gait baker (scripts/bake-gait.mjs): deterministic, gait-data.ts is up to date with the source clips, and the two
// motion references are credited (both CC-BY-4.0). Re-run the baker with:  node scripts/bake-gait.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..');

describe('gait motion references', () => {
  it('CREDITS.md credits both motion references with their authors, links and licence', () => {
    const t = readFileSync(resolve(ROOT, 'CREDITS.md'), 'utf8');
    expect(t).toContain('Mr Man Walking'); expect(t).toContain('Instinto Ideal Studio');
    expect(t).toContain('Low Poly Pirate Rigged Model'); expect(t).toContain('prorookie123');
    expect((t.match(/CC-BY-4\.0/g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(t).toContain('sketchfab.com/3d-models/mr-man-walking-98ccac2b0e2845789b6f789978ca06ed');
    expect(t).toContain('sketchfab.com/3d-models/low-poly-pirate-rigged-model-219521f67c1c42d0aa56349153ebbd2f');
    expect(t).toContain('Running Tiger');   // the other worker's entry is kept
  });

  const hasSources = existsSync(resolve(ROOT, 'mr_man_walking.glb')) && existsSync(resolve(ROOT, 'low_poly_pirate_rigged_model.glb'));
  it.skipIf(!hasSources)('the bake script is deterministic and gait-data.ts is up to date', () => {
    const run = () => execFileSync('node', [resolve(ROOT, 'scripts/bake-gait.mjs'), '--stdout'], { cwd: ROOT, maxBuffer: 1 << 26 }).toString();
    const a = run(), b = run();
    expect(a).toBe(b);
    expect(a).toBe(readFileSync(resolve(ROOT, 'packages/client/src/world/characters/gait-data.ts'), 'utf8'));
  }, 60000);
});

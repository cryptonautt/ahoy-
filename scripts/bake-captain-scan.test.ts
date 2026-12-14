// The captain scan baker (scripts/bake-captain-scan.mjs): deterministic, and captain-scan-data.ts is up to date with face.glb and the
// Sparrow model (both git-excluded inputs in the repository root; the test skips without them or without ffmpeg).
// Re-run the baker with:  node scripts/bake-captain-scan.mjs
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..');
const hasSources = existsSync(resolve(ROOT, 'face.glb')) && existsSync(resolve(ROOT, 'jack_sparrow_ready_for_animation.glb'));
const hasFfmpeg = !spawnSync('ffmpeg', ['-version']).error || !!process.env.FFMPEG || existsSync(resolve(process.env.HOME ?? '', '.local/lib/python3.14/site-packages/imageio_ffmpeg/binaries/ffmpeg-linux-x86_64-v9.0.2'));

describe('captain scan baker', () => {
  it.skipIf(!hasSources || !hasFfmpeg)('is deterministic and captain-scan-data.ts is up to date', () => {
    const a = execFileSync('node', [resolve(ROOT, 'scripts/bake-captain-scan.mjs'), '--stdout'], { cwd: ROOT, maxBuffer: 1 << 28 }).toString();
    expect(a).toBe(readFileSync(resolve(ROOT, 'packages/client/src/world/characters/captain-scan-data.ts'), 'utf8'));
    const b = execFileSync('node', [resolve(ROOT, 'scripts/bake-captain-scan.mjs'), '--stdout'], { cwd: ROOT, maxBuffer: 1 << 28 }).toString();
    expect(b).toBe(a);
  }, 120000);
});

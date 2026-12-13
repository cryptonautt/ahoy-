import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The client's world-model registry (world/model-library.ts) is browser code; this checks from the outside that every
// file it names was produced by tools/models/optimize-models.mjs and is in the client's public folder.
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const world = resolve(repo, 'packages/client/public/models/world');
const files = new Set(readdirSync(world, { recursive: true }).map(f => String(f).split(/[\\/]/).pop()!));

describe('world model files', () => {
  it('has every .glb the client registry names', () => {
    const src = readFileSync(resolve(repo, 'packages/client/src/world/model-library.ts'), 'utf8');
    const named = [...src.matchAll(/'(?:[^']*\/)?([a-z_]+\.glb)'/g)].map(m => m[1]);
    expect(named.length).toBeGreaterThanOrEqual(30);
    for (const f of named) expect(files.has(f), f).toBe(true);
  });
  it('has the nature pack, the ships and the credits the licences require', () => {
    for (const f of ['nature/trees.glb', 'nature/undergrowth.glb', 'ships/pirate_galleon.glb', 'ships/black_corsair.glb', 'ships/pinnace.glb', 'CREDITS.md']) expect(existsSync(resolve(world, f)), f).toBe(true);
  });
});

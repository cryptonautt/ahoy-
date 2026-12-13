import { describe, expect, it } from 'vitest';
import { ALL_CUTSCENES } from '../packages/client/src/world/cutscenes';

import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const PUB = resolve(__dirname, '../packages/client/public/models');
/** Animation names inside a GLB (reads the JSON chunk). */
function glbClips(path: string): string[] {
  const b = readFileSync(path);
  const len = b.readUInt32LE(12);
  const json = JSON.parse(b.subarray(20, 20 + len).toString('utf8'));
  return (json.animations ?? []).map((a: { name: string }) => a.name);
}

describe('cutscene stage items', () => {
  it('every actor and prop file exists and has the clip the cutscene asks for', () => {
    let n = 0;
    for (const c of ALL_CUTSCENES) for (const it of c.stage ?? []) {
      const [kind, id] = it.model.split(':');
      const file = resolve(PUB, kind === 'cast' ? 'reference-cast' : 'cutscene', `${id}.glb`);
      expect(existsSync(file), `${c.id}: ${it.model}`).toBe(true);
      const clips = glbClips(file);
      const want = it.clip ?? (kind === 'cast' ? 'idle' : null);
      if (want) expect(clips, `${c.id}: ${it.model} clip ${want}`).toContain(want);
      if (it.shots) { expect(it.shots[0]).toBeLessThanOrEqual(it.shots[1]); expect(it.shots[1]).toBeLessThan(c.shots.length); }
      n++;
    }
    expect(n).toBeGreaterThan(10);
  });
});

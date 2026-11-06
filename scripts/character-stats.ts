/** Triangle counts per reference-cast body and per sculpt region (body/head/hands/hair/headwear), plus optional hashes.
 * Run: npx tsx scripts/character-stats.ts [--hash] [--json=out.json] [--regions]
 * --hash prints an order-independent SHA-1 over every triangle (position/normal/color/skinIndex/skinWeight/characterSurface
 * of its three corners, triangles sorted), so a refactor that only reorders parts can prove it is a no-op.
 * --regions prints the per-region table (max over all ids, per quality) that the budget test enforces. */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import type * as T from 'three';
import { REFERENCE_IDS } from '../packages/client/src/world/characters/reference-cast';
import { sculptReferenceBody } from '../packages/client/src/world/characters/reference-body';

const HASHED = ['position', 'normal', 'color', 'skinIndex', 'skinWeight', 'characterSurface'];
function triangleHash(g: T.BufferGeometry): string {
  const geo = g.index ? g.toNonIndexed() : g;
  const attrs = HASHED.map(n => geo.getAttribute(n)).filter(Boolean);
  const count = geo.getAttribute('position').count, tris: string[] = [];
  for (let t = 0; t < count; t += 3) {
    const parts: number[] = [];
    for (let v = t; v < t + 3; v++) for (const a of attrs) for (let k = 0; k < a.itemSize; k++) parts.push(Math.round(a.array[v * a.itemSize + k] * 1e5));
    tris.push(createHash('sha1').update(parts.join(',')).digest('hex'));
  }
  tris.sort();
  if (geo !== g) geo.dispose();
  return createHash('sha1').update(tris.join('')).digest('hex').slice(0, 16);
}

const QUALITIES = ['low', 'medium', 'high'] as const;
const REGIONS = ['body', 'head', 'hands', 'hair', 'headwear'];
const wantHash = process.argv.includes('--hash');
const wantRegions = process.argv.includes('--regions');
const jsonArg = process.argv.find(a => a.startsWith('--json='))?.slice(7);
type Entry = { tris: number; regions: Record<string, number>; hash?: string };
const rows: Record<string, Record<string, Entry>> = {};
const totals: Record<string, number> = { low: 0, medium: 0, high: 0 };
const max: Record<string, number> = { low: 0, medium: 0, high: 0 };
const regionMax: Record<string, Record<string, number>> = Object.fromEntries(QUALITIES.map(q => [q, Object.fromEntries(REGIONS.map(r => [r, 0]))]));

for (const id of REFERENCE_IDS) {
  rows[id] = {};
  for (const q of QUALITIES) {
    const s = sculptReferenceBody(id, q);
    const regions = Object.fromEntries(s.regionTris);
    const g = s.finish();
    const pos = g.getAttribute('position');
    const tris = (g.index ? g.index.count : pos.count) / 3;
    const entry: Entry = { tris, regions };
    if (wantHash) entry.hash = triangleHash(g);
    rows[id][q] = entry;
    totals[q] += tris; max[q] = Math.max(max[q], tris);
    for (const [r, n] of Object.entries(regions)) regionMax[q][r] = Math.max(regionMax[q][r] ?? 0, n);
    g.dispose();
  }
}

const pad = (s: string | number, n: number) => String(s).padStart(n);
console.log(`${'id'.padEnd(28)}${pad('low', 8)}${pad('medium', 8)}${pad('high', 8)}`);
for (const id of REFERENCE_IDS) {
  console.log(`${id.padEnd(28)}${QUALITIES.map(q => pad(rows[id][q].tris, 8)).join('')}${wantHash ? '  ' + QUALITIES.map(q => rows[id][q].hash).join(' ') : ''}`);
}
console.log(`${'max'.padEnd(28)}${QUALITIES.map(q => pad(max[q], 8)).join('')}`);
console.log(`${'mean'.padEnd(28)}${QUALITIES.map(q => pad(Math.round(totals[q] / REFERENCE_IDS.length), 8)).join('')}`);
if (wantRegions) {
  console.log(`\nper-region max over all ids\n${'region'.padEnd(28)}${pad('low', 8)}${pad('medium', 8)}${pad('high', 8)}`);
  for (const r of REGIONS) console.log(`${r.padEnd(28)}${QUALITIES.map(q => pad(regionMax[q][r] ?? 0, 8)).join('')}`);
}
if (jsonArg) writeFileSync(jsonArg, JSON.stringify({ rows, max, regionMax, mean: Object.fromEntries(QUALITIES.map(q => [q, Math.round(totals[q] / REFERENCE_IDS.length)])) }, null, 2));

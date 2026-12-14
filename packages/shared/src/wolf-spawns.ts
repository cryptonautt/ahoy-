// Where Turtle Cove's wolves live (numbers: WOLF_TUNING in combat/enemies.ts). Two packs: one OUTSIDE, round the mouth of the boss cave (moonfang-lair.ts), the
// pack leader (the boss wolf) in front with alphas and lesser wolves round it; and one INSIDE the cave (interior metres), on the chambers of the way in,
// well clear of the boss arena. Pure and deterministic. The OUTSIDE spots are candidates only: the server keeps the ones that are standable ground.
import { caveDepth, type CaveDef } from './caves.js';
import { moonfangCave } from './moonfang-lair.js';
import { WOLF_TUNING } from './combat/enemies.js';

export type WolfArchetype = 'wolf_lesser' | 'wolf' | 'wolf_boss';
export interface WolfSpawn { id: string; archetype: WolfArchetype; x: number; z: number; heading: number; respawnSec: number; leash: number; wander: number; group: 'cove' | 'den'; inside: boolean }

/** Wolves at the mouth: 1 leader, 3 alphas, 4 lesser wolves. Inside the cave: 2 alphas and 4 lesser wolves. */
export const WOLF_PACKS = { cove: { boss: 1, alpha: 3, lesser: 4 }, den: { alpha: 2, lesser: 4 }, /** How far in front of the mouth the leader stands (the mouth itself is a keep-out). */ frontDist: 22, ring: [5, 9] as const } as const;

const rng = (seed: number) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const hash = (s: string): number => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

/** The chambers of the cave the inside pack uses: the way in from the second node, wide enough (no squeezes), clear of the arena. */
export function wolfDenNodes(cave: CaveDef): number[] {
  const arena = cave.arena;
  return cave.main.filter((n, i) => {
    if (i < 1) return false;
    const nd = cave.nodes[n]!;
    return nd.r >= 6 && (!arena || Math.hypot(nd.x - arena.x, nd.z - arena.z) > arena.r + 40);
  });
}

export function wolfSpawnPlan(): WolfSpawn[] {
  const cave = moonfangCave();
  if (!cave) return [];
  const out: WolfSpawn[] = [];
  const r = rng(hash(`${cave.id}:wolves`)), W = WOLF_TUNING;
  // ── outside: round the mouth ──
  const ox = Math.sin(cave.yaw), oz = Math.cos(cave.yaw);
  const hx = cave.outside.x + ox * WOLF_PACKS.frontDist, hz = cave.outside.z + oz * WOLF_PACKS.frontDist;
  const kinds: WolfArchetype[] = [...Array(WOLF_PACKS.cove.boss).fill('wolf_boss'), ...Array(WOLF_PACKS.cove.alpha).fill('wolf'), ...Array(WOLF_PACKS.cove.lesser).fill('wolf_lesser')];
  const count: Record<string, number> = {};
  kinds.forEach((archetype, i) => {
    const n = count[archetype] = (count[archetype] ?? -1) + 1;
    const a = (i / kinds.length) * Math.PI * 2 + r() * 0.5, d = i === 0 ? 0 : WOLF_PACKS.ring[0] + r() * (WOLF_PACKS.ring[1] - WOLF_PACKS.ring[0]);
    out.push({ id: `wolf:cove:${archetype}:${n}`, archetype, x: hx + Math.cos(a) * d, z: hz + Math.sin(a) * d, heading: cave.yaw + (r() - 0.5), respawnSec: W.respawnSec, leash: W.leash, wander: W.wander, group: 'cove', inside: false });
  });
  // ── inside: on the chambers of the way in ──
  const nodes = wolfDenNodes(cave);
  const inside: WolfArchetype[] = [...Array(WOLF_PACKS.den.alpha).fill('wolf'), ...Array(WOLF_PACKS.den.lesser).fill('wolf_lesser')];
  const placed: { x: number; z: number }[] = [];
  inside.forEach((archetype, i) => {
    if (!nodes.length) return;
    const nd = cave.nodes[nodes[i % nodes.length]!]!;
    let x = nd.x, z = nd.z;
    for (let k = 0; k < 30; k++) {
      const a = r() * Math.PI * 2, d = nd.r * (0.15 + r() * 0.45);
      x = nd.x + Math.cos(a) * d; z = nd.z + Math.sin(a) * d;
      if (caveDepth(cave, x, z).d > 2 && !placed.some(p => Math.hypot(p.x - x, p.z - z) < 4.5)) break;
    }
    placed.push({ x, z });
    const n = inside.slice(0, i).filter(k => k === archetype).length;
    out.push({ id: `wolf:den:${archetype}:${n}`, archetype, x, z, heading: r() * Math.PI * 2, respawnSec: W.respawnSec, leash: 14, wander: 6, group: 'den', inside: true });
  });
  return out;
}

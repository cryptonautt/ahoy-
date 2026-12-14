// The wolves inside Turtle Cove's boss cave, the pure part (no three.js): who stands where and how they wander. Deterministic (seeded), unit tested in
// cave-wolf-plan.test.ts; cave-wolves.ts only draws them.
import type { CaveDef } from '@ahoy/shared';
import type { Quality } from '../state/store';
import { rng } from './tiger-plan';
import type { WolfKind } from './wolf-plan';

export const CAVE_WOLF_COUNTS: Record<Quality, number> = { high: 6, medium: 4, low: 3 };
const VARIATION = [1, 0.94, 0.9, 0.86] as const;
export interface CaveWolfSlot { index: number; kind: WolfKind; variation: number; node: number; x: number; z: number }

/** The chambers the wolves may use: the way in from the second node on, wide enough (no squeezes), and well clear of the boss arena. */
export function wolfNodes(cave: CaveDef): number[] {
  const arena = cave.arena;
  return cave.main.filter((n, i) => {
    if (i < 1) return false;
    const nd = cave.nodes[n]!;
    if (nd.r < 6) return false;
    return !arena || Math.hypot(nd.x - arena.x, nd.z - arena.z) > arena.r + 40;
  });
}

/** Their starting places: spread over the usable chambers, alternating scan wolves and lesser wolves, always on open floor. */
export function caveWolfSlots(cave: CaveDef, q: Quality): CaveWolfSlot[] {
  const nodes = wolfNodes(cave);
  if (!nodes.length) return [];
  const r = rng(hash(cave.id));
  const out: CaveWolfSlot[] = [];
  const count = CAVE_WOLF_COUNTS[q];
  for (let i = 0; i < count; i++) {
    const node = nodes[i % nodes.length]!, nd = cave.nodes[node]!;
    let x = nd.x, z = nd.z;
    for (let k = 0; k < 20; k++) {
      const a = r() * Math.PI * 2, d = nd.r * (0.15 + r() * 0.45);
      x = nd.x + Math.cos(a) * d; z = nd.z + Math.sin(a) * d;
      if (!out.some(o => Math.hypot(o.x - x, o.z - z) < 4.5)) break;
    }
    out.push({ index: i, kind: i % 3 === 0 ? 'alpha' : 'lesser', variation: VARIATION[i % VARIATION.length]!, node, x, z });
  }
  return out;
}
const hash = (s: string): number => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

export const CAVE_WOLF_SPEEDS = { walk: 0.9, flee: 3.4, turn: 2.6, scare: 7, calm: 11 } as const;
type Mode = 'rest' | 'walk' | 'flee';
/** One wolf's behaviour: rest (sitting or standing), walk to a spot in its chamber, back away from a player who comes close. Never attacks. */
export class CaveWolfBrain {
  x: number; z: number; yaw: number; speed = 0; howling = false; sitting = false;
  mode: Mode = 'rest';
  private t = 0; private tx: number; private tz: number; private readonly r: () => number;
  constructor(private readonly cave: CaveDef, readonly slot: CaveWolfSlot, seed: number) {
    this.r = rng(seed ^ 0x9e3779b9);
    this.x = slot.x; this.z = slot.z; this.tx = slot.x; this.tz = slot.z;
    this.yaw = this.r() * Math.PI * 2; this.t = 1 + this.r() * 5;
  }
  private pick(): void {
    const nodes = wolfNodes(this.cave), n = this.cave.nodes[nodes[Math.floor(this.r() * nodes.length)] ?? this.slot.node]!;
    const a = this.r() * Math.PI * 2, d = n.r * (0.1 + this.r() * 0.5);
    this.tx = n.x + Math.cos(a) * d; this.tz = n.z + Math.sin(a) * d;
  }
  /** `ok(x, z, radius)`: is that spot open floor? */
  step(dt: number, player: { x: number; z: number } | null, ok: (x: number, z: number, r: number) => boolean): void {
    const S = CAVE_WOLF_SPEEDS;
    const pd = player ? Math.hypot(player.x - this.x, player.z - this.z) : Infinity;
    if (pd < S.scare) this.mode = 'flee';
    else if (this.mode === 'flee' && pd > S.calm) { this.mode = 'rest'; this.t = 2 + this.r() * 3; }
    let want = this.yaw, v = 0;
    if (this.mode === 'flee' && player) { want = Math.atan2(this.x - player.x, this.z - player.z); v = S.flee; this.sitting = false; this.howling = false; }
    else if (this.mode === 'walk') {
      const dx = this.tx - this.x, dz = this.tz - this.z;
      if (Math.hypot(dx, dz) < 1) { this.mode = 'rest'; this.t = 3 + this.r() * 6; } else { want = Math.atan2(dx, dz); v = S.walk; }
    } else {
      this.t -= dt;
      if (this.t <= 0) { if (this.r() < 0.7) { this.mode = 'walk'; this.pick(); this.sitting = false; this.howling = false; } else { this.sitting = this.r() < 0.5; this.howling = !this.sitting && this.r() < 0.4; this.t = 3 + this.r() * 5; } }
    }
    let d = (want - this.yaw) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2;
    const step = S.turn * (this.mode === 'flee' ? 1.8 : 1) * dt; this.yaw += Math.abs(d) <= step ? d : Math.sign(d) * step;
    if (Math.abs(d) > 1.2) v *= 0.3;
    const nx = this.x + Math.sin(this.yaw) * v * dt, nz = this.z + Math.cos(this.yaw) * v * dt;
    if (v > 0 && ok(nx, nz, 1.2)) { this.x = nx; this.z = nz; this.speed = v; }
    else { this.speed = 0; if (v > 0 && this.mode === 'walk') { this.mode = 'rest'; this.t = 1; } }
  }
}

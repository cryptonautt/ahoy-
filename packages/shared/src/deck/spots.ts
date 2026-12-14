// v4 Phase C (docs/v4-onboard-design.md §3): the spot-index contract between the server and every client, patch points,
// deck props (ammo crate, cargo hatch, food store) and the server's coarse deck box. Pure math, no THREE.
import { DECK, SHIP_CLASSES } from '../balance.js';
import { SHIP_CLASS_ORDER, type Hole, type ShipClassId, type Station } from '../types.js';
import { halfWidth, hullInfo } from './hull.js';
import { buildDeckLayout, type DeckLayout, type DeckObstacle, type DeckSpot } from './layout.js';

const PORT = Math.PI / 2, STBD = -Math.PI / 2;

const layouts = new Map<ShipClassId, DeckLayout>();

/** Deck layout of a player ship class (memoised: five layouts, built once). */
export function deckLayoutFor(shipClass: ShipClassId): DeckLayout {
  let l = layouts.get(shipClass);
  if (!l) { l = buildDeckLayout(hullInfo(shipClass)); layouts.set(shipClass, l); }
  return l;
}

/**
 * Spot `i` of station `s` is `spotsFor(layout, s)[i]` for 0 ≤ i < STATION_SPOTS[class][s] (design §3.1). An ORDERING
 * of the existing anchors, never new ones: equal to the anchor list except for cannons, which list the broadside spots
 * first (in the layout's gun order) and then the bow chasers (facing forward, yaw 0).
 */
export function spotsFor(layout: DeckLayout, station: Station): DeckSpot[] {
  const list = layout[station];
  if (station !== 'cannons') return list;
  return [...list.filter((s) => s.yaw !== 0), ...list.filter((s) => s.yaw === 0)];
}

/** Patch point for a hole (design §3.5): the rail spot above it, facing outboard (+X = port). Phase D moves it into the hold. */
export function patchPoint(layout: DeckLayout, hole: Pick<Hole, 'side' | 'along'>): DeckSpot {
  const L = layout.length;
  const z = Math.max(-L / 2 + 0.75, Math.min(L / 2 - 0.9, hole.along * L));
  const side = hole.side === 'port' ? 1 : -1;
  const x = side * layout.maxX(z);
  return { x, y: layout.surfaceAt(x, z), z, yaw: side > 0 ? PORT : STBD };
}

/** Claim tolerance (m) for a class: DECK.claimTol, tighter on the skiff. */
export function claimTolFor(shipClass: ShipClassId): number {
  return shipClass === 'light_skiff' ? DECK.claimTolSkiff : DECK.claimTol;
}

/** Server-side coarse deck box for `deck_pos` (design §5.3): inside the hull outline with a margin. */
export function inDeckBounds(shipClass: ShipClassId, x: number, z: number): boolean {
  const { length: L, beam: B } = SHIP_CLASSES[shipClass];
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  if (Math.abs(z) > L / 2 - DECK.boundsZ) return false;
  return Math.abs(x) <= (B / 2) * halfWidth(Math.max(0, Math.min(1, z / L + 0.5))) - DECK.boundsX;
}

// ───────── Props (design §3.6) ─────────

export interface DeckProp extends DeckSpot { /** plan-view footprint radius (m) */ r: number }

export interface DeckProps {
  /** All tiers: ready-rack refill (the only server-side interactable). */
  ammoCrate: DeckProp;
  /** Tier 2+ (coastal_cutter and up): opens the cargo panel (client only). */
  cargoHatch: DeckProp | null;
  /** Tier 2+: barrels, shows the food count (client only, eating stays automatic). */
  foodStore: DeckProp | null;
  /** Prop circles for the walker (stepWalker `extra`). Never part of layout.obstacles (would re-route crew paths). */
  walkObstacles: DeckObstacle[];
}

/** Props keep this far from every anchor (+ half their radius); a small deck (the skiff) falls back to the tight value. */
const PROP_ANCHOR_CLEAR = 0.9, PROP_ANCHOR_CLEAR_TIGHT = 0.6;
const propsCache = new Map<ShipClassId, DeckProps>();

/** Props placed AFTER every anchor, in free deck space, so the calibrated anchors never move. */
export function deckPropsFor(shipClass: ShipClassId): DeckProps {
  const hit = propsCache.get(shipClass);
  if (hit) return hit;
  const layout = deckLayoutFor(shipClass);
  const h = hullInfo(shipClass);
  const L = layout.length;
  const anchors: DeckSpot[] = [...layout.helm, ...layout.cannons, ...layout.repair, ...layout.bail, ...layout.fishing, ...layout.idle, layout.showcase];
  const placed: DeckProp[] = [];
  let clear = PROP_ANCHOR_CLEAR;
  const free = (x: number, z: number, r: number): boolean => {
    if (z < -L / 2 + 0.9 || z > L / 2 - 1.0) return false;
    if (Math.abs(x) + r * 0.5 > layout.maxX(z) + 0.3) return false;
    const c = layout.castle;
    if (c && z < c.z1 + 0.5 + r && z > c.z1 - 0.5 - r) return false;
    for (const o of layout.obstacles) if (Math.hypot(x - o.x, z - o.z) < o.r + r + 0.25) return false;
    for (const a of anchors) if (Math.hypot(x - a.x, z - a.z) < clear + r * 0.5) return false;
    for (const p of placed) if (Math.hypot(x - p.x, z - p.z) < p.r + r + 0.4) return false;
    return true;
  };
  const tryAt = (cands: { x: number; z: number }[], r: number, yaw: number): DeckProp | null => {
    for (const c of cands) {
      if (!free(c.x, c.z, r)) continue;
      const p = { x: c.x, y: layout.surfaceAt(c.x, c.z), z: c.z, yaw, r };
      placed.push(p);
      return p;
    }
    return null;
  };
  /** Fallback: free points on a 0.3 m grid within 4 m of (x0, z0), nearest first. */
  const around = (x0: number, z0: number): { x: number; z: number }[] => {
    const out: { x: number; z: number; d: number }[] = [];
    for (let dz = -4; dz <= 4 + 1e-6; dz += 0.3) for (let dx = -2.4; dx <= 2.4 + 1e-6; dx += 0.3) out.push({ x: x0 + dx, z: z0 + dz, d: Math.hypot(dx, dz) });
    return out.sort((a, b) => a.d - b.d);
  };
  const scan = (x0: number, z0: number, xs: number[], dir: number): { x: number; z: number }[] => {
    const out: { x: number; z: number }[] = [];
    for (let k = 0; k < 14; k++) for (const dx of xs) out.push({ x: x0 + dx, z: z0 + dir * k * 0.3 });
    return out;
  };

  // Ammo crate: centreline aft of the mast nearest midships, then ±0.6 m.
  const mid = h.masts.reduce((m, x) => (Math.abs(x.z) < Math.abs(m.z) ? x : m), h.masts[0]);
  let ammoCrate = tryAt(scan(0, mid.z - mid.r - 0.75, [0, 0.6, -0.6], -1), 0.35, 0)
    ?? tryAt(scan(0, mid.z + mid.r + 0.75, [0, 0.6, -0.6], 1), 0.35, 0)
    ?? tryAt(around(0, mid.z - mid.r - 0.75), 0.35, 0);
  if (!ammoCrate) { clear = PROP_ANCHOR_CLEAR_TIGHT; ammoCrate = tryAt(around(0, mid.z - mid.r - 0.75), 0.35, 0); clear = PROP_ANCHOR_CLEAR; }
  if (!ammoCrate) {
    // Unreachable with the current hulls (C4 test): fall back to the first idle spot so the crate always exists.
    const s = layout.idle[0] ?? layout.helm[0];
    ammoCrate = { ...s, r: 0.35 };
    placed.push(ammoCrate);
  }

  const tier2 = SHIP_CLASS_ORDER.indexOf(shipClass) >= 1;
  let cargoHatch: DeckProp | null = null, foodStore: DeckProp | null = null;
  if (tier2) {
    // Cargo hatch: a 1.2 × 0.9 m grating on the centreline between the two forward masts.
    const fwd = [...h.masts].sort((a, b) => b.z - a.z);
    const zc = fwd.length >= 2 ? (fwd[0].z + fwd[1].z) / 2 : fwd[0].z + 1.5;
    cargoHatch = tryAt([0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9, 1.2, -1.2].flatMap((dz) => [{ x: 0, z: zc + dz }, { x: 0.5, z: zc + dz }, { x: -0.5, z: zc + dz }]), 0.55, 0)
      ?? tryAt(around(0, zc), 0.55, 0);
    // Food store: barrels against the castle front wall beside the stairs; without a castle, aft of the aft mast at the rail.
    const c = layout.castle;
    if (c && layout.stairs.length) {
      const st = layout.stairs.reduce((m, s) => (s.x < m.x ? s : m), layout.stairs[0]); // starboard flight (x < 0)
      const z = c.z1 + 0.5 + 0.4;
      const xs = [st.x - st.width / 2 - 0.55, st.x - st.width / 2 - 0.95, -st.x + st.width / 2 + 0.55];
      foodStore = tryAt(xs.flatMap((x) => [0, 0.3, 0.6, 0.9].map((dz) => ({ x, z: z + dz }))), 0.4, 0) ?? tryAt(around(xs[0], z), 0.4, 0);
    } else {
      const aft = fwd[fwd.length - 1];
      const cands: { x: number; z: number }[] = [];
      for (let k = 0; k < 10; k++) {
        const z = aft.z - aft.r - 0.9 - k * 0.3;
        for (const side of [-1, 1]) cands.push({ x: side * Math.max(0, layout.maxX(z) - 0.1), z });
      }
      foodStore = tryAt(cands, 0.4, 0) ?? tryAt(around(cands[0].x, cands[0].z), 0.4, 0);
    }
  }
  if (tier2 && (!cargoHatch || !foodStore)) {
    // A crowded deck (the true hull sizes): retry the missing props with the tight anchor clearance, as the crate does.
    clear = PROP_ANCHOR_CLEAR_TIGHT;
    const mids = [...h.masts].sort((x, y) => y.z - x.z);
    const zc = mids.length >= 2 ? (mids[0].z + mids[1].z) / 2 : mids[0].z + 1.5;
    cargoHatch = cargoHatch ?? tryAt(around(0, zc), 0.55, 0);
    foodStore = foodStore ?? tryAt(around(0, mids[mids.length - 1].z - 1.5), 0.4, 0);
    clear = PROP_ANCHOR_CLEAR;
  }
  const walkObstacles: DeckObstacle[] = placed.map((p) => ({ x: p.x, z: p.z, r: p.r }));
  const props: DeckProps = { ammoCrate, cargoHatch, foodStore, walkObstacles };
  propsCache.set(shipClass, props);
  return props;
}

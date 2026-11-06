// v4 Phase C (docs/v4-onboard-design.md §2.3, D5): VERBATIM copy of client/src/world/deck.ts (layout math only, no THREE).
// The server needs the same station anchors as every client. deck-parity.test.ts asserts the two stay identical;
// after v3 merges the client re-exports this file. Edit BOTH copies together until then.
//
// Deck station anchors (K3, Agent D): where figures stand on each hull, computed from the SAME formulas that build the
// hull geometry in ships.ts (masts, gun ports, bow chasers, stern castle, helm wheel), so anchors never drift from the
// model. All coordinates are ship-body-local: +Z forward, +X port, y = the walkable surface under the feet.
//
// Rules: feet exactly on the walkable surface (main deck via deckAt, or the stern castle's flat top), inside the
// bulwarks (halfBeamAt − EDGE_MARGIN), clear of masts / wheel / guns / castle walls, and at least SPACING apart from
// every other anchor (any two anchors may be occupied at the same time).

/** Feet-center distance kept from the hull edge (body radius ≈0.35 m at 1.2× scale + bulwark). */
export const EDGE_MARGIN = 0.6;
/** Minimum distance between any two anchors (shoulder width at 1.2× scale plus a little air). */
const SPACING = 0.85;
/** Extra clearance around obstacles beyond their radius (figure body radius). */
const BODY_R = 0.38;
/** Cannon spots keep this much more than EDGE_MARGIN from the hull edge (0.75 m total): gunners don't lean past the half-beam. */
const GUN_INSET = 0.15;
/** Repair spots keep at least this distance from every cannon spot (v3.1 in-game measurement). */
const REPAIR_GUN_CLEAR = 1.3;

export interface DeckSpot { x: number; y: number; z: number; /** facing, rotation.y (0 = +Z forward, +π/2 = port) */ yaw: number }

/** Plan-view obstacle circle; `clear` overrides the body clearance (low things like gun breeches need less). */
export interface DeckObstacle { x: number; z: number; r: number; clear?: number }

export interface CastleBox { /** stern end */ z0: number; /** front wall */ z1: number; halfW: number; /** flat top surface y */ top: number }

/**
 * Steps from the main deck up to the castle top (same x): `footZ` on the main deck (one step-depth in front of the
 * lowest step), `edgeZ` on the castle's front edge, `topZ` a little further onto the castle. The steps themselves
 * span z ∈ [castle.z1, castle.z1 + run], `steps` treads of `rise / steps` each (geometry built in ships.ts).
 */
export interface DeckStair { x: number; footZ: number; edgeZ: number; topZ: number; run: number; rise: number; steps: number; width: number }

export type AnchorStation = 'helm' | 'cannons' | 'repair' | 'bail' | 'fishing' | 'idle';

export interface DeckLayout {
  length: number;
  helm: DeckSpot[];
  cannons: DeckSpot[];
  repair: DeckSpot[];
  bail: DeckSpot[];
  fishing: DeckSpot[];
  idle: DeckSpot[];
  /** Lobby showcase spot for the captain: open foredeck, starboard of the centerline (camera side). */
  showcase: DeckSpot;
  obstacles: DeckObstacle[];
  castle: CastleBox | null;
  stairs: DeckStair[];
  /** Walkable surface height at (x, z). */
  surfaceAt(x: number, z: number): number;
  /** Max |x| a figure may stand at, at z. */
  maxX(z: number): number;
  onCastle(x: number, z: number): boolean;
}

export interface HullInfo {
  length: number;
  beam: number;
  /** Main-deck surface height at body-local z. */
  deckAt(z: number): number;
  /** Hull half-width at z (the gunwale line). */
  halfBeamAt(z: number): number;
  masts: { z: number; r: number }[];
  /** Broadside guns (one entry per pair): z, inboard barrel end |x|, barrel radius. */
  guns: { z: number; inboard: number; r: number }[];
  /** Bow chasers on deck: x, breech z, muzzle z, radius. */
  bowGuns: { x: number; z0: number; z1: number; r: number }[];
  castle: CastleBox | null;
  /** Helm wheel (centerline): z and radius. */
  wheel: { z: number; r: number };
  fishers: number;
  capacity: number;
}

const PORT = Math.PI / 2, STBD = -Math.PI / 2;

export function buildDeckLayout(h: HullInfo): DeckLayout {
  const L = h.length;
  const castle = h.castle;
  const onCastle = (x: number, z: number) => !!castle && z < castle.z1 && z >= castle.z0 && Math.abs(x) <= castle.halfW;
  const surfaceAt = (x: number, z: number) => (onCastle(x, z) ? castle!.top : h.deckAt(z));
  const maxX = (z: number) => {
    const hull = Math.max(0, h.halfBeamAt(z) - EDGE_MARGIN);
    if (castle && z < castle.z1) return Math.min(hull, castle.halfW - 0.45);
    return hull;
  };

  // ── Obstacles (circles in plan) ──
  const obstacles: DeckObstacle[] = [];
  for (const m of h.masts) obstacles.push({ x: 0, z: m.z, r: m.r + 0.12 });
  obstacles.push({ x: 0, z: h.wheel.z + 0.05, r: h.wheel.r * 0.7 + 0.12 });
  for (const b of h.bowGuns) {
    const n = Math.max(2, Math.ceil((b.z1 - b.z0) / 0.4));
    for (let i = 0; i <= n; i++) obstacles.push({ x: b.x, z: b.z0 + ((b.z1 - b.z0) * i) / n, r: b.r + 0.05 });
  }
  // Broadside barrels sit just below the deck line (their breech pokes ~0.1 m above it at the rail): low obstacles.
  for (const g of h.guns) for (const s of [1, -1]) obstacles.push({ x: s * g.inboard, z: g.z, r: g.r, clear: 0.2 });

  // ── Castle steps: one flight each side of the centerline at the castle front ──
  const stairs: DeckStair[] = [];
  if (castle) {
    const sx = Math.min(1.5, castle.halfW * 0.55);
    const rise = castle.top - h.deckAt(castle.z1 + 0.5);
    const steps = Math.max(3, Math.round(rise / 0.3));
    const run = rise * 1.05;
    for (const s of [1, -1]) {
      stairs.push({ x: s * sx, footZ: castle.z1 + run + run / steps, edgeZ: castle.z1 - 0.02, topZ: castle.z1 - 0.55, run, rise, steps, width: 0.85 });
      for (const f of [0.2, 0.5, 0.85]) obstacles.push({ x: s * sx, z: castle.z1 + run * f, r: 0.42 });
    }
  }

  const spots: DeckSpot[] = [];
  const valid = (x: number, z: number, sep = SPACING): boolean => {
    if (z < -L / 2 + 0.75 || z > L / 2 - 0.9) return false;
    if (Math.abs(x) > maxX(z) + 1e-6) return false;
    if (castle) {
      if (z < castle.z1 + 0.45 && z > castle.z1 - 0.45) return false;      // castle front wall band
      if (z < castle.z1 && z < castle.z0 + 0.5) return false;               // castle's stern edge
    }
    for (const o of obstacles) if (Math.hypot(x - o.x, z - o.z) < o.r + (o.clear ?? BODY_R)) return false;
    for (const s of spots) if (Math.hypot(x - s.x, z - s.z) < sep) return false;
    return true;
  };
  /** Try the candidate, then small nudges (z first, then inboard). Returns the accepted spot or null. */
  const place = (
    x: number, z: number, yaw: number,
    opts: { inboardOnly?: boolean; sep?: number; zRange?: number; railInset?: number; avoid?: readonly DeckSpot[]; avoidR?: number } = {},
  ): DeckSpot | null => {
    const zr = opts.zRange ?? 1.2;
    const dzs = [0];
    for (let d = 0.3; d <= zr + 1e-6; d += 0.3) dzs.push(d, -d);
    const sx = Math.sign(x) || 1;
    const dxs = opts.inboardOnly ? [0, 0.3, 0.6, 0.9] : [0, 0.3, -0.3, 0.6, -0.6];
    for (const dx of dxs) {
      for (const dz of dzs) {
        const z2 = z + dz;
        let x2 = x - sx * dx;
        // Rail spots hug the (moving) rail line at their new z.
        const lim = Math.max(0, maxX(z2) - (opts.railInset ?? 0));
        if (Math.abs(x2) > lim) x2 = sx * lim;
        if (opts.avoid && opts.avoid.some((a) => Math.hypot(x2 - a.x, z2 - a.z) < (opts.avoidR ?? 0))) continue;
        if (valid(x2, z2, opts.sep)) {
          const s = { x: x2, y: surfaceAt(x2, z2), z: z2, yaw };
          spots.push(s);
          return s;
        }
      }
    }
    return null;
  };
  const railX = (z: number, side: number, inset = 0) => side * Math.max(0, maxX(z) - inset);
  const zAt = (t: number) => -L / 2 + t * L;

  // ── Helm: standing just aft of the wheel, facing forward ──
  const helm: DeckSpot[] = [];
  {
    const z = h.wheel.z - 0.62;
    const s = { x: 0, y: surfaceAt(0, z), z, yaw: 0 };
    spots.push(s);
    helm.push(s);
  }

  // ── Cannons: beside each gun port facing outboard, port/starboard alternating; bow chasers behind the breech ──
  const cannons: DeckSpot[] = [];
  const gunOrder = h.guns.map((g, i) => ({ g, i })).sort((a, b) => Math.abs(a.g.z + L * 0.03) - Math.abs(b.g.z + L * 0.03));
  const pairs: DeckSpot[][] = [];
  for (const { g } of gunOrder) {
    const pair: DeckSpot[] = [];
    for (const side of [1, -1]) {
      // At the rail, just aft of the barrel (beside the port), facing outboard.
      const z = g.z - g.r - 0.3;
      const s = place(railX(z, side, GUN_INSET), z, side > 0 ? PORT : STBD, { inboardOnly: true, zRange: 0.6, railInset: GUN_INSET });
      if (s) pair.push(s);
    }
    pairs.push(pair);
  }
  const bow: DeckSpot[] = [];
  for (const b of h.bowGuns) {
    const s = place(b.x, b.z0 - 0.5, 0, { zRange: 0.6 });
    if (s) bow.push(s);
  }
  // Order: first pair, then bow chasers, then the remaining pairs (so small crews man both broadsides + the chaser).
  pairs.forEach((p, i) => { cannons.push(...p); if (i === 0) cannons.push(...bow); });
  if (pairs.length === 0) cannons.push(...bow);

  // ── Fishing: at the rail, facing outboard — forward quarter first, alternate sides; exactly `fishers` spots ──
  const fishing: DeckSpot[] = [];
  const fishT = [0.7, 0.62, 0.78, 0.55, 0.3, 0.38, 0.84, 0.47];
  for (let k = 0, tries = 0; fishing.length < h.fishers && tries < 32; tries++, k++) {
    const side = k % 2 === 0 ? 1 : -1;
    const z = zAt(fishT[Math.floor(k / 2) % fishT.length] + Math.floor(k / 16) * 0.03);
    const s = place(railX(z, side), z, side > 0 ? PORT : STBD, { inboardOnly: true, zRange: 0.9 });
    if (s) fishing.push(s);
  }

  // ── Repair: near the hull sides, mid/aft, facing outboard, clear of the gun crews (REPAIR_GUN_CLEAR) ──
  const repair: DeckSpot[] = [];
  const nRepair = Math.max(2, Math.ceil(h.capacity / 2));
  const repT = [0.36, 0.46, 0.28, 0.54, 0.41, 0.32, 0.5, 0.24, 0.58];
  for (let k = 0, tries = 0; repair.length < nRepair && tries < 40; tries++, k++) {
    const side = k % 2 === 0 ? -1 : 1;
    const z = zAt(repT[Math.floor(k / 2) % repT.length] + Math.floor(k / 18) * 0.02);
    const s = place(railX(z, side), z, side > 0 ? PORT : STBD, { inboardOnly: true, zRange: 1.2, avoid: cannons, avoidR: REPAIR_GUN_CLEAR });
    if (s) repair.push(s);
  }

  // ── Bail: amidships near the centerline, facing a side (bucket over the rail) ──
  const bail: DeckSpot[] = [];
  const nBail = Math.max(1, Math.ceil(h.capacity / 3));
  const mid = zAt(0.47);
  const bailZ = [0, -1.5, 1.5, -3.0, 3.0, -4.5, 4.5];
  for (let k = 0, tries = 0; bail.length < nBail && tries < 28; tries++, k++) {
    const side = k % 2 === 0 ? 1 : -1;
    const x = side * Math.min(0.75, maxX(mid) * 0.5);
    const s = place(x, mid + bailZ[Math.floor(k / 2) % bailZ.length], side > 0 ? PORT : STBD, { zRange: 0.6 });
    if (s) bail.push(s);
  }

  // ── Showcase (lobby captain): open foredeck, starboard side, forward of the foremast ──
  const foreZ = h.masts.reduce((m, x) => Math.max(m, x.z), -Infinity);
  const bowLimit = h.bowGuns.length ? Math.min(...h.bowGuns.map((b) => b.z0)) - 0.7 : L * 0.36;
  let showcase: DeckSpot | null = null;
  {
    const z = Math.max(foreZ + 1.4, Math.min(bowLimit, foreZ + (bowLimit - foreZ) * 0.45));
    showcase = place(-Math.min(0.8, maxX(z) * 0.4), z, -0.6, { zRange: 1.2 });
  }

  // ── Idle: open deck spots (enough for the whole crew), most central first ──
  const idle: DeckSpot[] = [];
  const cand: { x: number; z: number; d: number }[] = [];
  for (let z = -L / 2 + 0.9; z <= L / 2 - 0.9; z += 0.55) {
    const mx = maxX(z);
    for (const fx of [0.45, -0.45, 0.85, -0.85, 0]) {
      const x = fx * mx;
      cand.push({ x, z, d: Math.abs(z - zAt(0.5)) + Math.abs(x) * 0.5 + (onCastle(x, z) ? L * 0.4 : 0) });
    }
  }
  cand.sort((a, b) => a.d - b.d);
  const wantIdle = Math.max(h.capacity, 3);
  for (const sep of [SPACING, SPACING * 0.85]) {
    for (const c of cand) {
      if (idle.length >= wantIdle) break;
      if (!valid(c.x, c.z, sep)) continue;
      // Face loosely outboard-forward, alternating, so groups don't look like a parade.
      const yaw = Math.abs(c.x) < 0.2 ? (idle.length % 2 ? Math.PI * 0.85 : 0.3) : Math.atan2(Math.sign(c.x) * 1.2, idle.length % 3 === 0 ? -0.6 : 1);
      const s = { x: c.x, y: surfaceAt(c.x, c.z), z: c.z, yaw };
      spots.push(s);
      idle.push(s);
    }
    if (idle.length >= wantIdle) break;
  }

  return {
    length: L, helm, cannons, repair, bail, fishing, idle,
    showcase: showcase ?? idle[0] ?? helm[0],
    obstacles, castle, stairs, surfaceAt, maxX, onCastle,
  };
}

/** Anchor list for a station key. */
export function anchorsFor(layout: DeckLayout, station: AnchorStation): DeckSpot[] {
  return layout[station];
}

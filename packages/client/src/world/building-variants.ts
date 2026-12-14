// Per-building variety, chosen deterministically from the building's id (never Math.random), so the same village looks the same
// on every client. The footprint (w, d, yaw, kind) always comes from the shared Building; the variant only picks what is built
// ON it: wall style and colours, roof pitch, door position, chimney, shutter colours, wear and a few add-ons from a kit.
import type { Building } from '@ahoy/shared';
import { hashStr } from './mesher';

export type WallStyle = 'board' | 'batten' | 'clapboard' | 'plaster';
export type Addon = 'firewood' | 'waterButt' | 'bench' | 'nets' | 'garden' | 'tools' | 'barrels' | 'hay' | 'sacks' | 'crates' | 'leanTo' | 'lantern';
/** Where an add-on stands: beside the front-left / front-right corner, along the left / right wall, or behind. */
export type Slot = 'frontL' | 'frontR' | 'sideL' | 'sideR' | 'back';

/** How far (m) each add-on may reach beyond the wall it stands against. Tests hold the geometry to these. */
export const ADDON_REACH: Record<Addon, number> = {
  firewood: 0.95, waterButt: 0.9, bench: 0.8, nets: 1.3, garden: 2.0, tools: 0.5, barrels: 1.0, hay: 1.1, sacks: 1.0, crates: 1.0, leanTo: 1.9, lantern: 0.6,
};

export const SHUTTERS = ['#3f6a5a', '#9a3b2e', '#2f4f7a', '#5a6b3a', '#7a5a34', '#4a4f7a'] as const;
export const WOODS = ['#8a6a46', '#7a5c3c', '#94744e', '#6f553a', '#80705c'] as const;
export const LIMEWASH = ['#e4d6b8', '#d9c8a4', '#e8dfc9', '#cdb48a', '#d2c4a6', '#c9b08d'] as const;
export const ROOF_WOOD = ['#6e5236', '#7a5c3e', '#5e4630', '#82684a'] as const;

export interface BuildingVariant {
  wall: WallStyle;
  /** Main wall colour (limewash / board tone). */
  wallColor: string;
  /** Door, window frames, corner posts and timber frame. */
  trim: string;
  shutter: string;
  /** Multiplier on the roof's rise (steeper > 1). */
  pitch: number;
  /** Front door centre as a fraction of the width from the middle (-0.5..0.5 = edge to edge; kept off the corners). */
  doorU: number;
  chimney: boolean;
  /** A visible timber frame over plaster walls. */
  timbered: boolean;
  /** 0..1 weathering: greyer wood, more stains and peeling. */
  wear: number;
  /** Roof gets a dormer window on the front slope (only taller roofs). */
  dormer: boolean;
  /** The ridge ends in crossed spars or a plain finial. */
  crossedSpars: boolean;
  addons: Partial<Record<Slot, Addon>>;
}

const pick = <T,>(arr: readonly T[], h: number): T => arr[Math.min(arr.length - 1, Math.floor(h * arr.length))];

const HOUSE_KIT: Addon[] = ['firewood', 'waterButt', 'bench', 'nets', 'garden', 'tools', 'barrels', 'hay', 'sacks'];
const STORE_KIT: Addon[] = ['barrels', 'crates', 'sacks', 'barrels', 'crates'];
const TAVERN_KIT: Addon[] = ['barrels', 'bench', 'crates', 'firewood', 'waterButt'];
const LONG_KIT: Addon[] = ['firewood', 'nets', 'hay', 'tools', 'bench', 'waterButt', 'barrels'];

/** Whether the code gives this building a chimney (and its smoke): some houses, every tavern and longhouse. Same rule as before. */
export function variantChimney(b: Pick<Building, 'id' | 'kind'>): boolean {
  if (b.kind !== 'house' && b.kind !== 'tavern' && b.kind !== 'longhouse') return false;
  return hashStr(b.id) < (b.kind === 'house' ? 0.55 : 1);
}

/** The variant of a building. Pure and deterministic in (id, kind, roof, w, d). */
export function buildingVariant(b: Pick<Building, 'id' | 'kind' | 'roof' | 'w' | 'd'>): BuildingVariant {
  const h = (salt: number) => hashStr(b.id, 100 + salt);
  const store = b.kind === 'storehouse' || b.kind === 'boat_shed';
  const tavern = b.kind === 'tavern';
  const long = b.kind === 'longhouse';
  const wall: WallStyle = store ? (h(1) < 0.7 ? 'batten' : 'board')
    : tavern ? 'plaster'
      : long ? (h(1) < 0.6 ? 'plaster' : 'clapboard')
        : pick(['board', 'clapboard', 'plaster', 'plaster'] as const, h(1));
  const wood = pick(WOODS, h(2));
  const wallColor = wall === 'plaster' ? pick(LIMEWASH, h(3)) : wood;
  const trim = pick(['#4a3220', '#3d2a1a', '#54382a', '#46382c'], h(4));
  // Door: off-centre by hash on houses; the tavern's and storehouse's are central.
  const doorU = tavern || store ? 0 : (h(5) - 0.5) * 0.5;
  const timbered = wall === 'plaster' && (tavern || long || h(6) < 0.6);

  const kit = store ? STORE_KIT : tavern ? TAVERN_KIT : long ? LONG_KIT : HOUSE_KIT;
  const slots: Slot[] = ['sideL', 'sideR', 'frontL', 'frontR', 'back'];
  const addons: Partial<Record<Slot, Addon>> = {};
  const n = store ? 3 : tavern ? 3 : 2 + (h(7) < 0.5 ? 1 : 0);
  let k = 0;
  for (let i = 0; i < slots.length && k < n; i++) {
    const slot = slots[(i + Math.floor(h(8) * slots.length)) % slots.length];
    if (addons[slot]) continue;
    let a = pick(kit, h(10 + i));
    // A garden or lean-to needs room: only on the sides / back; at most one of each per building.
    if ((a === 'garden' || a === 'nets') && (slot === 'frontL' || slot === 'frontR')) a = 'barrels';
    if (Object.values(addons).includes(a) && (a === 'garden' || a === 'nets' || a === 'leanTo')) continue;
    addons[slot] = a; k++;
  }
  if (!store && !tavern && h(9) < 0.3 && !addons.back) addons.back = 'leanTo';
  if (tavern || store) addons.frontR = tavern ? 'barrels' : (addons.frontR ?? 'crates');
  return {
    wall, wallColor, trim, shutter: pick(SHUTTERS, h(11)),
    pitch: 0.88 + h(12) * 0.3,
    doorU: Math.max(-0.28, Math.min(0.28, doorU)),
    chimney: variantChimney(b),
    timbered,
    wear: h(13),
    dormer: !store && b.roof !== 'thatch' && b.w >= 5.5 && h(14) < (tavern ? 1 : 0.4),
    crossedSpars: h(15) < 0.6,
    addons,
  };
}

export const TILE_COLS = ['#b4503a', '#a14733', '#bf5a3f'] as const;
export const THATCH_COLS = ['#c4a04f', '#b8944a', '#cfae5e'] as const;

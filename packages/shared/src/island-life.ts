// AHOY island life: how the day-night cycle and the weather (atmosphere.ts) shape what happens on the islands.
// Pure and deterministic functions of the shared AtmosphereState, so the server (market rates, mooring, spotting) and the
// client (lighting, villagers indoors, sheltering animals, wind in the trees) always agree.

import type { AtmosphereState } from './atmosphere.js';
import type { IslandDef } from './islands.js';
import { groundY, hash } from './islands.js';
import { doorOf, islandLayout, pushOutOfStructures, type Settlement, type Villager } from './settlements.js';

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, v: number): number => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

// ───────── Island weather ─────────

/** The weather as one island experiences it: each island bends the shared sky a little. */
export interface IslandWeather {
  /** 0..1 rain falling on this island. */
  rain: number;
  /** 0..1 wind on this island (sheltered bays feel less). */
  wind: number;
  /** Direction the wind blows toward (rad, (cos, sin) on world x/z). */
  windDirection: number;
  /** 0..1 ground mist lying over the island (thickest at dawn and dusk in still air). */
  mist: number;
  /** Height (m above sea) of a cloud cap hugging the peak, or 0 for none. */
  summitCloud: number;
  /** A short description, e.g. "heavy rain, gusty". */
  label: string;
}

export function islandWeather(def: IslandDef, a: AtmosphereState): IslandWeather {
  // Per-island character.
  let rainMult = 1, windMult = 1, mist = 0, summit = 0;
  switch (def.id) {
    case 'sleepers_isle': {
      // Still, eerie water: banks of mist at the edges of the day, thicker when the wind drops.
      const edge = 1 - Math.abs(a.daylight - 0.5) * 2; // 1 at the twilights, 0 at full day and deep night
      mist = clamp01((0.15 + 0.55 * edge) * (1 - a.windStrength) + 0.2 * a.cloudCover * (1 - a.rain));
      windMult = 0.7; break;
    }
    case 'rumour_rock': summit = a.cloudCover > 0.55 ? def.peak * (0.75 - 0.35 * a.cloudCover) : 0; windMult = 1.25; rainMult = 1.25; break;
    case 'crescent_bay': windMult = 0.6; break;
    case 'lone_palm': rainMult = 0.85; break;
    default: break;
  }
  const rain = clamp01(a.rain * rainMult);
  const wind = clamp01(a.windStrength * windMult);
  const mistFinal = clamp01(Math.max(mist, a.rain > 0.2 ? 0.25 * a.rain : 0));
  return { rain, wind, windDirection: a.windDirection, mist: mistFinal, summitCloud: summit, label: describeWeather(a, rain, wind) };
}

export function describeWeather(a: AtmosphereState, rain = a.rain, wind = a.windStrength): string {
  const sky = a.storm > 0.5 ? 'thunderstorm' : rain > 0.6 ? 'heavy rain' : rain > 0.15 ? 'rain' : a.cloudCover > 0.75 ? 'overcast' : a.cloudCover > 0.45 ? 'partly cloudy' : 'clear';
  const w = wind > 0.8 ? 'gale' : wind > 0.55 ? 'gusty' : wind > 0.35 ? 'breezy' : 'calm';
  return `${sky}, ${w}`;
}

/** A readable clock for the shared time of day ("14:30"). */
export function clockLabel(timeOfDay: number): string {
  const mins = Math.floor(((timeOfDay % 1) + 1) % 1 * 24 * 60);
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
}

// ───────── Village routines ─────────

export type VillageMood = 'morning' | 'day' | 'evening' | 'night' | 'shelter';

/** What the village is doing now: the storm sends everyone indoors, otherwise the time of day decides. */
export function villageMood(a: AtmosphereState): VillageMood {
  if (a.storm > 0.35 || a.rain > 0.65) return 'shelter';
  switch (a.phase) {
    case 'dawn': return 'morning';
    case 'day': return 'day';
    case 'dusk': return 'evening';
    default: return 'night';
  }
}

export interface VillagerRoutine {
  /** False while indoors (asleep, sheltering, or in a house): do not draw them. */
  present: boolean;
  /** Where they stand (indoors, the doorstep of their home). */
  x: number;
  z: number;
  yaw: number;
  /** What they are doing, for the pose. */
  activity: 'work' | 'chat' | 'trade' | 'guard' | 'drink' | 'idle' | 'play' | 'rest' | 'herd';
  /** Carries a torch or lantern (after dark). */
  lamp: boolean;
}

const TAU_ = Math.PI * 2;
/** Hour of the day (0..24) of the shared clock. */
export const hourOf = (a: AtmosphereState): number => (((a.timeOfDay % 1) + 1) % 1) * 24;

/** When a villager wakes and goes to bed (hours): a bit different for everybody so the village stirs and settles gradually. */
export function sleepHours(role: Villager['role'], r1: number, r2: number): { wake: number; bed: number } {
  switch (role) {
    case 'fisher': return { wake: 4.6 + r1 * 0.9, bed: 20.2 + r2 * 1.3 };
    case 'child': return { wake: 6.8 + r1 * 1.0, bed: 19.8 + r2 * 1.0 };
    case 'elder': return { wake: 5.4 + r1 * 0.8, bed: 20.2 + r2 * 1.0 };
    default: return { wake: 5.7 + r1 * 1.2, bed: 21 + r2 * 2 };
  }
}

/** Places a villager can wander to near their post: the doors of the nearby buildings. */
function waypointsNear(s: Settlement, v: Villager): { x: number; z: number; yaw: number }[] {
  const out: { x: number; z: number; yaw: number }[] = [];
  for (const b of s.buildings) {
    if (b.kind === 'dock' || b.kind === 'lighthouse' || b.kind === 'watchtower' || b.kind === 'boat_shed') continue;
    const d = b.kind === 'well' || b.kind === 'campfire' ? { x: b.x + 2.4, z: b.z + 1.2 } : doorOf(b);
    if (Math.hypot(d.x - v.x, d.z - v.z) <= 14) out.push({ ...d, yaw: b.yaw + Math.PI });
  }
  return out;
}

/**
 * Where a villager of a settlement is, and whether they are out at all, for the current atmosphere. Everyone lives in a home
 * and keeps a day of their own: they wake at their own hour, step out of their door, go to work (or play, or fish, or keep
 * stall), wander to a neighbour's door or the well now and then, go home for lunch, spend the evening on the porch, at the
 * well or at the tavern, and turn in at their own bedtime. Only the guard (patrolling, with a lamp) and a few tavern regulars
 * are out late; a storm or heavy rain sends everyone but the guard indoors.
 */
export function villagerRoutine(s: Settlement, v: Villager, index: number, a: AtmosphereState): VillagerRoutine {
  const h = hourOf(a);
  const seed = Math.floor(s.x + s.z);
  const roll = hash(index, 4, seed);
  const home = v.home ?? { x: v.x, z: v.z };
  const toCentre = Math.atan2(s.x - home.x, s.z - home.z);
  const lamp = a.daylight < 0.4;
  const base: VillagerRoutine = { present: true, x: v.x, z: v.z, yaw: v.yaw, activity: 'idle', lamp };
  const inside: VillagerRoutine = { ...base, present: false, x: home.x, z: home.z, yaw: toCentre + Math.PI };
  const porch = (activity: VillagerRoutine['activity']): VillagerRoutine => ({ ...base, x: home.x, z: home.z, yaw: toCentre + Math.PI, activity });
  const tavern = s.buildings.find(b => b.kind === 'tavern');
  const drinking = (): VillagerRoutine | null => {
    if (!tavern) return null;
    const d = doorOf(tavern);
    return { ...base, x: d.x + (roll - 0.3) * 5, z: d.z + (roll - 0.3) * 2, yaw: tavern.yaw + Math.PI, activity: 'drink' };
  };
  const plaza = (slot: number): VillagerRoutine => {
    const ang = hash(index, 60 + (slot % 5), seed) * TAU_, r = 3.4 + 1.6 * hash(index, 66, seed);
    const x = s.x + Math.cos(ang) * r, z = s.z + Math.sin(ang) * r;
    return { ...base, x, z, yaw: Math.atan2(s.x - x, s.z - z), activity: 'chat' };
  };
  const stroll = (slot: number): VillagerRoutine => {
    const w = waypointsNear(s, v);
    if (w.length === 0) return { ...base, activity: 'idle' };
    const p = w[Math.floor(hash(index, 70 + slot, seed) * w.length) % w.length];
    return { ...base, x: p.x, z: p.z, yaw: p.yaw, activity: hash(index, 80 + slot, seed) < 0.5 ? 'chat' : 'idle' };
  };
  const { wake, bed } = sleepHours(v.role, hash(index, 31, seed), hash(index, 32, seed));
  const asleep = h >= bed || h < wake;
  const heavy = a.storm > 0.35 || a.rain > 0.65;

  if (v.role === 'guard') {
    // The watch walks its round: the post by the tower and a spot toward the village on alternate hours.
    const out = Math.floor(h) % 2 === 1;
    const dx = s.x - v.x, dz = s.z - v.z, d = Math.hypot(dx, dz) || 1;
    return { ...base, x: out ? v.x + (dx / d) * 11 : v.x, z: out ? v.z + (dz / d) * 11 : v.z, yaw: out ? Math.atan2(dx, dz) + 1 : v.yaw, activity: 'guard', lamp: a.daylight < 0.5 };
  }
  if (heavy) return inside;
  // The regulars: a few stay at the tavern past dark.
  if (asleep && roll < 0.3 && tavern && (h >= bed || h < 1) && v.role !== 'child' && v.role !== 'fisher') return drinking() ?? inside;
  if (asleep) return inside;
  const slot = Math.floor(h);
  const evening = h >= 17.5;
  const lunch = h >= 12 && h < 13;
  const waking = h < wake + 0.6;

  switch (v.role) {
    case 'merchant': {
      if (waking) return porch('work');
      if (h < 18.2) return { ...base, activity: 'trade' };
      return porch('rest');
    }
    case 'child': {
      if (waking || lunch || h >= 18.5) return porch(waking ? 'work' : 'rest');
      const k = Math.floor(h * 2);
      // They play in the plaza and about the doors of the neighbours, a new game every half hour.
      return { ...(hash(index, 90 + k, seed) < 0.55 ? plaza(k) : stroll(k)), activity: 'play' };
    }
    case 'elder': {
      if (waking || lunch) return porch(waking ? 'work' : 'rest');
      if (evening) return porch('rest');
      return { ...base, activity: 'chat' };
    }
    case 'farmer': {
      // Out with the herd at first light, home at noon, back to the pasture, and the cattle driven in at dusk.
      if (waking) return porch('work');
      if (lunch) return porch('rest');
      if (h >= 18.4) return porch('rest');
      const pen = h >= 17.4, spot = pen ? farmerPen(s, v) : farmerPasture(s, v, index);
      return { ...base, x: spot.x, z: spot.z, yaw: Math.atan2(s.x - spot.x, s.z - spot.z) + Math.PI, activity: 'herd' };
    }
    case 'fisher': {
      if (waking || lunch) return porch(waking ? 'work' : 'rest');
      if (h >= 17) return porch('rest');
      return { ...base, activity: 'work' };
    }
    default: {
      if (waking) return porch('work');
      if (lunch) return porch('rest');
      if (evening) {
        if (roll < 0.55) return drinking() ?? porch('rest');
        return roll < 0.8 ? plaza(slot) : porch('rest');
      }
      const u = hash(index, 40 + slot, seed);
      if (u < 0.6) return { ...base, activity: roll < 0.5 ? 'chat' : 'work' };
      return u < 0.8 ? plaza(slot) : stroll(slot);
    }
  }
}

const pastureMemo = new Map<string, { x: number; z: number }>();
/** A farmer's pasture: open dry ground 18-30 m from the village centre, out past their own door. Same everywhere. */
export function farmerPasture(s: Settlement, v: Villager, index: number): { x: number; z: number } {
  const key = `${s.x}:${s.z}:${index}`;
  const hit = pastureMemo.get(key);
  if (hit) return hit;
  const home = v.home ?? { x: v.x, z: v.z };
  const out = Math.atan2(home.z - s.z, home.x - s.x);
  let p = { x: home.x + Math.cos(out) * 20, z: home.z + Math.sin(out) * 20 };
  for (let k = 0; k < 40; k++) {
    const a = out + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.35, r = 18 + (k % 5) * 3;
    const q = { x: s.x + Math.cos(a) * (Math.hypot(home.x - s.x, home.z - s.z) + r), z: s.z + Math.sin(a) * (Math.hypot(home.x - s.x, home.z - s.z) + r) };
    if (groundY(q.x, q.z) > 1.4 && !pushOutOfStructures(q.x, q.z, 1.5).blocked) { p = q; break; }
  }
  pastureMemo.set(key, p);
  return p;
}
/** Where a farmer's herd spends the night: a few steps behind their house. */
export function farmerPen(s: Settlement, v: Villager): { x: number; z: number } {
  const home = v.home ?? { x: v.x, z: v.z };
  const d = Math.hypot(home.x - s.x, home.z - s.z) || 1;
  return { x: home.x + ((home.x - s.x) / d) * 6, z: home.z + ((home.z - s.z) / d) * 6 };
}

/** All villagers of an island's settlements with their routines for the moment. */
export function islandRoutines(def: IslandDef, a: AtmosphereState): { settlement: Settlement; villager: Villager; routine: VillagerRoutine }[] {
  const out: { settlement: Settlement; villager: Villager; routine: VillagerRoutine }[] = [];
  for (const s of islandLayout(def).settlements) s.villagers.forEach((v, i) => out.push({ settlement: s, villager: v, routine: villagerRoutine(s, v, i, a) }));
  return out;
}

// ───────── Village market ─────────

export interface MarketRates {
  /** Multiplier on what you pay when buying. */
  buy: number;
  /** Multiplier on what you receive when selling. */
  sell: number;
  /** Shown in the trade window. */
  label: string;
}

/** The village market keeps day rates by day; after dark the night watch charges more and pays less; in a storm worse still. */
export function marketRates(a: AtmosphereState): MarketRates {
  if (a.storm > 0.5) return { buy: 1.35, sell: 0.7, label: 'Storm rates: the stallholders are packing up' };
  if (a.daylight < 0.25) return { buy: 1.25, sell: 0.8, label: 'Night rates: the watch keeps the stalls' };
  if (a.daylight < 0.6) return { buy: 1.1, sell: 0.9, label: 'Twilight rates' };
  return { buy: 1, sell: 1, label: 'Day rates' };
}

// ───────── Mooring weather ─────────

/** Why a ship cannot moor in this weather, or null if it can. */
export function mooringWeatherBlock(a: AtmosphereState): string | null {
  if (a.storm > 0.8 || a.windStrength > 0.88) return 'The swell is too heavy to moor: wait out the storm at sea';
  return null;
}

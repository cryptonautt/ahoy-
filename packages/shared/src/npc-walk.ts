// Where a named NPC is at a given moment: a pure function of the shared clock (server ms), so the server's range check
// and every client draw the same person in the same place. Each NPC has a post (their trade), a few errand stops, a
// social stop (tavern door / well) and a home door in their settlement, and walks between them over the day:
// work at the post (with the odd errand), lunch at the social stop, evening there too, the night at home.
import { atmosphereAt, DAY_LENGTH_MS } from './atmosphere.js';
import { doorOf, islandLayout, type Settlement } from './settlements.js';
import { ISLANDS, groundY } from './islands.js';
import { NPC_TRADE, npcDay, type NpcDay, type NpcTrade } from './npc-life.js';
import type { NpcDef } from './quests/types.js';
import { SALTBORN_NPCS, npcPosition } from './saltborn/npcs.js';
import { NPC } from './saltborn/ids.js';
import { VOYAGE_NPCS, VOYAGE_NPC_STYLE, saltbornInteractables, voyageNpcPosition } from './voyage/npcs.js';
import { CASTAWAY_NPCS, castawayOf, castawayPosition } from './npcs-extra/castaways.js';

/** Walking pace (m/s). */
export const NPC_WALK_SPEED = 1.3;
/** Real time (ms) a change of place is looked for in: long enough for a ~30 m walk. */
const WINDOW_MS = 32000;
/** Furthest any stop is from the post (m): about 23 s of walking, inside the window. */
const MAX_WALK = 30;

type P = { x: number; z: number };
export interface NpcPlace extends NpcDay { x: number; z: number; yaw: number; moving: boolean }

export interface Stops { post: P; errands: P[]; social: P; home: P; face: P }
type Where = 'post' | 'social' | 'home' | `errand${number}`;
interface Plan { where: Where; key: string; day: NpcDay }

const hash = (s: string, n: number): number => {
  let h = 2166136261 ^ n;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
};

const QUEST_TRADE: Record<string, NpcTrade> = { [NPC.harborMaster]: 'harbor_master', [NPC.merchant]: 'merchant', [NPC.elder]: 'elder', [NPC.bladeHand]: 'blade_hand', [NPC.castaway]: 'castaway' };

/** The trade of any named NPC with a walking day, or null for props (the contract board). */
export function tradeOfNpc(n: NpcDef): NpcTrade | null {
  if (castawayOf(n.id)) return 'castaway';
  const v = VOYAGE_NPC_STYLE[n.id];
  if (v) return NPC_TRADE[v.model] ?? null;
  return QUEST_TRADE[n.id] ?? null;
}
/** The fixed post of a named NPC. */
export function postOfNpc(n: NpcDef): P {
  return castawayOf(n.id) ? castawayPosition(n.id) : VOYAGE_NPCS.some(v => v.id === n.id) ? voyageNpcPosition(n.id) : npcPosition(n);
}
/** Every NPC (all islands) that walks. */
export const WALKING_NPCS: NpcDef[] = [...SALTBORN_NPCS, ...VOYAGE_NPCS, ...CASTAWAY_NPCS].filter(n => tradeOfNpc(n) !== null);

const stopsMemo = new Map<string, Stops>();
function stopsOf(n: NpcDef): Stops {
  const hit = stopsMemo.get(n.id);
  if (hit) return hit;
  const post = postOfNpc(n);
  const def = ISLANDS.find(i => i.id === n.island);
  const sets: Settlement[] = def ? islandLayout(def).settlements : [];
  const set = sets.slice().sort((a, b) => Math.hypot(a.x - post.x, a.z - post.z) - Math.hypot(b.x - post.x, b.z - post.z))[0];
  const stops: Stops = { post, errands: [], social: post, home: post, face: set ?? post };
  if (set) {
    const at = (b: Settlement['buildings'][number]): P => (b.kind === 'well' || b.kind === 'campfire' ? { x: b.x + 2.4, z: b.z + 1.2 } : doorOf(b));
    // Nobody shares a spot: each NPC stands a little aside from the door / table they go to.
    const jig = (p: P, k: number): P => ({ x: p.x + (hash(n.id, 200 + k) - 0.5) * 3.2, z: p.z + (hash(n.id, 300 + k) - 0.5) * 3.2 });
    // On Saltborn Cay never stand on a prompt: keep clear of every container, gatherable, structure and other NPC's post.
    const busy = n.island === 'saltborn_cay' ? saltbornInteractables().filter(o => Math.hypot(o.x - post.x, o.z - post.z) > 1.5) : [];
    const clear = (p: P): boolean => busy.every(o => Math.hypot(o.x - p.x, o.z - p.z) >= 3.5);
    const near = (p: P): boolean => Math.hypot(p.x - post.x, p.z - post.z) <= MAX_WALK && clear(p);
    const skip = new Set(['dock', 'lighthouse', 'watchtower', 'boat_shed', 'tent', 'fishing_rack']);
    const doors = set.buildings.filter(b => !skip.has(b.kind)).map(at)
      .filter(p => { const d = Math.hypot(p.x - post.x, p.z - post.z); return d > 3 && d < MAX_WALK; })
      .sort((a, b) => hash(n.id, Math.floor(a.x * 7 + a.z)) - hash(n.id, Math.floor(b.x * 7 + b.z)));
    stops.errands = doors.map((p, k) => jig(p, k)).filter(near).slice(0, 3);
    const tav = set.buildings.find(b => b.kind === 'tavern') ?? set.buildings.find(b => b.kind === 'well');
    // Everything stays within a short walk of the post (walks are timed to finish inside WINDOW_MS).
    if (tav && near(jig(at(tav), 9))) stops.social = jig(at(tav), 9);
    const houses = set.buildings.filter(b => b.kind === 'house' || b.kind === 'hut')
      .sort((a, b) => Math.hypot(a.x - post.x, a.z - post.z) - Math.hypot(b.x - post.x, b.z - post.z));
    const home = houses[Math.floor(hash(n.id, 9) * Math.min(3, houses.length))];
    if (home && near(doorOf(home))) stops.home = doorOf(home);
  }
  if (stops.errands.length === 0) {
    // No buildings close by (a camp on open ground): wander a few steps round the post on dry ground.
    const inward = Math.atan2(stops.face.z - post.z, stops.face.x - post.x);
    for (let k = 0; k < 40 && stops.errands.length < 3; k++) {
      const a = k < 20 ? inward + (hash(n.id, 70 + k) - 0.5) * 2 : hash(n.id, 70 + k) * Math.PI * 2, r = 4 + hash(n.id, 90 + k) * 6;
      const q = { x: post.x + Math.cos(a) * r, z: post.z + Math.sin(a) * r };
      if (groundY(q.x, q.z) > 1.0) stops.errands.push(q);
    }
  }
  stopsMemo.set(n.id, stops);
  return stops;
}

function planAt(id: string, trade: NpcTrade, stops: Stops, ms: number): Plan {
  const a = atmosphereAt(ms);
  const day = npcDay(id, trade, a);
  const dayIdx = Math.floor(ms / DAY_LENGTH_MS);
  const h = a.timeOfDay * 24;
  const sheltering = day.what === 'sheltering from the weather';
  if (day.resting) {
    if (day.what === 'having lunch') return { where: 'social', key: `${dayIdx}:lunch`, day };
    // Evening after the last shift, before bed: out at the tavern / well; then home for the night and in storms.
    if (!sheltering && day.what === 'winding down for the evening' && hash(id, dayIdx) < 0.7) return { where: 'social', key: `${dayIdx}:eve`, day };
    if (day.what === 'getting ready for the day') return { where: 'post', key: `${dayIdx}:ready`, day };
    return { where: 'home', key: `${dayIdx}:${day.what}${h < 12 ? 'm' : 'n'}`, day };
  }
  // On shift: mostly at the post, with an errand now and then (two-hour blocks, a different rhythm for everyone).
  const block = Math.floor(h / 2);
  if (stops.errands.length && hash(id, dayIdx * 13 + block) < 0.3) {
    const i = Math.floor(hash(id, block + 40) * stops.errands.length) % stops.errands.length;
    return { where: `errand${i}`, key: `${dayIdx}:b${block}:e${i}`, day: { ...day, doing: 'idle', what: 'running an errand' } };
  }
  return { where: 'post', key: `${dayIdx}:shift:${day.doing}:${block}`, day };
}

const spot = (s: Stops, w: Where): P => w === 'post' ? s.post : w === 'social' ? s.social : w === 'home' ? s.home : s.errands[Number(w.slice(6))] ?? s.post;

/** The same day for anyone with stops of their own (the pier folk, in their own coordinate space). Pure. */
export function walkPlaceAt(id: string, trade: NpcTrade, stops: Stops, ms: number): NpcPlace {
  const now = planAt(id, trade, stops, ms);
  const dest = spot(stops, now.where);
  const before = planAt(id, trade, stops, ms - WINDOW_MS);
  let x = dest.x, z = dest.z, moving = false, from: P | null = null;
  if (before.key !== now.key) {
    // Find (by bisection) when the plan changed, then walk from the old spot at walking pace.
    let lo = ms - WINDOW_MS, hi = ms;
    for (let i = 0; i < 9; i++) { const mid = (lo + hi) / 2; if (planAt(id, trade, stops, mid).key === before.key) lo = mid; else hi = mid; }
    from = spot(stops, before.where);
    const dist = Math.hypot(dest.x - from.x, dest.z - from.z);
    const p = dist < 0.05 ? 1 : Math.min(1, ((ms - hi) / 1000) * NPC_WALK_SPEED / dist);
    x = from.x + (dest.x - from.x) * p; z = from.z + (dest.z - from.z) * p;
    moving = p < 1;
  }
  const yaw = moving && from ? Math.atan2(dest.x - from.x, dest.z - from.z) : Math.atan2(stops.face.x - x, stops.face.z - z) + (now.where === 'home' ? Math.PI : 0);
  return { ...now.day, doing: moving ? 'idle' : now.day.doing, x, z, yaw, moving };
}

/** Where the NPC is, which way they face, and what they are doing, at server time `ms`. Pure. */
export function npcPlaceAt(n: NpcDef, ms: number): NpcPlace {
  const trade = tradeOfNpc(n);
  const stops = stopsOf(n);
  if (!trade) return { x: stops.post.x, z: stops.post.z, yaw: 0, moving: false, doing: 'idle', what: 'standing by', resting: true, lamp: false };
  return walkPlaceAt(n.id, trade, stops, ms);
}

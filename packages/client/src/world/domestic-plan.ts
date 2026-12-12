// Domestic animals: where they are and what they do. Pure and deterministic (a string hash of the island / slot id seeds every
// choice; nothing here calls Math.random), no three.js, no DOM: Node-safe and tested.
//
// ONLY domestic animals (dogs, horses, rats) appear, and ONLY in or around NPCs: dogs belong to a villager (they follow, wait and sit
// with them), to a door in the village, or to a merchant's shed; horses are hitched inside a village near a barn, a stall or the gate;
// rats live round the buildings the NPCs use. Nothing wanders the wilderness, nothing attacks, chases the player or blocks anything:
// the animals are decoration the player can walk through, and they are not part of the shared simulation.
import {
  CASTAWAY_NPCS, WALK_SLOPE, castawayPosition, doorOf, groundY, hasVillage, islandLayout, pushOutOfStructures,
  type Building, type IslandDef, type Settlement, type Villager,
} from '@ahoy/shared';
import type { Quality } from '../state/store';
import type { Command } from './domestic-anim';
import { HorseMotion, horseGait } from './domestic-horse';

/** The only kinds that may ever be drawn (a test pins this: no wild species can be added by accident). */
export const DOMESTIC_KINDS = ['dog', 'horse', 'rat'] as const;
export type DomesticKind = (typeof DOMESTIC_KINDS)[number];

/** The haunted island keeps its wraiths and nothing else. */
const NO_DOMESTIC = new Set<string>(['rumour_rock']);

export type Legal = (x: number, z: number, radius: number) => boolean;
/** Dry land, a walkable slope, clear of buildings, the palisade, trees, rocks and cave mouths. */
export const defaultLegal: Legal = (x, z, r) => {
  if (groundY(x, z) < 0.5) return false;
  const e = 0.8, g = groundY(x, z);
  for (const [dx, dz] of [[e, 0], [-e, 0], [0, e], [0, -e]] as const) if (Math.abs(groundY(x + dx, z + dz) - g) / e > WALK_SLOPE.max * 0.8) return false;
  return !pushOutOfStructures(x, z, r).blocked;
};

export function strHash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
/** A deterministic 0..1 from a key. */
export const rand01 = (key: string): number => strHash(key) / 4294967296;

// ───────── counts ─────────

export interface DomesticCounts { dogs: number; horses: number; rats: number }
/** What an island gets at a quality: villages are livelier than a landing; low halves it. */
export function domesticCounts(def: IslandDef, quality: Quality): DomesticCounts {
  if (NO_DOMESTIC.has(def.id)) return { dogs: 0, horses: 0, rats: 0 };
  if (hasVillage(def.id)) return { dogs: { low: 2, medium: 4, high: 5 }[quality], horses: { low: 1, medium: 2, high: 3 }[quality], rats: { low: 2, medium: 4, high: 8 }[quality] };
  return { dogs: 1, horses: { low: 0, medium: 1, high: 1 }[quality], rats: { low: 1, medium: 3, high: 5 }[quality] };
}

// ───────── the plan ─────────

export interface DogSpawn { id: string; mode: 'owned' | 'free' | 'sentry'; x: number; z: number; yaw: number; settlement?: string; ownerIndex?: number; base: { x: number; z: number } }
export interface HorseSpawn { id: string; x: number; z: number; yaw: number; hitch: { x: number; z: number }; walks: boolean }
export interface RatSpawn { id: string; x: number; z: number; spots: { x: number; z: number }[] }
export interface HitchSpawn { id: string; x: number; z: number; yaw: number }
export interface DomesticPlan { islandId: string; dogs: DogSpawn[]; horses: HorseSpawn[]; rats: RatSpawn[]; hitches: HitchSpawn[] }

/** Everywhere an NPC stands or lives: villagers (home door and post), a merchant's shed door, a castaway's camp. */
export function npcAnchors(def: IslandDef): { x: number; z: number }[] {
  const out: { x: number; z: number }[] = [];
  for (const s of islandLayout(def).settlements) {
    for (const v of s.villagers) { out.push({ x: v.x, z: v.z }); if (v.home) out.push(v.home); }
    for (const b of s.buildings) if (b.kind === 'storehouse' || b.kind === 'market_stall') out.push(doorOf(b));
  }
  for (const c of CASTAWAY_NPCS) if (c.island === def.id) out.push(castawayPosition(c.id));
  return out;
}

/** A legal point near (x, z): the point itself, else a deterministic spiral outward. */
export function findLegal(x: number, z: number, radius: number, key: string, legal: Legal, maxR = 6): { x: number; z: number } | null {
  if (legal(x, z, radius)) return { x, z };
  const a0 = rand01(key) * Math.PI * 2;
  for (let k = 1; k <= 40; k++) {
    const r = 0.5 + (k / 40) * maxR, a = a0 + k * 2.399963;
    const px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
    if (legal(px, pz, radius)) return { x: px, z: pz };
  }
  return null;
}

const cornerOf = (b: Pick<Building, 'x' | 'z' | 'yaw' | 'w' | 'd'>, sx: number, sz: number, out: number): { x: number; z: number } => {
  const lx = sx * (b.w / 2 + out), lz = sz * (b.d / 2 + out), s = Math.sin(b.yaw), c = Math.cos(b.yaw);
  return { x: b.x + lx * c + lz * s, z: b.z - lx * s + lz * c };
};
const RAT_HOMES = new Set(['storehouse', 'market_stall', 'house', 'tavern', 'boat_shed', 'longhouse', 'hut']);

export function planDomestic(def: IslandDef, quality: Quality, legal: Legal = defaultLegal): DomesticPlan {
  const plan: DomesticPlan = { islandId: def.id, dogs: [], horses: [], rats: [], hitches: [] };
  const want = domesticCounts(def, quality);
  if (want.dogs + want.horses + want.rats === 0) return plan;
  const layout = islandLayout(def);
  const village = layout.settlements.find(s => s.kind === 'village' || s.kind === 'landing');
  if (!village) return plan;
  const key = (k: string, i: number): string => `${def.id}:${k}:${i}`;

  // ── dogs
  if (village.kind === 'village') {
    const owners = village.villagers.map((v, i) => ({ v, i })).filter(o => o.v.role === 'villager' || o.v.role === 'fisher' || o.v.role === 'elder' || o.v.role === 'guard')
      .sort((a, b) => strHash(key('own', a.i)) - strHash(key('own', b.i)));
    const nOwned = Math.max(1, want.dogs - 2 + (quality === 'low' ? 1 : 0)), nFree = want.dogs - nOwned;
    for (const o of owners.slice(0, nOwned)) {
      const k = `${def.id}:dog:o${o.i}`, p = findLegal(o.v.x + 1.2, o.v.z - 1.2, 0.4, k, legal);
      if (p) plan.dogs.push({ id: k, mode: 'owned', x: p.x, z: p.z, yaw: o.v.yaw, settlement: village.id, ownerIndex: o.i, base: { x: o.v.x, z: o.v.z } });
    }
    const doors = village.buildings.filter(b => b.kind === 'house' || b.kind === 'tavern' || b.kind === 'longhouse').sort((a, b) => strHash(key('door', 0) + a.id) - strHash(key('door', 0) + b.id));
    for (let i = 0; i < nFree && i < doors.length; i++) {
      const b = doors[i]!, d = doorOf(b), k = `${def.id}:dog:f${i}`, p = findLegal(d.x + Math.cos(b.yaw) * 1.4, d.z - Math.sin(b.yaw) * 1.4, 0.4, k, legal);
      if (p) plan.dogs.push({ id: k, mode: 'free', x: p.x, z: p.z, yaw: b.yaw + Math.PI, base: p });
    }
  } else {
    const shed = village.buildings.find(b => b.kind === 'storehouse');
    if (shed) {
      const d = doorOf(shed), k = `${def.id}:dog:s0`, p = findLegal(d.x + Math.cos(shed.yaw) * 2.6, d.z - Math.sin(shed.yaw) * 2.6, 0.4, k, legal);
      if (p) plan.dogs.push({ id: k, mode: 'sentry', x: p.x, z: p.z, yaw: shed.yaw, base: p });
    }
  }

  // ── horses: hitched beside a barn / stall (or just inside the gate); a packhorse stands by a merchant's shed
  const sites: { x: number; z: number; yaw: number }[] = [];
  if (village.kind === 'village') {
    const barns = village.buildings.filter(b => b.kind === 'storehouse' || b.kind === 'market_stall' || b.kind === 'longhouse').sort((a, b) => strHash(key('barn', 0) + a.id) - strHash(key('barn', 0) + b.id));
    for (const b of barns) { const d = doorOf(b); sites.push({ x: d.x + Math.cos(b.yaw) * 4.2 + Math.sin(b.yaw) * 1.5, z: d.z - Math.sin(b.yaw) * 4.2 + Math.cos(b.yaw) * 1.5, yaw: b.yaw }); }
    for (const g of village.fence?.gates ?? []) sites.push({ x: g.x - Math.sin(g.yaw) * 5, z: g.z - Math.cos(g.yaw) * 5, yaw: g.yaw + Math.PI / 2 });
  } else {
    const shed = village.buildings.find(b => b.kind === 'storehouse');
    if (shed) { const d = doorOf(shed); sites.push({ x: d.x - Math.cos(shed.yaw) * 4, z: d.z + Math.sin(shed.yaw) * 4, yaw: shed.yaw }); }
  }
  for (const st of sites) {
    if (plan.horses.length >= want.horses) break;
    const i = plan.horses.length, k = `${def.id}:horse:${i}`, h = findLegal(st.x, st.z, 1.3, k, legal, 5);
    if (!h || plan.hitches.some(o => Math.hypot(o.x - h.x, o.z - h.z) < 6)) continue;
    const hx = h.x, hz = h.z;
    const horsePos = findLegal(hx + Math.cos(st.yaw) * 1.4, hz - Math.sin(st.yaw) * 1.4, 1.1, k + 'h', legal, 3);
    if (!horsePos) continue;
    plan.hitches.push({ id: k, x: hx, z: hz, yaw: st.yaw });
    plan.horses.push({ id: k, x: horsePos.x, z: horsePos.z, yaw: st.yaw + Math.PI / 2, hitch: { x: hx, z: hz }, walks: village.kind === 'village' });
  }

  // ── rats: round the buildings NPCs use, within 12 m of an NPC
  const anchors = npcAnchors(def);
  const near = (b: Building): boolean => anchors.some(a => Math.hypot(a.x - b.x, a.z - b.z) <= 11);
  const homes = village.kind === 'village' ? layout.settlements.flatMap(s => s.buildings) : village.buildings;
  const cand = homes.filter(b => RAT_HOMES.has(b.kind) && near(b)).sort((a, b) => strHash(key('rat', 0) + a.id) - strHash(key('rat', 0) + b.id));
  for (let i = 0; plan.rats.length < want.rats && cand.length && i < cand.length * 3; i++) {
    const b = cand[i % cand.length]!, k = `${def.id}:rat:${plan.rats.length}`;
    const spots: { x: number; z: number }[] = [];
    const start = Math.floor(rand01(k) * 4);
    for (let c = 0; c < 4 && spots.length < 3; c++) {
      const sx = [-1, 1, 1, -1][(start + c) % 4]!, sz = [-1, -1, 1, 1][(start + c) % 4]!;
      const p = cornerOf(b, sx, sz, 0.45);
      if (legal(p.x, p.z, 0.15) && anchors.some(a => Math.hypot(a.x - p.x, a.z - p.z) <= 12)) spots.push(p);
    }
    if (spots.length >= 2) plan.rats.push({ id: k, x: spots[0]!.x, z: spots[0]!.z, spots });
  }
  return plan;
}

// ───────── following an NPC (the ghost owner) ─────────

export interface OwnerState { x: number; z: number; present: boolean; speed: number; dirX: number; dirZ: number }

/** A villager's place, tracked the way the village crowd moves them (same target, same pace), so a dog can follow without
 *  reaching into the crowd. `target` comes from the shared villagerRoutine. */
export class OwnerGhost {
  x: number; z: number; present = true; speed = 0; dirX = 0; dirZ = 1;
  constructor(x: number, z: number, private readonly pace = 1.4) { this.x = x; this.z = z; }
  update(dt: number, target: { x: number; z: number; present: boolean }): OwnerState {
    this.present = target.present;
    const dx = target.x - this.x, dz = target.z - this.z, d = Math.hypot(dx, dz);
    if (d > 90) { this.x = target.x; this.z = target.z; this.speed = 0; }
    else if (d < 0.08) { this.speed = 0; }
    else {
      const step = Math.min(d, this.pace * dt);
      this.x += (dx / d) * step; this.z += (dz / d) * step; this.speed = step / Math.max(dt, 1e-6);
      this.dirX = dx / d; this.dirZ = dz / d;
    }
    return this.state();
  }
  state(): OwnerState { return { x: this.x, z: this.z, present: this.present, speed: this.speed, dirX: this.dirX, dirZ: this.dirZ }; }
}

// ───────── dog brain ─────────

export interface Me { x: number; z: number; yaw: number; speed: number }
export interface Player { x: number; z: number }
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const dist = (ax: number, az: number, bx: number, bz: number): number => Math.hypot(ax - bx, az - bz);

export const DOG_RUN = 4.6, DOG_TROT = 2.6, DOG_WALK = 1.25;
/** The leash-less follow: stays 1.5 to 5 m from its owner, trots to catch up, runs in short bursts, stops and sits when the owner stops. */
export class DogBrain {
  state: 'follow' | 'frolic' | 'roam' | 'rest' | 'amble' | 'home' = 'rest';
  private t = 0;
  private timer = 0;
  private ownerStillFor = 0;
  private frolicLeft = 0;
  private nextFrolic: number;
  private roam: { x: number; z: number } | null = null;
  private readonly followR: number;
  private readonly side: number;
  constructor(readonly seed: number, readonly mode: 'owned' | 'free' | 'sentry', readonly base: { x: number; z: number }, private readonly legal: Legal) {
    const r = (n: number): number => rand01(`${seed}:${n}`);
    this.followR = 1.7 + r(1) * 1.6;
    this.side = r(2) < 0.5 ? -1 : 1;
    this.nextFrolic = 12 + r(3) * 20;
    this.timer = 3 + r(4) * 10;
    this.state = mode === 'owned' ? 'follow' : 'rest';
  }

  step(dt: number, me: Me, owner: OwnerState | null, player: Player | null): Command {
    this.t += dt;
    if (this.mode === 'owned' && owner) return this.owned(dt, me, owner);
    return this.free(dt, me, player);
  }

  private face(me: Me, x: number, z: number): number { return dist(me.x, me.z, x, z) < 0.05 ? me.yaw : Math.atan2(x - me.x, z - me.z); }

  private owned(dt: number, me: Me, o: OwnerState): Command {
    if (!o.present) {
      // the owner is indoors: wait by their door
      this.state = 'home';
      const d = dist(me.x, me.z, this.base.x, this.base.z);
      return d > 1.2 ? { speed: d > 8 ? DOG_TROT : DOG_WALK, heading: this.face(me, this.base.x, this.base.z), idle: 'auto' } : { speed: 0, heading: me.yaw, idle: 'sit' };
    }
    const dOwner = dist(me.x, me.z, o.x, o.z);
    const ownerMoving = o.speed > 0.25;
    this.ownerStillFor = ownerMoving ? 0 : this.ownerStillFor + dt;
    // where the dog wants to be: beside and a little behind the owner
    const dx = ownerMoving ? o.dirX : Math.sin(me.yaw), dz = ownerMoving ? o.dirZ : Math.cos(me.yaw);
    let tx = o.x - dx * this.followR * 0.6 + -dz * this.side * 0.9, tz = o.z - dz * this.followR * 0.6 + dx * this.side * 0.9;
    // short bursts of running ahead and back
    if (ownerMoving) {
      this.nextFrolic -= dt;
      if (this.state === 'follow' && this.nextFrolic <= 0 && dOwner < 4) { this.state = 'frolic'; this.frolicLeft = 2.6; this.nextFrolic = 18 + rand01(`${this.seed}:f${Math.floor(this.t)}`) * 25; }
    }
    if (this.state === 'frolic') {
      this.frolicLeft -= dt;
      if (this.frolicLeft <= 0) this.state = 'follow';
      else { tx = o.x + dx * 6.5 + -dz * this.side * 2.5; tz = o.z + dz * 6.5 + dx * this.side * 2.5; }
      if (this.frolicLeft > 0 && this.legal(tx, tz, 0.4)) return { speed: DOG_RUN, heading: this.face(me, tx, tz), idle: 'auto' };
      this.state = 'follow';
    }
    if (ownerMoving) {
      this.state = 'follow'; this.roam = null;
      const d = dist(me.x, me.z, tx, tz);
      let speed: number;
      if (dOwner > 9) speed = DOG_RUN;
      else if (dOwner > 5) speed = DOG_TROT + (dOwner - 5) * 0.4;
      else if (dOwner > this.followR + 1.4) speed = Math.min(DOG_TROT, o.speed * 1.15 + d * 0.9);
      else speed = d < 0.35 ? o.speed * 0.9 : Math.min(DOG_WALK + 0.3, o.speed + d * 0.8);
      return { speed, heading: this.face(me, tx, tz), idle: 'auto', lookAt: dOwner < 8 ? o : null };
    }
    // the owner has stopped: come close, stop, sit; now and then sniff about within 6 m
    if (this.roam) {
      const d = dist(me.x, me.z, this.roam.x, this.roam.z);
      if (d < 0.5 || dist(this.roam.x, this.roam.z, o.x, o.z) > 6.5) { this.roam = null; this.state = 'rest'; this.timer = 4 + rand01(`${this.seed}:r${Math.floor(this.t)}`) * 6; }
      else return { speed: Math.min(DOG_WALK, d * 1.2), heading: this.face(me, this.roam.x, this.roam.z), idle: 'auto' };
    }
    if (dOwner > this.followR + 1.2) {
      this.state = 'follow';
      const d = dist(me.x, me.z, tx, tz);
      return { speed: d > 6 ? DOG_RUN : d > 3 ? DOG_TROT : Math.min(DOG_WALK, 0.4 + d * 0.6), heading: this.face(me, tx, tz), idle: 'auto' };
    }
    this.state = 'rest';
    this.timer -= dt;
    if (this.timer <= 0 && this.ownerStillFor > 3) {
      const a = rand01(`${this.seed}:ra${Math.floor(this.t * 3)}`) * Math.PI * 2, r = 2 + rand01(`${this.seed}:rr${Math.floor(this.t * 3)}`) * 4;
      const px = o.x + Math.cos(a) * r, pz = o.z + Math.sin(a) * r;
      this.timer = 5 + rand01(`${this.seed}:rt${Math.floor(this.t * 3)}`) * 6;
      if (this.legal(px, pz, 0.4)) { this.roam = { x: px, z: pz }; this.state = 'roam'; }
    }
    // standing near a stopped owner: face them, and sit after a few seconds
    const toOwner = Math.atan2(o.x - me.x, o.z - me.z);
    return { speed: 0, heading: Math.abs(wrap(toOwner - me.yaw)) > 0.8 ? toOwner : me.yaw, idle: this.ownerStillFor > 4 ? 'sit' : 'auto', lookAt: o };
  }

  private free(dt: number, me: Me, player: Player | null): Command {
    const watch = player && dist(me.x, me.z, player.x, player.z) < (this.mode === 'sentry' ? 10 : 6) ? player : null;
    if (this.mode === 'sentry') return { speed: 0, heading: me.yaw, idle: 'sit', lookAt: watch };
    this.timer -= dt;
    if (this.state === 'amble' && this.roam) {
      const d = dist(me.x, me.z, this.roam.x, this.roam.z);
      if (d < 0.4) { this.roam = null; this.state = 'rest'; this.timer = 25 + rand01(`${this.seed}:a${Math.floor(this.t)}`) * 40; }
      else return { speed: Math.min(DOG_WALK * 0.8, d * 1.2 + 0.2), heading: this.face(me, this.roam.x, this.roam.z), idle: 'auto' };
    }
    if (this.state === 'rest' && this.timer <= 0) {
      const a = rand01(`${this.seed}:fa${Math.floor(this.t)}`) * Math.PI * 2, r = 1.5 + rand01(`${this.seed}:fr${Math.floor(this.t)}`) * 2.5;
      const px = this.base.x + Math.cos(a) * r, pz = this.base.z + Math.sin(a) * r;
      if (this.legal(px, pz, 0.4)) { this.roam = { x: px, z: pz }; this.state = 'amble'; }
      else this.timer = 8;
    }
    return { speed: 0, heading: me.yaw, idle: this.timer > 18 ? 'sit' : 'auto', lookAt: watch };
  }
}

// ───────── rat brain ─────────

export interface RatCommand extends Command { /** 0 = gone (hidden in its hole), 1 = in the open. */ scale: number }
export class RatBrain {
  state: 'sit' | 'dash' | 'flee' | 'hide' | 'emerge' = 'sit';
  scale = 1;
  private spot = 0;
  private timer: number;
  private t = 0;
  constructor(readonly seed: number, private readonly spots: { x: number; z: number }[]) { this.timer = 1 + rand01(`${seed}:t0`) * 3; }

  step(dt: number, me: Me, player: Player | null): RatCommand {
    this.t += dt;
    const near = player ? dist(me.x, me.z, player.x, player.z) : 99;
    const hole = this.spots[this.spot]!;
    switch (this.state) {
      case 'hide':
        this.scale = Math.max(0, this.scale - dt * 5);
        this.timer -= dt;
        if (this.timer <= 0 && near > 5) { this.state = 'emerge'; }
        return { speed: 0, heading: me.yaw, idle: 'freeze', scale: this.scale };
      case 'emerge':
        this.scale = Math.min(1, this.scale + dt * 3);
        if (this.scale >= 1) { this.state = 'sit'; this.timer = 1.5 + rand01(`${this.seed}:e${Math.floor(this.t)}`) * 3; }
        return { speed: 0, heading: me.yaw, idle: 'auto', scale: this.scale };
      case 'flee': {
        const d = dist(me.x, me.z, hole.x, hole.z);
        if (d < 0.18) { this.state = 'hide'; this.timer = 7 + rand01(`${this.seed}:h${Math.floor(this.t)}`) * 8; return { speed: 0, heading: me.yaw, idle: 'freeze', scale: this.scale }; }
        return { speed: 1.9, heading: Math.atan2(hole.x - me.x, hole.z - me.z), idle: 'auto', scale: 1 };
      }
      case 'dash': {
        if (near < 4) return this.flee(me, player!);
        const d = dist(me.x, me.z, hole.x, hole.z);
        if (d < 0.12) { this.state = 'sit'; this.timer = 1.2 + rand01(`${this.seed}:d${Math.floor(this.t)}`) * 4; return { speed: 0, heading: me.yaw, idle: 'auto', scale: 1 }; }
        return { speed: d > 1.2 ? 1.5 : 0.9, heading: Math.atan2(hole.x - me.x, hole.z - me.z), idle: 'auto', scale: 1 };
      }
      default: {
        if (near < 4) return this.flee(me, player!);
        this.timer -= dt;
        if (this.timer <= 0 && this.spots.length > 1) {
          this.spot = (this.spot + 1 + Math.floor(rand01(`${this.seed}:n${Math.floor(this.t * 10)}`) * (this.spots.length - 1))) % this.spots.length;
          this.state = 'dash';
        } else if (this.timer <= 0) this.timer = 3;
        return { speed: 0, heading: me.yaw, idle: 'auto', scale: 1 };
      }
    }
  }
  /** Bolt for the hole farthest from the player. Never toward them, never at them: a rat only ever runs away. */
  private flee(me: Me, player: Player): RatCommand {
    let best = this.spot, bd = -1;
    this.spots.forEach((s, i) => { const d = dist(s.x, s.z, player.x, player.z) - 0.3 * dist(s.x, s.z, me.x, me.z); if (d > bd) { bd = d; best = i; } });
    this.spot = best; this.state = 'flee';
    const h = this.spots[best]!;
    return { speed: 1.9, heading: Math.atan2(h.x - me.x, h.z - me.z), idle: 'auto', scale: 1 };
  }
}

// ───────── horse brain and body ─────────

export interface HorseCommand { speed: number; heading: number }
/** A hitched horse: stands (mostly), and now and then walks a short loop around its hitch (never beyond 8 m), then comes back and stops. */
export class HorseBrain {
  state: 'stand' | 'out' | 'back' = 'stand';
  private timer: number;
  private goal: { x: number; z: number } | null = null;
  private t = 0;
  constructor(readonly seed: number, readonly hitch: { x: number; z: number }, readonly walks: boolean, private readonly legal: Legal) { this.timer = 8 + rand01(`${seed}:h0`) * 30; }
  step(dt: number, me: Me): HorseCommand {
    this.t += dt;
    if (!this.walks) return { speed: 0, heading: me.yaw };
    if (this.state === 'stand') {
      this.timer -= dt;
      if (this.timer > 0) return { speed: 0, heading: me.yaw };
      const a = rand01(`${this.seed}:a${Math.floor(this.t)}`) * Math.PI * 2, r = 3.5 + rand01(`${this.seed}:r${Math.floor(this.t)}`) * 3.5;
      const gx = this.hitch.x + Math.cos(a) * r, gz = this.hitch.z + Math.sin(a) * r;
      if (this.legal(gx, gz, 1.1) && this.pathClear(me, gx, gz)) { this.goal = { x: gx, z: gz }; this.state = 'out'; }
      else this.timer = 6;
      return { speed: 0, heading: me.yaw };
    }
    const g = this.state === 'out' ? this.goal! : this.hitch;
    const d = dist(me.x, me.z, g.x, g.z);
    if (d < (this.state === 'out' ? 1.0 : 1.6)) {
      if (this.state === 'out') { this.state = 'back'; return { speed: 0.6, heading: Math.atan2(this.hitch.x - me.x, this.hitch.z - me.z) }; }
      this.state = 'stand'; this.timer = 20 + rand01(`${this.seed}:s${Math.floor(this.t)}`) * 50; return { speed: 0, heading: me.yaw };
    }
    const heading = Math.atan2(g.x - me.x, g.z - me.z), err = Math.abs(wrap(heading - me.yaw));
    const sp = err > 0.6 ? 0.7 : d > 4 && rand01(`${this.seed}:trot${this.state}${Math.floor(this.t / 6)}`) < 0.25 ? 2.1 : 1.15;
    return { speed: Math.min(sp, Math.max(0.7, d * 0.9)), heading };
  }
  private pathClear(me: Me, gx: number, gz: number): boolean {
    for (let k = 1; k <= 6; k++) { const t = k / 6; if (!this.legal(me.x + (gx - me.x) * t, me.z + (gz - me.z) * t, 1.0)) return false; }
    return true;
  }
}

/** The horse's body: position and heading under HorseMotion's constant accelerations, turning on a limited rate. */
export class HorseBody {
  readonly motion = new HorseMotion();
  x: number; z: number; yaw: number;
  constructor(x: number, z: number, yaw: number) { this.x = x; this.z = z; this.yaw = yaw; }
  update(dt: number, cmd: HorseCommand): void {
    dt = Math.min(dt, 0.1);
    const err = wrap(cmd.heading - this.yaw);
    this.motion.setTarget(cmd.speed);
    this.motion.step(dt);
    const sp = this.motion.speed;
    if (sp > 0.3) this.yaw = wrap(this.yaw + Math.max(-0.9, Math.min(0.9, err * 2)) * Math.min(1, sp / 0.7) * dt);
    this.x += Math.sin(this.yaw) * sp * dt; this.z += Math.cos(this.yaw) * sp * dt;
  }
  get gait(): string { return horseGait(this.motion.speed); }
}

export type { Settlement, Villager };

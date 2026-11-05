// Static-ish world content: merchants, treasure chests, wrecks, temporary extraction zones.
import {
  EXTRACTION, MERCHANT, MERCHANT_PRICES, SINK,
  type ChestPublic, type ExtractionPublic, type MerchantItem, type MerchantPublic, type WreckPublic,
} from '@ahoy/shared';
import { randomOpenWater, rand, round, type Rng } from '../util.js';

export interface Merchant {
  id: string; x: number; z: number; heading: number;
  relocatesIn: number;
  stock: Record<MerchantItem, number>;
}
export interface Chest { id: string; x: number; z: number; value: number; despawnIn: number }
export interface Wreck { id: string; x: number; z: number; remaining: number; respawnIn: number }
export interface ExtractionZone { id: string; x: number; z: number; radius: number; expiresIn: number }

export function fullStock(): Record<MerchantItem, number> {
  return {
    ammo: MERCHANT_PRICES.ammo.stock, food: MERCHANT_PRICES.food.stock,
    materials: MERCHANT_PRICES.materials.stock, repair_kit: MERCHANT_PRICES.repair_kit.stock,
  };
}

type Avoid = { x: number; z: number; r: number }[];

export function placeMerchant(m: Merchant, rng: Rng, avoid: Avoid): void {
  const p = randomOpenWater(rng, MERCHANT.minDistFromHarbor, 150, avoid);
  m.x = p.x; m.z = p.z; m.heading = rand(rng, -Math.PI, Math.PI);
  m.relocatesIn = MERCHANT.lifetimeSec;
}

export function createMerchant(id: string, rng: Rng, avoid: Avoid, initialLifetimeFrac = 1): Merchant {
  const m: Merchant = { id, x: 0, z: 0, heading: 0, relocatesIn: 0, stock: fullStock() };
  placeMerchant(m, rng, avoid);
  m.relocatesIn = MERCHANT.lifetimeSec * initialLifetimeFrac;
  return m;
}

export function placeWreck(w: Wreck, rng: Rng, avoid: Avoid): void {
  const p = randomOpenWater(rng, MERCHANT.minDistFromHarbor * 0.8, 150, avoid);
  w.x = p.x; w.z = p.z; w.remaining = 1; w.respawnIn = 0;
}

export function createWreck(id: string, rng: Rng, avoid: Avoid): Wreck {
  const w: Wreck = { id, x: 0, z: 0, remaining: 1, respawnIn: 0 };
  placeWreck(w, rng, avoid);
  return w;
}

export function placeZone(zn: ExtractionZone, rng: Rng, avoid: Avoid): void {
  const p = randomOpenWater(rng, MERCHANT.minDistFromHarbor, 150, avoid);
  zn.x = p.x; zn.z = p.z; zn.radius = EXTRACTION.radius; zn.expiresIn = EXTRACTION.lifetimeSec;
}

export function createZone(id: string, rng: Rng, avoid: Avoid, initialLifetimeFrac = 1): ExtractionZone {
  const zn: ExtractionZone = { id, x: 0, z: 0, radius: EXTRACTION.radius, expiresIn: 0 };
  placeZone(zn, rng, avoid);
  zn.expiresIn = EXTRACTION.lifetimeSec * initialLifetimeFrac;
  return zn;
}

export function createChest(id: string, x: number, z: number, value: number): Chest {
  return { id, x, z, value: Math.floor(value), despawnIn: SINK.chestDespawnSec };
}

export const merchantPublic = (m: Merchant): MerchantPublic => ({ id: m.id, x: round(m.x), z: round(m.z), heading: round(m.heading, 3), relocatesIn: round(m.relocatesIn, 1) });
export const chestPublic = (c: Chest): ChestPublic => ({ id: c.id, x: round(c.x), z: round(c.z), value: c.value, despawnIn: round(c.despawnIn, 1) });
export const wreckPublic = (w: Wreck): WreckPublic => ({ id: w.id, x: round(w.x), z: round(w.z), remaining: round(w.remaining, 3) });
export const zonePublic = (zn: ExtractionZone): ExtractionPublic => ({ id: zn.id, x: round(zn.x), z: round(zn.z), radius: zn.radius, expiresIn: round(zn.expiresIn, 1) });



import { isShipDesign } from '@ahoy/shared';
// Defensive parsing & validation of incoming client messages. Never throws.
import {
  CARGO_KINDS, FACTION_IDS, MAX_CHAT_LEN, MAX_SAIL_LEVEL, SHIP_CLASS_ORDER, STATIONS, CANNON, SHIP_CLASSES, NPC_STATIONS, ACCOUNTS, STAGE_COUNT, isValidLook,
  parseLandMessage, parseQuestMessage, parseCombatIntent, parseIslandsMessage, QUEST_C2S_TYPES, COMBAT_C2S_TYPES, ISLANDS_C2S_TYPES, type CargoKind, type ClientMessage, type FactionId, type MerchantItem, type SailLevel, type ShipClassId, type Station,
} from '@ahoy/shared';
import { SERVER } from './config.js';
import { clamp } from './util.js';

export type ParseResult = { ok: true; msg: ClientMessage } | { ok: false; error: string };

const MERCHANT_ITEMS: MerchantItem[] = ['ammo', 'food', 'materials', 'repair_kit'];
const FIRE_SIDES = ['port', 'starboard', 'bow'] as const;
const CHAT_CHANNELS = ['crew', 'faction', 'all'] as const;
const REPAIR_KINDS = ['patch', 'overhaul'] as const; // spec §2 (not Object.keys(REPAIR): it holds tuning keys too)

function isObj(v: unknown): v is Record<string, unknown> { return typeof v === 'object' && v !== null && !Array.isArray(v); }
function num(v: unknown): number | null { return typeof v === 'number' && Number.isFinite(v) ? v : null; }
function str(v: unknown, maxLen: number): string | null { return typeof v === 'string' && v.length <= maxLen ? v : null; }
function oneOf<T extends string>(v: unknown, list: readonly T[]): T | null { return typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : null; }
/** v4 Phase C: optional non-negative integer (absent / null → undefined; anything else invalid → null). */
function optIndex(v: unknown, max: number): number | undefined | null {
  if (v === undefined || v === null) return undefined;
  const n = num(v);
  return n !== null && Number.isSafeInteger(n) && n >= 0 && n <= max ? n : null;
}
/** v4 Phase C: deck coordinate (ship-local metres), rounded to 0.01. Decks are < 40 m long. */
function deckCoord(v: unknown): number | null {
  const n = num(v);
  return n !== null && Math.abs(n) <= 100 ? Math.round(n * 100) / 100 : null;
}
const MAX_SPOT_INDEX = 64, MAX_HOLE_ID = 1e9;

function qty(v: unknown): number | null {
  const n = num(v);
  if (n === null) return null;
  const q = Math.floor(n);
  if (q < 1) return null;
  return Math.min(q, SERVER.maxTradeQty);
}

/** Parse a raw text frame into a validated ClientMessage. */
export function parseRaw(raw: string): ParseResult {
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return { ok: false, error: 'Malformed JSON' }; }
  return validate(data);
}

/** Validate an already-decoded value. Numbers are clamped; anything malformed is rejected. */
export function validate(data: unknown): ParseResult {
  if (!isObj(data)) return { ok: false, error: 'Message must be an object' };
  const bad = (what: string): ParseResult => ({ ok: false, error: `Invalid ${String(data.t)}: ${what}` });
  switch (data.t) {
    case 'hello': {
      const v = num(data.v);
      if (v === null) return bad('v');
      const name = typeof data.name === 'string' ? data.name.slice(0, 200) : '';
      let token: string | undefined;
      if (data.token !== undefined && data.token !== null) {
        const t = str(data.token, 128);
        if (t === null) return bad('token');
        token = t;
      }
      return { ok: true, msg: { t: 'hello', v, name, token } };
    }
    case 'choose_faction': {
      const faction = oneOf<FactionId>(data.faction, FACTION_IDS);
      return faction ? { ok: true, msg: { t: 'choose_faction', faction } } : bad('faction');
    }
    case 'buy_ammo_pack': {
      const count = qty(data.count);
      return count ? { ok: true, msg: { t: 'buy_ammo_pack', count } } : bad('count');
    }
    case 'craft_ship':
    case 'launch': {
      const shipClass = oneOf<ShipClassId>(data.shipClass, SHIP_CLASS_ORDER);
      if (!shipClass) return bad('shipClass');
      if (data.t === 'craft_ship') return { ok: true, msg: { t: 'craft_ship', shipClass } };
      const npcCrew = data.npcCrew === undefined ? 0 : num(data.npcCrew);
      if (npcCrew === null || !Number.isInteger(npcCrew) || npcCrew < 0 || npcCrew >= SHIP_CLASSES[shipClass].crewCapacity) return bad('npcCrew');
      // An unknown design (e.g. a newer client's design) falls back to the default instead of blocking the launch.
      if (data.shipDesign !== undefined && typeof data.shipDesign !== 'string') return bad('shipDesign');
      let stage: number | undefined;
      if (data.stage !== undefined) {
        stage = num(data.stage) ?? undefined;
        if (stage === undefined || !Number.isInteger(stage) || stage < 1 || stage > STAGE_COUNT) return bad('stage');
      }
      return { ok: true, msg: { t: 'launch', shipClass, npcCrew, shipDesign: isShipDesign(data.shipDesign) ? data.shipDesign : 'classic', ...(stage !== undefined ? { stage } : {}) } };
    }
    case 'register':
    case 'login': {
      const username = str(data.username, ACCOUNTS.usernameMax), password = str(data.password, ACCOUNTS.passwordMax);
      if (!username || username.length < ACCOUNTS.usernameMin || !/^[A-Za-z0-9_]+$/.test(username)) return bad('username');
      if (!password || password.length < ACCOUNTS.passwordMin) return bad('password');
      return { ok: true, msg: { t: data.t, username, password } };
    }
    case 'set_appearance': return isValidLook(data.look) ? { ok: true, msg: { t: 'set_appearance', look: data.look } } : bad('look');
    case 'tutorial_done':
    case 'jump_overboard':
    case 'climb':
    case 'heist_start':
    case 'return_to_ship':
    case 'cancel_return': return { ok: true, msg: { t: data.t } };
    case 'heist_stop': {
      if (data.elapsedMs === null || data.elapsedMs === undefined) return { ok: true, msg: { t: 'heist_stop', elapsedMs: null } };
      const ms = num(data.elapsedMs);
      return ms === null || ms < 0 ? bad('elapsedMs') : { ok: true, msg: { t: 'heist_stop', elapsedMs: ms } };
    }
    case 'assign_npc': {
      const station = oneOf(data.station, NPC_STATIONS), count = num(data.count);
      if (!station || count === null || !Number.isSafeInteger(count) || count < 0 || count > SHIP_CLASSES.sovereign.crewCapacity - 1) return bad('NPC assignment');
      return { ok: true, msg: { t: 'assign_npc', station, count } };
    }
    case 'swim': {
      const dx = num(data.dx), dz = num(data.dz);
      if (dx === null || dz === null) return bad('direction');
      const scale = Math.max(1, Math.abs(dx), Math.abs(dz));
      return { ok: true, msg: { t: 'swim', dx: dx / scale, dz: dz / scale } };
    }
    case 'board_action': {
      const a = data.action;
      if (a === null) return { ok: true, msg: { t: 'board_action', action: null } };
      if (!isObj(a)) return bad('action');
      if (a.kind === 'capture') return { ok: true, msg: { t: 'board_action', action: { kind: 'capture' } } };
      if (a.kind === 'inspect') return { ok: true, msg: { t: 'board_action', action: { kind: 'inspect' } } };
      if (a.kind === 'steal') {
        const cargo = oneOf(a.cargo, CARGO_KINDS);
        if (cargo) return { ok: true, msg: { t: 'board_action', action: { kind: 'steal', cargo } } };
      }
      if (a.kind === 'damage') {
        const component = oneOf(a.component, ['mast', 'cannons', 'helm'] as const);
        if (component) return { ok: true, msg: { t: 'board_action', action: { kind: 'damage', component } } };
      }
      if (a.kind === 'plant') {
        if (a.effect === 'slow' || a.effect === 'flood') return { ok: true, msg: { t: 'board_action', action: { kind: 'plant', effect: a.effect } } };
        const side = oneOf(a.side, FIRE_SIDES);
        if (a.effect === 'disable_battery' && side) return { ok: true, msg: { t: 'board_action', action: { kind: 'plant', effect: 'disable_battery', side } } };
      }
      return bad('action');
    }
    case 'join_crew': {
      const shipId = str(data.shipId, 64);
      return shipId ? { ok: true, msg: { t: 'join_crew', shipId } } : bad('shipId');
    }
    case 'input': {
      const seq = num(data.seq), steer = num(data.steer), sail = num(data.sail);
      if (seq === null) return bad('seq');
      if (steer === null) return bad('steer');
      if (sail === null) return bad('sail');
      return { ok: true, msg: { t: 'input', seq: Math.floor(seq), steer: clamp(steer, -1, 1), sail: clamp(Math.round(sail), 0, MAX_SAIL_LEVEL) as SailLevel } };
    }
    case 'fire': {
      const side = oneOf(data.side, FIRE_SIDES);
      if (!side) return bad('side');
      let aimPitch: number | undefined;
      if (data.aimPitch !== undefined && data.aimPitch !== null) {
        const p = num(data.aimPitch);
        if (p === null) return bad('aimPitch');
        aimPitch = clamp(p, 0, CANNON.maxPitch);
      }
      return { ok: true, msg: { t: 'fire', side, aimPitch } };
    }
    case 'set_station': {
      const station = oneOf<Station>(data.station, STATIONS);
      if (!station) return bad('station');
      const spot = optIndex(data.spot, MAX_SPOT_INDEX), holeId = optIndex(data.holeId, MAX_HOLE_ID);
      if (spot === null) return bad('spot');
      if (holeId === null) return bad('holeId');
      if (spot !== undefined && holeId !== undefined) return bad('spot and holeId');
      const msg: Extract<ClientMessage, { t: 'set_station' }> = { t: 'set_station', station };
      if (spot !== undefined) msg.spot = spot;
      if (holeId !== undefined) msg.holeId = holeId;
      return { ok: true, msg };
    }
    case 'deck_pos': {
      const x = deckCoord(data.x), z = deckCoord(data.z), yaw = num(data.yaw);
      if (x === null || z === null) return bad('position');
      if (yaw === null) return bad('yaw');
      return { ok: true, msg: { t: 'deck_pos', x, z, yaw: Math.round(Math.atan2(Math.sin(yaw), Math.cos(yaw)) * 100) / 100 } };
    }
    case 'leave_station': {
      if (data.x === undefined && data.z === undefined) return { ok: true, msg: { t: 'leave_station' } };
      const x = deckCoord(data.x), z = deckCoord(data.z);
      if (x === null || z === null) return bad('position');
      return { ok: true, msg: { t: 'leave_station', x, z } };
    }
    case 'interact': {
      if (data.target !== 'ammo_crate') return bad('target');
      if (typeof data.on !== 'boolean') return bad('on');
      return { ok: true, msg: { t: 'interact', target: 'ammo_crate', on: data.on } };
    }
    case 'set_auto_fire': return typeof data.on === 'boolean' ? { ok: true, msg: { t: 'set_auto_fire', on: data.on } } : bad('on');
    case 'sell_prize': {
      const merchantId = str(data.merchantId, 64), prizeId = str(data.prizeId, 64);
      if (!merchantId) return bad('merchantId');
      return prizeId ? { ok: true, msg: { t: 'sell_prize', merchantId, prizeId } } : bad('prizeId');
    }
    case 'trade': {
      const merchantId = str(data.merchantId, 64);
      if (!merchantId) return bad('merchantId');
      const q = qty(data.qty);
      if (!q) return bad('qty');
      if (data.op === 'buy') {
        const item = oneOf<MerchantItem>(data.item, MERCHANT_ITEMS);
        return item ? { ok: true, msg: { t: 'trade', merchantId, op: 'buy', item, qty: q } } : bad('item');
      }
      if (data.op === 'sell') {
        const item = oneOf<CargoKind>(data.item, CARGO_KINDS);
        return item ? { ok: true, msg: { t: 'trade', merchantId, op: 'sell', item, qty: q } } : bad('item');
      }
      return bad('op');
    }
    case 'repair_hull': {
      const kind = oneOf(data.kind, REPAIR_KINDS);
      return kind ? { ok: true, msg: { t: 'repair_hull', kind } } : bad('kind');
    }
    case 'campaign_ending': return data.choice === 'keep' || data.choice === 'sink' ? { ok: true, msg: { t: 'campaign_ending', choice: data.choice } } : bad('choice');
    case 'dock': return typeof data.on === 'boolean' ? { ok: true, msg: { t: 'dock', on: data.on } } : bad('on');
    case 'dive': return typeof data.on === 'boolean' ? { ok: true, msg: { t: 'dive', on: data.on } } : bad('on');
    case 'extract': return { ok: true, msg: { t: 'extract' } };
    case 'abandon': return { ok: true, msg: { t: 'abandon' } };
    case 'chat': {
      const channel = oneOf(data.channel, CHAT_CHANNELS);
      if (!channel) return bad('channel');
      if (typeof data.text !== 'string') return bad('text');
      // Truncate generously-long input rather than reject; final length enforced after sanitizing.
      return { ok: true, msg: { t: 'chat', channel, text: data.text.slice(0, MAX_CHAT_LEN * 4) } };
    }
    case 'ping': {
      const now = num(data.now);
      return now === null ? bad('now') : { ok: true, msg: { t: 'ping', now } };
    }
    case 'disembark': case 'reboard': case 'sprint': {
      const m = parseLandMessage(data);
      return m ? { ok: true, msg: m } : bad('land message');
    }
    default: {
      const t = data.t as string;
      const m = (QUEST_C2S_TYPES as readonly string[]).includes(t) ? parseQuestMessage(data)
        : (COMBAT_C2S_TYPES as readonly string[]).includes(t) ? parseCombatIntent(data)
        : (ISLANDS_C2S_TYPES as readonly string[]).includes(t) ? parseIslandsMessage(data) : undefined;
      if (m === undefined) return { ok: false, error: 'Unknown message type' };
      return m ? { ok: true, msg: m } : bad('island message');
    }
  }
}

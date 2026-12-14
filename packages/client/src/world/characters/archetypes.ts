// Character archetypes: a pure, deterministic table from "what a character IS" (captain, fisher, village elder,
// castaway ...) to a look spec: body build, age, skin / hair / coat colours, which existing reference model supplies the
// clothing and hair style, props and a movement style. A figure's archetype + a hash of its id picks one of SLOTS
// variants, so the same NPC always looks the same while two merchants differ. Variants are registered at runtime as
// 'npc:<archetype>:<slot>' reference ids (reference-cast.ts), so the body builders, LOD and caches treat them like any
// other model. Faction crews keep their faction coat / accent colours exactly (silhouette recognisable by colour).
// No three.js and no DOM here: unit-tested in Node (archetypes.test.ts).
import { hashSeed } from '@ahoy/shared';
import type { CharacterRole, FactionId } from '@ahoy/shared';
import type { Pose } from './index';
import { BUILD_COUNT } from './rig';
import type { PropId } from './props';
import {
  referenceFor, referenceSpec, registerReferenceSpec,
  type DynamicReferenceId, type ReferenceId, type StaticReferenceId,
} from './reference-cast';
import { MOVE_STYLES, type MoveStyle, type MovementProfile } from './movement-profile';
import { hasOutfits, outfitFor, type NpcOutfit } from './npc-outfits';

export const ARCHETYPE_IDS = [
  'captain', 'deckhand', 'boarder', 'gunner', 'marauder', 'saboteur', 'smuggler', 'merchant', 'quartermaster', 'shipwright',
  'fisher', 'informant', 'villager_man', 'villager_woman', 'elder', 'child', 'guard', 'blacksmith', 'farmer', 'healer',
  'castaway', 'hermit', 'assistant', 'tavern_keeper', 'priest',
] as const;
export type ArchetypeId = typeof ARCHETYPE_IDS[number];

/** Variants per archetype (more = more variety, more cached bodies). */
export const ARCHETYPE_SLOTS = 6;

/** What an archetype variant holds in its hands while it stands or walks (figure.ts setHeld): a cane or staff planted on the
 *  ground, a mug being wiped, hands clasped. Deterministic per (archetype, slot); null = nothing (the pose's own hands). */
export type HeldKind = 'cane' | 'staff' | 'mug' | 'clasp';
export function heldFor(archetype: ArchetypeId, slot: number): HeldKind | null {
  switch (archetype) {
    case 'elder': return 'cane';
    case 'healer': return slot % 2 === 1 ? 'cane' : null;
    case 'hermit': return 'staff';
    case 'castaway': return slot % 2 === 0 ? 'staff' : null;
    case 'tavern_keeper': return 'mug';
    case 'priest': return 'clasp';
    default: return null;
  }
}

type Age = 'young' | 'adult' | 'old';
type Combat = 'cutlass' | 'dagger' | 'pistol';

export interface ArchetypeDef {
  id: ArchetypeId;
  name: string;
  /** Reference model that supplies clothing, hair style and headwear for men (and for women when no femaleBase). */
  base: StaticReferenceId;
  /** Model for women (must be a model whose hair / face builders suit a female head). */
  femaleBase?: StaticReferenceId;
  /** Probability a variant is female (0 when there is no femaleBase and the base is male-only). */
  female: number;
  /** Candidate builds (indices into BUILD_DIMS). */
  builds: readonly number[];
  age: Age;
  /** Skin tone anchors (hex); a variant lerps between two of them. */
  skins: readonly string[];
  /** 0..1 sun-burn / weathering: mixes the skin toward a ruddy tone. */
  weather: number;
  /** Probability of a forehead scar (sailors and fighters). */
  scar: number;
  hairs: readonly string[];
  /** Coat / accent palettes; null = keep the base model's colours exactly (faction crews). */
  coats: readonly string[] | null;
  accents: readonly string[] | null;
  /** 0..1 grime / salt on the coat (mixes toward a dull tone, deterministic per variant). */
  wear: number;
  /** Tools / props the occupation uses (existing PropId only). */
  props: readonly PropId[];
  /** Fighters' carried weapon (sheathed until drawn). */
  carry: Combat | null;
  /** Existing pose that shows the occupation (callers may use it; nothing forces it). */
  pose: Pose;
  move: MoveStyle;
  role: CharacterRole;
  owner: FactionId | 'npc' | 'merchant';
}

// Skin tones, light to dark (sRGB). Variants lerp between neighbours so no two tones repeat exactly.
const SKIN_ALL = ['#f0c8a4', '#e3b18a', '#cf9870', '#b98259', '#a06a45', '#85533a', '#6a412c', '#503022'] as const;
const sk = (a: number, b: number) => SKIN_ALL.slice(a, b + 1);
const HAIR_DARK = ['#16110f', '#241a15', '#34241a', '#4b3324'] as const;
const HAIR_BROWN = ['#5a3c26', '#6e4a2e', '#85603a', '#9c7a48'] as const;
const HAIR_LIGHT = ['#b89a58', '#c9ad6e', '#8a4a28', '#74371f'] as const;
const HAIR_GREY = ['#a9a59d', '#c4c1ba', '#d8d5ce', '#8d8a84'] as const;
const LINEN = ['#d4c4a2', '#c9b992', '#b9a98a', '#dccfb4', '#a89a7c'];
const EARTH = ['#69503a', '#5b4733', '#7a5d3f', '#4f4538', '#6c5a44'];
const SEA = ['#3a4d63', '#2f4458', '#445a6b', '#2c3b4d'];

const DEFS: readonly ArchetypeDef[] = [
  { id: 'captain', name: 'Captain', base: 'player-captain', female: 0.45, builds: [0, 1, 2, 4], age: 'adult', skins: sk(1, 6), weather: 0.35, scar: 0.25,
    hairs: [...HAIR_DARK, ...HAIR_BROWN], coats: ['#30445e', '#3d3f4f', '#4a3a3e', '#2f4a45', '#53392f'], accents: ['#9d3336', '#b38432', '#8e5d2a', '#6d7f9a'],
    wear: 0.25, props: ['cutlass', 'pistol'], carry: 'cutlass', pose: 'helm', move: 'captain', role: 'captain', owner: 'npc' },
  { id: 'deckhand', name: 'Deckhand', base: 'fisher-deckhand', female: 0.35, builds: [0, 1, 2, 4, 6], age: 'adult', skins: sk(1, 6), weather: 0.55, scar: 0.12,
    hairs: [...HAIR_DARK, ...HAIR_BROWN, ...HAIR_LIGHT], coats: [...LINEN, '#8d98a4', '#a9b2ba'], accents: ['#865143', '#6d5a3a', '#3c5a44', '#7a3b34'],
    wear: 0.5, props: ['rope', 'bucket'], carry: null, pose: 'haul', move: 'sailor', role: 'crew', owner: 'npc' },
  { id: 'boarder', name: 'Raider', base: 'tide-reaver-boarder', female: 0, builds: [0, 1, 2, 4], age: 'adult', skins: sk(1, 6), weather: 0.5, scar: 0.35,
    hairs: [...HAIR_DARK, ...HAIR_BROWN], coats: null, accents: null, wear: 0.4, props: ['cutlass', 'dagger'], carry: 'cutlass', pose: 'attack', move: 'sailor', role: 'crew', owner: 'tide_reavers' },
  { id: 'gunner', name: 'Gunner', base: 'ember-fleet-gunner', female: 0, builds: [1, 2, 4, 5], age: 'old', skins: sk(1, 5), weather: 0.6, scar: 0.4,
    hairs: [...HAIR_GREY, ...HAIR_BROWN], coats: null, accents: null, wear: 0.4, props: ['rammer', 'ball'], carry: 'pistol', pose: 'cannons', move: 'laborer', role: 'crew', owner: 'ember_fleet' },
  { id: 'marauder', name: 'Marauder', base: 'saltborn-marauder', female: 0, builds: [0, 1, 2, 6], age: 'adult', skins: sk(2, 6), weather: 0.7, scar: 0.35,
    hairs: [...HAIR_GREY, ...HAIR_DARK, ...HAIR_BROWN], coats: null, accents: null, wear: 0.7, props: ['dagger', 'harpoon'], carry: 'dagger', pose: 'attack', move: 'castaway', role: 'crew', owner: 'saltborn' },
  { id: 'saboteur', name: 'Saboteur', base: 'stormcaller-saboteur', female: 0.5, builds: [0, 3, 1], age: 'young', skins: sk(0, 5), weather: 0.15, scar: 0.1,
    hairs: [...HAIR_DARK, ...HAIR_BROWN], coats: null, accents: null, wear: 0.2, props: ['dagger'], carry: 'dagger', pose: 'work', move: 'furtive', role: 'crew', owner: 'stormcallers' },
  { id: 'smuggler', name: 'Smuggler', base: 'smuggler-runner', female: 0, builds: [0, 1, 3, 6], age: 'adult', skins: sk(1, 6), weather: 0.4, scar: 0.3,
    hairs: [...HAIR_DARK, ...HAIR_BROWN], coats: null, accents: null, wear: 0.3, props: ['dagger', 'pistol'], carry: 'dagger', pose: 'idle', move: 'furtive', role: 'smuggler', owner: 'npc' },
  { id: 'merchant', name: 'Merchant', base: 'merchant-captain', female: 0, builds: [1, 5, 2, 0], age: 'old', skins: sk(0, 5), weather: 0.2, scar: 0,
    hairs: [...HAIR_GREY, ...HAIR_BROWN], coats: ['#e7ddc7', '#d8cdb0', '#cbb894', '#bfa77a', '#c9c3b0'], accents: ['#b38432', '#8a4a3a', '#3d6a58', '#4a5a8c', '#7a3f6a'],
    wear: 0.1, props: ['ledger'], carry: null, pose: 'trade', move: 'merchant', role: 'merchant', owner: 'merchant' },
  { id: 'quartermaster', name: 'Quartermaster', base: 'harbor-quartermaster', femaleBase: 'harbor-quartermaster', female: 0.5, builds: [0, 1, 3, 2], age: 'adult', skins: sk(2, 7), weather: 0.25, scar: 0.1,
    hairs: [...HAIR_DARK, ...HAIR_BROWN], coats: ['#293e58', '#2f4a45', '#3c3a52', '#4a3a3e'], accents: ['#b69343', '#a38a52', '#9d3336'],
    wear: 0.15, props: ['ledger'], carry: null, pose: 'idle', move: 'soldier', role: 'npc_sailor', owner: 'npc' },
  { id: 'shipwright', name: 'Shipwright', base: 'shipwright-repair-master', female: 0, builds: [2, 4, 5, 1], age: 'old', skins: sk(1, 5), weather: 0.5, scar: 0.2,
    hairs: [...HAIR_GREY, ...HAIR_BROWN, ...HAIR_DARK], coats: ['#69503a', '#5b4733', '#7a5d3f', '#4f5a4a'], accents: ['#8b3c2d', '#6d4a2a', '#4a5a6a'],
    wear: 0.55, props: ['hammer'], carry: null, pose: 'repair', move: 'laborer', role: 'npc_sailor', owner: 'npc' },
  { id: 'fisher', name: 'Fisher', base: 'fisher-deckhand', female: 0.4, builds: [0, 1, 6, 4], age: 'adult', skins: sk(1, 6), weather: 0.7, scar: 0.05,
    hairs: [...HAIR_DARK, ...HAIR_BROWN, ...HAIR_GREY], coats: [...LINEN, '#a7b5ae', '#b9b090'], accents: ['#865143', '#4a6a73', '#7a6a3a', '#9a5a3a'],
    wear: 0.6, props: ['rod', 'line', 'bucket'], carry: null, pose: 'fishing', move: 'laborer', role: 'npc_sailor', owner: 'npc' },
  { id: 'informant', name: 'Tavern Keeper', base: 'tavern-guide', female: 0, builds: [5, 1, 2, 4], age: 'adult', skins: sk(0, 6), weather: 0.2, scar: 0.1,
    hairs: [...HAIR_DARK, ...HAIR_BROWN, ...HAIR_LIGHT], coats: ['#67383b', '#4f3a52', '#3d4a3a', '#57402f', '#5a2f2f'], accents: ['#8e2f30', '#b38432', '#6a8a6e'],
    wear: 0.3, props: ['tankard'], carry: null, pose: 'trade', move: 'tipsy', role: 'npc_sailor', owner: 'npc' },
  { id: 'villager_man', name: 'Villager', base: 'tavern-guide', female: 0, builds: [0, 1, 2, 4, 6], age: 'adult', skins: sk(0, 7), weather: 0.4, scar: 0,
    hairs: [...HAIR_DARK, ...HAIR_BROWN, ...HAIR_LIGHT, ...HAIR_GREY], coats: [...EARTH, ...LINEN, '#4c5a3f', '#7c3b32', '#3a4d63'], accents: ['#8e2f30', '#6d5a3a', '#4a6a73', '#7a6a3a', '#3c5a44'],
    wear: 0.45, props: [], carry: null, pose: 'idle', move: 'default', role: 'npc_sailor', owner: 'npc' },
  { id: 'villager_woman', name: 'Villager', base: 'fisher-deckhand', femaleBase: 'fisher-deckhand', female: 1, builds: [0, 1, 3, 4], age: 'adult', skins: sk(0, 7), weather: 0.3, scar: 0,
    hairs: [...HAIR_DARK, ...HAIR_BROWN, ...HAIR_LIGHT], coats: ['#c9b992', '#d4c4a2', '#8a4a3a', '#5a6a8c', '#6a8a6e', '#a05a6a', '#7a5d8a'], accents: ['#865143', '#4a6a73', '#a08a3a', '#8e2f30', '#3c5a44'],
    wear: 0.3, props: ['bucket'], carry: null, pose: 'idle', move: 'default', role: 'npc_sailor', owner: 'npc' },
  { id: 'elder', name: 'Elder', base: 'merchant-captain', femaleBase: 'harbor-quartermaster', female: 0.4, builds: [6, 1, 3], age: 'old', skins: sk(1, 7), weather: 0.4, scar: 0,
    hairs: HAIR_GREY, coats: ['#8a8a7a', '#6a6a5c', '#7a6a58', '#5a5048', '#9a9484'], accents: ['#7a5d3f', '#6a4a3a', '#8a7a4a'],
    wear: 0.35, props: [], carry: null, pose: 'wave', move: 'elder', role: 'npc_sailor', owner: 'npc' },
  { id: 'child', name: 'Child', base: 'fisher-deckhand', femaleBase: 'fisher-deckhand', female: 0.5, builds: [3], age: 'young', skins: sk(1, 6), weather: 0.2, scar: 0,
    hairs: [...HAIR_DARK, ...HAIR_BROWN, ...HAIR_LIGHT], coats: ['#d4c4a2', '#a9b8c4', '#6f8fb0', '#8aa68a', '#d8c070', '#8f5a5a'], accents: ['#865143', '#4a6a73', '#a08a3a'],
    wear: 0.25, props: [], carry: null, pose: 'cheer', move: 'child', role: 'npc_sailor', owner: 'npc' },
  { id: 'guard', name: 'Village Guard', base: 'harbor-quartermaster', femaleBase: 'harbor-quartermaster', female: 0.25, builds: [2, 4, 1], age: 'adult', skins: sk(1, 7), weather: 0.35, scar: 0.3,
    hairs: [...HAIR_DARK, ...HAIR_BROWN], coats: ['#2c3a4a', '#34303a', '#3a3f34', '#40372f'], accents: ['#b69343', '#9d3336', '#a8a8a0'],
    wear: 0.2, props: ['cutlass'], carry: 'cutlass', pose: 'idle', move: 'soldier', role: 'npc_sailor', owner: 'npc' },
  { id: 'blacksmith', name: 'Blacksmith', base: 'shipwright-repair-master', female: 0, builds: [5, 4, 2], age: 'adult', skins: sk(1, 7), weather: 0.5, scar: 0.35,
    hairs: [...HAIR_DARK, ...HAIR_BROWN, '#74371f'], coats: ['#3a3430', '#4a3a30', '#2e2c2c', '#55423a'], accents: ['#8b3c2d', '#6a3a2a', '#7a7a74'],
    wear: 0.8, props: ['hammer'], carry: null, pose: 'repair', move: 'laborer', role: 'npc_sailor', owner: 'npc' },
  { id: 'farmer', name: 'Farmer', base: 'fisher-deckhand', femaleBase: 'fisher-deckhand', female: 0.45, builds: [4, 1, 6, 2], age: 'adult', skins: sk(1, 6), weather: 0.65, scar: 0,
    hairs: [...HAIR_BROWN, ...HAIR_DARK, ...HAIR_LIGHT, ...HAIR_GREY], coats: ['#b9a98a', '#a89a7c', '#8a7a5c', '#7a8a5c', '#9a7a52'], accents: ['#6d5a3a', '#4c5a3f', '#865143'],
    wear: 0.6, props: ['bucket'], carry: null, pose: 'work', move: 'laborer', role: 'npc_sailor', owner: 'npc' },
  { id: 'healer', name: 'Healer', base: 'harbor-quartermaster', femaleBase: 'harbor-quartermaster', female: 0.6, builds: [0, 1, 6, 3], age: 'adult', skins: sk(0, 6), weather: 0.15, scar: 0,
    hairs: [...HAIR_BROWN, ...HAIR_DARK, ...HAIR_GREY], coats: ['#d8d2c0', '#c9d0c4', '#bfc8cc', '#d0c4b4'], accents: ['#4c6a58', '#6a4a7a', '#8a6a3a'],
    wear: 0.1, props: ['ledger'], carry: null, pose: 'idle', move: 'elder', role: 'npc_sailor', owner: 'npc' },
  { id: 'castaway', name: 'Castaway', base: 'saltborn-marauder', femaleBase: 'fisher-deckhand', female: 0.3, builds: [6, 0, 3, 1], age: 'adult', skins: sk(1, 5), weather: 1, scar: 0.25,
    hairs: [...HAIR_BROWN, ...HAIR_LIGHT, ...HAIR_GREY], coats: ['#b9a98a', '#a89a7c', '#8a7a5c', '#9a9a8a'], accents: ['#716851', '#6d5a3a', '#5a4a3a'],
    wear: 1, props: ['rope'], carry: null, pose: 'idle', move: 'castaway', role: 'npc_sailor', owner: 'npc' },
  { id: 'hermit', name: 'Hermit', base: 'saltborn-marauder', female: 0, builds: [6, 0], age: 'old', skins: sk(1, 5), weather: 0.9, scar: 0.2,
    hairs: HAIR_GREY, coats: ['#6a6a5c', '#7a7462', '#5a5648', '#8a8470'], accents: ['#716851', '#5a4a3a'],
    wear: 1, props: [], carry: null, pose: 'idle', move: 'elder', role: 'npc_sailor', owner: 'npc' },
  { id: 'assistant', name: "Merchant's Assistant", base: 'tavern-guide', femaleBase: 'fisher-deckhand', female: 0.45, builds: [3, 0, 6], age: 'young', skins: sk(0, 7), weather: 0.15, scar: 0,
    hairs: [...HAIR_DARK, ...HAIR_BROWN, ...HAIR_LIGHT], coats: ['#5a6a8c', '#6a8a6e', '#a05a6a', '#c9b992', '#7a5d8a'], accents: ['#b38432', '#8e2f30', '#4a6a73'],
    wear: 0.15, props: ['ledger'], carry: null, pose: 'trade', move: 'brisk', role: 'npc_sailor', owner: 'npc' },
  { id: 'tavern_keeper', name: 'Tavern Keeper', base: 'tavern-guide', femaleBase: 'fisher-deckhand', female: 0.25, builds: [5, 5, 4, 2, 5], age: 'adult', skins: sk(0, 4), weather: 0.55, scar: 0.05,
    hairs: [...HAIR_DARK, ...HAIR_BROWN, ...HAIR_LIGHT, ...HAIR_GREY], coats: ['#67383b', '#4f3a52', '#3d4a3a', '#57402f', '#5a2f2f', '#4a4a3a'], accents: ['#8e2f30', '#b38432', '#6a8a6e'],
    wear: 0.3, props: ['tankard'], carry: null, pose: 'trade', move: 'barkeep', role: 'npc_sailor', owner: 'npc' },
  { id: 'priest', name: 'Priest', base: 'merchant-captain', femaleBase: 'harbor-quartermaster', female: 0.25, builds: [1, 0, 6, 3, 2], age: 'adult', skins: sk(0, 5), weather: 0.15, scar: 0,
    hairs: [...HAIR_GREY, ...HAIR_DARK, ...HAIR_BROWN], coats: ['#2c2a2b', '#34302e', '#3a3532', '#2a2e33', '#413a35'], accents: ['#7a5d3f', '#6a4a3a', '#8a7a4a'],
    wear: 0.12, props: [], carry: null, pose: 'idle', move: 'priest', role: 'npc_sailor', owner: 'npc' },
];

const BY_ID = new Map<ArchetypeId, ArchetypeDef>(DEFS.map(d => [d.id, d]));
export const ARCHETYPES: readonly ArchetypeDef[] = DEFS;
export function archetypeDef(id: ArchetypeId): ArchetypeDef { return BY_ID.get(id)!; }
export function isArchetypeId(s: string): s is ArchetypeId { return BY_ID.has(s as ArchetypeId); }

// ───────── deterministic variant derivation ─────────

function rngOf(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hex2 = (n: number) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0');
function rgb(h: string): [number, number, number] { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
/** Linear blend of two #rrggbb colours (pure string maths, no three.js). */
export function mixHex(a: string, b: string, t: number): string {
  const A = rgb(a), B = rgb(b), k = Math.max(0, Math.min(1, t));
  return '#' + hex2(A[0] + (B[0] - A[0]) * k) + hex2(A[1] + (B[1] - A[1]) * k) + hex2(A[2] + (B[2] - A[2]) * k);
}
export const isHex = (s: string) => /^#[0-9a-f]{6}$/i.test(s);

export interface VariantSpec {
  id: DynamicReferenceId;
  archetype: ArchetypeId;
  slot: number;
  name: string;
  base: StaticReferenceId;
  build: number;
  female: boolean;
  skin: string; hair: string; coat: string; accent: string;
  /** Face parameter set: old faces get age lines, the weathered get hollow cheeks. */
  faceKind: string;
  scar: boolean;
  /** 0..1 stubble / beard weight hint exposed for UIs and tests (the hair builders own the actual beard per model). */
  weather: number;
  /** Wardrobe outfit (npc-outfits.ts) for every archetype except the four faction crews, which keep their model's clothing and colours. */
  outfit?: NpcOutfit;
}

const FACE_BY_AGE: Record<Age, string> = { young: 'fisher', adult: '', old: 'merchant' };

const FACES_BY: Record<Age, readonly string[]> = {
  young: ['fisher', 'saboteur', 'guide'], adult: ['guide', 'quartermaster', 'fisher', 'shipwright', 'survivor', 'raider'], old: ['merchant', 'survivor', 'shipwright', 'gunner'],
};
const FACES_F = ['fisher', 'quartermaster', 'saboteur', 'guide'] as const;
/** Face parameter set of an outfit variant: varied per slot so neighbours do not share a face. */
function outfitFace(archetype: string, slot: number, female: boolean, age: Age): string {
  const h = hashSeed(`face:${archetype}:${slot}`);
  const list: readonly string[] = female ? FACES_F : FACES_BY[age];
  return list[h % list.length];
}

/** The look spec of one archetype variant. Pure and stable: the same (archetype, slot) always yields the same spec. */
export function variantSpec(archetype: ArchetypeId, slot: number): VariantSpec {
  const d = archetypeDef(archetype);
  const s = ((Math.floor(slot) % ARCHETYPE_SLOTS) + ARCHETYPE_SLOTS) % ARCHETYPE_SLOTS;
  const r = rngOf(hashSeed(`arch:${archetype}:${s}`));
  const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length) % a.length];
  const femaleOk = d.female > 0;
  // Slots alternate the sex so a small set always shows both where both exist.
  const female = femaleOk && (d.female >= 1 ? true : s % 2 === 0 ? r() < d.female * 1.2 : r() < d.female * 0.8);
  const base = female && d.femaleBase ? d.femaleBase : d.base;
  const build = pick(d.builds);
  // Skin: blend two anchors, then weather (sun-burn pulls toward a ruddy tone; deeper skin burns less).
  const sa = pick(d.skins), sb = pick(d.skins);
  let skin = mixHex(sa, sb, r());
  const depth = 1 - rgb(skin)[0] / 255;                                     // darker skin burns visibly less
  skin = mixHex(skin, '#b8583c', d.weather * (0.28 - 0.18 * depth) * (0.5 + r()));
  skin = mixHex(skin, '#2a1810', 0.04 * r());
  // Children and wardrobe NPCs read pale and flat in flat light: lift the warmth a touch (a blush of the ruddy tone, more for the
  // young), so bare arms, legs, scalp and face share one warm, slightly varied tone.
  if (hasOutfits(archetype)) skin = mixHex(skin, '#d98a66', (d.age === 'young' ? 0.1 : 0.04) + 0.03 * (hashSeed(`warm:${archetype}:${s}`) % 100) / 100);
  let hair = pick(d.hairs);
  if (d.age === 'old') hair = archetype === 'merchant' ? mixHex(hair, '#cfcbc3', 0.5 * r()) : mixHex(hair, '#cfcbc3', 0.55 + 0.4 * r());     // merchants keep their own colour, greying a little
  else if (r() < d.weather * 0.12) hair = mixHex(hair, '#bdb8ae', 0.5);       // the odd early grey
  const baseSpec = referenceSpec(base);
  const coat = d.coats ? mixHex(pick(d.coats), '#8a8274', d.wear * 0.18 * r()) : baseSpec.coat;       // salt-bleached, never recoloured away from a faction
  const accent = d.accents ? pick(d.accents) : baseSpec.accent;
  const faceKind = FACE_BY_AGE[d.age] || (d.weather > 0.6 ? 'survivor' : baseSpec.kind), scar = r() < d.scar;
  const outfit = hasOutfits(archetype) ? outfitFor(archetype, s, { female, age: d.age, coat, accent, hair, skin, build }) : undefined;
  return {
    id: `npc:${archetype}:${s}`, archetype, slot: s, name: `${d.name} ${s + 1}`, base, build, female, skin, hair, coat, accent,
    faceKind: outfit ? outfitFace(archetype, s, female, d.age) : faceKind, scar, weather: d.weather, outfit,
  };
}

/** Register (once) and return the reference id of an archetype variant. */
export function variantReferenceId(archetype: ArchetypeId, slot: number): ReferenceId {
  const v = variantSpec(archetype, slot);
  const b = referenceSpec(v.base);
  return registerReferenceSpec({
    id: v.id, baseId: v.base, name: v.name, role: archetypeDef(archetype).role, owner: b.owner, build: v.build,
    skin: v.skin, hair: v.hair, coat: v.coat, accent: v.accent, kind: v.outfit ? 'npc' : b.kind, female: v.female, location: 'village',
    faceKind: v.faceKind, scar: v.scar, outfit: v.outfit,
  });
}

/** Stable slot of an id for an archetype (an FNV hash of the id, independent of other archetypes). */
export function slotFor(archetype: ArchetypeId, npcId: string): number {
  return hashSeed(`${archetype}|${npcId}`) % ARCHETYPE_SLOTS;
}

// ───────── choosing the archetype ─────────

const FACTION_ARCH: Record<FactionId, ArchetypeId> = { tide_reavers: 'boarder', ember_fleet: 'gunner', saltborn: 'marauder', stormcallers: 'saboteur' };

/** Archetype for a crew / NPC role, owner and (optional) id. Pure; the id only breaks ties between occupations. */
export function archetypeFor(role: CharacterRole, owner: FactionId | 'npc' | 'merchant', npcId = ''): ArchetypeId {
  if (role === 'smuggler') return 'smuggler';
  if (role === 'merchant') return 'merchant';
  if (owner !== 'npc' && owner !== 'merchant') return FACTION_ARCH[owner];
  const h = hashSeed(`role|${npcId}`);
  if (role === 'captain') return 'captain';
  if (role === 'crew') return 'deckhand';
  const harbor: ArchetypeId[] = ['fisher', 'shipwright', 'quartermaster', 'deckhand', 'tavern_keeper', 'fisher'];
  return harbor[h % harbor.length];
}

export type VillagerKind = 'villager' | 'merchant' | 'fisher' | 'guard' | 'child' | 'elder' | 'farmer';
/** Archetype of an island villager (shared VillagerRole) by id. */
export type VillagerPost = 'tavern' | 'hall';
/**
 * `post` (optional) is where the villager's household spot is: staff standing at the tavern are tavern keepers (most of them), the
 * hall's resident is a priest. Without it the plain villager pool still contains both, so every village shows one now and then.
 */
export function archetypeForVillager(kind: VillagerKind, npcId: string, post?: VillagerPost): ArchetypeId {
  const h = hashSeed(`vil|${npcId}`);
  if (kind === 'villager' && post === 'tavern' && h % 4 !== 0) return 'tavern_keeper';
  if (kind === 'villager' && post === 'hall' && h % 4 !== 0) return 'priest';
  switch (kind) {
    case 'merchant': return h % 5 === 0 ? 'assistant' : 'merchant';
    case 'fisher': return 'fisher';
    case 'farmer': return 'farmer';
    case 'guard': return 'guard';
    case 'child': return 'child';
    case 'elder': return h % 3 === 0 ? 'healer' : 'elder';
    default: {
      const pool: ArchetypeId[] = ['villager_man', 'villager_woman', 'farmer', 'villager_woman', 'villager_man', 'blacksmith', 'tavern_keeper', 'healer', 'farmer', 'priest'];
      return pool[h % pool.length];
    }
  }
}

/** Archetype of a quest NPC from its title / services / id (castaways, hermits, elders, guards, merchants). */
export function archetypeForQuestNpc(npc: { id: string; title?: string; services?: readonly string[] }): ArchetypeId {
  const t = `${npc.title ?? ''} ${npc.id}`.toLowerCase();
  if (/whisper|hermit|old hesper/.test(t)) return 'hermit';
  if (/castaway/.test(t)) return 'castaway';
  if (/elder/.test(t)) return 'elder';
  if (/blade|guard|watch|train/.test(t) || npc.services?.includes('training')) return 'guard';
  if (/harbor ?master|quartermaster/.test(t)) return 'quartermaster';
  if (/smith/.test(t)) return 'blacksmith';
  if (/merchant|trader|shop/.test(t) || npc.services?.includes('merchant')) return 'merchant';
  if (/priest|preacher|chaplain|pastor|monk|friar|\bsexton\b|chapel|shrine|temple/.test(t)) return 'priest';
  if (/tavern|keeper|inn(?!er)|innkeeper|barkeep|publican|landlord|gullet/.test(t)) return 'tavern_keeper';
  if (/healer|herbal|apothecar|physician|medic|midwife/.test(t)) return 'healer';
  if (/ship ?wright|carpenter/.test(t)) return 'shipwright';
  return archetypeForVillager('villager', npc.id);
}

/** The reference model id for an archetype + NPC id. */
export function archetypeReference(archetype: ArchetypeId, npcId: string): ReferenceId {
  return variantReferenceId(archetype, slotFor(archetype, npcId));
}

/**
 * Reference model for a figure that has an id. With no id (or `own`) this is exactly `referenceFor` (no change for any
 * existing input); with one, faction crews keep their faction colours (varied skin / hair / build / sex where the model
 * suits), NPC sailors and merchants get an occupation and a stable look. `own` always wears the player captain.
 */
export function referenceForNpc(role: CharacterRole, owner: FactionId | 'npc' | 'merchant', look: number, npcId: string | undefined, own = false): ReferenceId {
  if (!npcId || own) return referenceFor(role, owner, look, own);
  return archetypeReference(archetypeFor(role, owner, npcId), npcId);
}

// ───────── movement lookup ─────────

const STATIC_STYLE: Partial<Record<StaticReferenceId, MoveStyle>> = {
  'player-captain': 'captain', 'tide-reaver-boarder': 'sailor', 'ember-fleet-gunner': 'laborer', 'saltborn-marauder': 'castaway',
  'stormcaller-saboteur': 'furtive', 'merchant-captain': 'merchant', 'harbor-quartermaster': 'soldier', 'shipwright-repair-master': 'laborer',
  'fisher-deckhand': 'sailor', 'tavern-guide': 'brisk', 'smuggler-runner': 'furtive',
};

/**
 * Each static model has a signature idle (the quartermaster reads her ledger, the tavern guide raises a tankard, the fisher
 * keeps a hand on a rope coil ...). Archetypes that borrow such a model only for its face / hands would inherit that gesture
 * (guards reading a ledger, every villager toasting), so they stand in the generic idle instead (PoseCtx.unarmedIdle).
 */
const GENERIC_IDLE: ReadonlySet<ArchetypeId> = new Set<ArchetypeId>(['guard', 'healer', 'priest', 'elder', 'child', 'villager_man', 'villager_woman', 'farmer', 'assistant', 'tavern_keeper']);
export function usesGenericIdle(id: string | undefined): boolean {
  const a = id ? archetypeOfReference(id) : undefined;
  return !!a && GENERIC_IDLE.has(a);
}

/** Archetype encoded in a variant id ('npc:<archetype>:<slot>'), else undefined. */
export function archetypeOfReference(id: string): ArchetypeId | undefined {
  const m = /^npc:([a-z_]+):\d+$/.exec(id);
  return m && isArchetypeId(m[1]) ? m[1] : undefined;
}

/** Movement profile of any reference id (variants by archetype, the static cast by model). */
export function movementFor(id: string | undefined): MovementProfile {
  if (!id) return MOVE_STYLES.default;
  const a = archetypeOfReference(id);
  if (a) return MOVE_STYLES[archetypeDef(a).move];
  return MOVE_STYLES[STATIC_STYLE[id as StaticReferenceId] ?? 'default'];
}

/** Sanity bound used by tests: every build an archetype may use exists in the rig. */
export const validBuild = (b: number) => Number.isInteger(b) && b >= 0 && b < BUILD_COUNT;

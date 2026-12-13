import type { CharacterRole, FactionId } from '@ahoy/shared';
import { BUILD_DIMS } from './rig';
import type { NpcOutfit } from './npc-outfits';

type ReferenceShape = { id: string; name: string; role: CharacterRole; owner: FactionId | 'npc' | 'merchant'; build: number; skin: string; hair: string; coat: string; accent: string; kind: string; female: boolean; location: string;
  /** Archetype variants only: face parameter set (age lines, brow, nose...) when it differs from the clothing kind. */
  faceKind?: string; /** Archetype variants only: forehead scar. */ scar?: boolean;
  /** Archetype variants only: a resolved wardrobe outfit (npc-outfits.ts); builds the body with npc-body.ts instead of the base model's clothing. */ outfit?: NpcOutfit };

/** The ten models built from the user's reference sheets (the viewer, GLB export and verify script iterate exactly these). */
export const REFERENCE_CAST = [
  // The weathered sea captain of about fifty from the video reference (IMG_0256.MOV): charcoal wool frock coat, black
  // tricorn, grey-streaked goatee. Male, broad build 7. Built by captain-body.ts (garments.ts pieces); `faceKind`
  // selects his lined face. Archetype 'captain' variants (npc:captain:*) keep the older generic captain look.
  { id: 'player-captain', name: 'Player Captain', role: 'captain', owner: 'npc', build: 7, skin: '#b58a68', hair: '#2b2623', coat: '#4a4845', accent: '#2a2220', kind: 'captain', female: false, faceKind: 'sea-captain', location: 'Your ship · helm' },
  { id: 'tide-reaver-boarder', name: 'Tide Reaver Boarder', role: 'crew', owner: 'tide_reavers', build: 0, skin: '#b77d55', hair: '#251a17', coat: '#342d2c', accent: '#a13836', kind: 'raider', female: false, location: 'Tide Reaver decks · boarding' },
  { id: 'ember-fleet-gunner', name: 'Ember Fleet Gunner', role: 'crew', owner: 'ember_fleet', build: 2, skin: '#bc8b6c', hair: '#aaa395', coat: '#34302d', accent: '#8f3230', kind: 'gunner', female: false, location: 'Ember Fleet decks · cannons' },
  { id: 'saltborn-marauder', name: 'Saltborn Marauder', role: 'crew', owner: 'saltborn', build: 1, skin: '#997452', hair: '#928878', coat: '#52514a', accent: '#716851', kind: 'survivor', female: false, location: 'Saltborn decks · salvage' },
  { id: 'stormcaller-saboteur', name: 'Stormcaller Saboteur', role: 'crew', owner: 'stormcallers', build: 0, skin: '#c69a7d', hair: '#211d20', coat: '#3d4e69', accent: '#5e6480', kind: 'saboteur', female: true, location: 'Stormcaller decks · sabotage' },
  { id: 'merchant-captain', name: 'Merchant Captain', role: 'merchant', owner: 'merchant', build: 1, skin: '#bd8b67', hair: '#b2aaa1', coat: '#e7ddc7', accent: '#b38432', kind: 'merchant', female: false, location: 'Merchant ships · trade' },
  { id: 'harbor-quartermaster', name: 'Harbor Quartermaster', role: 'npc_sailor', owner: 'npc', build: 0, skin: '#895b3c', hair: '#251c1b', coat: '#293e58', accent: '#b69343', kind: 'quartermaster', female: true, location: 'Harbor pier · supplies' },
  { id: 'shipwright-repair-master', name: 'Shipwright / Repair Master', role: 'npc_sailor', owner: 'npc', build: 2, skin: '#be906e', hair: '#a7a098', coat: '#69503a', accent: '#8b3c2d', kind: 'shipwright', female: false, location: 'Harbor workshop · repair crew' },
  { id: 'fisher-deckhand', name: 'Fisher Deckhand', role: 'npc_sailor', owner: 'npc', build: 0, skin: '#b9855c', hair: '#32251d', coat: '#d4c4a2', accent: '#865143', kind: 'fisher', female: true, location: 'Fishing crew · harbor pier' },
  { id: 'tavern-guide', name: 'Tavern Guide / Port Informant', role: 'npc_sailor', owner: 'npc', build: 1, skin: '#bb8863', hair: '#38231a', coat: '#67383b', accent: '#8e2f30', kind: 'guide', female: false, location: 'Harbor pier · guidance' },
] as const satisfies readonly ReferenceShape[];
/** In-game recolours of the reference models (not shown in the character dock). */
export const REFERENCE_VARIANTS = [
  // Smuggler sloop hands: the boarder silhouette in charcoal and black with a muted bottle-green sash.
  { id: 'smuggler-runner', name: 'Smuggler Runner', role: 'smuggler', owner: 'npc', build: 0, skin: '#a8754f', hair: '#16120f', coat: '#222124', accent: '#3c5a44', kind: 'raider', female: false, location: 'Smuggler sloops · contraband' },
] as const satisfies readonly ReferenceShape[];
type StaticSpec = typeof REFERENCE_CAST[number] | typeof REFERENCE_VARIANTS[number];
export type StaticReferenceId = StaticSpec['id'];
/** Runtime archetype variant ('npc:<archetype>:<slot>', see archetypes.ts): a recolour / rebuild of a static model. */
export type DynamicReferenceId = `npc:${string}`;
export type DynamicReferenceSpec = ReferenceShape & { id: DynamicReferenceId; baseId: StaticReferenceId };
export type ReferenceSpec = (StaticSpec & { readonly faceKind?: string; readonly scar?: boolean; readonly outfit?: NpcOutfit }) | DynamicReferenceSpec;
export type ReferenceId = StaticReferenceId | DynamicReferenceId;
const ALL_REFERENCES: readonly ReferenceSpec[] = [...REFERENCE_CAST, ...REFERENCE_VARIANTS];
/** Every model id (cast + variants), e.g. for warming the geometry cache. */
export const REFERENCE_IDS: readonly ReferenceId[] = ALL_REFERENCES.map(c => c.id);
const DYNAMIC = new Map<string, DynamicReferenceSpec>();
/** Register (idempotently) an archetype variant so referenceSpec / the body builders can resolve its id. */
export function registerReferenceSpec(spec: DynamicReferenceSpec): DynamicReferenceId {
  if (!DYNAMIC.has(spec.id)) DYNAMIC.set(spec.id, spec);
  return spec.id;
}
export function referenceSpec(id: ReferenceId): ReferenceSpec { return ALL_REFERENCES.find(c => c.id === id) ?? DYNAMIC.get(id)!; }
/** The static model a (possibly dynamic) id derives from; poses key their signature stances on static ids. */
export function baseReferenceId(id: ReferenceId): StaticReferenceId {
  const sp = referenceSpec(id);
  return 'baseId' in sp ? sp.baseId : (sp.id as StaticReferenceId);
}
export function referenceDims(id: ReferenceId) { return BUILD_DIMS[referenceSpec(id).build]; }
export function useReferenceCast(): boolean {
  try { return typeof localStorage === 'undefined' || localStorage.getItem('ahoy-character-style') !== 'custom'; }
  catch { return true; }
}
const FACTION_MODEL: Record<FactionId, ReferenceId> = {
  tide_reavers: 'tide-reaver-boarder',
  ember_fleet: 'ember-fleet-gunner',
  saltborn: 'saltborn-marauder',
  stormcallers: 'stormcaller-saboteur',
};
/**
 * Model for a figure without an explicit referenceId. Only the local player's own captain (`own`) wears
 * 'player-captain'; other captains, crew and NPC sailors wear their faction's model. NPC sailors without a faction
 * keep the harbor-hand split (fisher / shipwright by look parity); smugglers wear the dark 'smuggler-runner' recolour.
 */
export function referenceFor(role: CharacterRole, owner: FactionId | 'npc' | 'merchant', look: number, own = false): ReferenceId {
  if (role === 'smuggler') return 'smuggler-runner';
  if (role === 'merchant') return 'merchant-captain';
  if (role === 'captain' && own) return 'player-captain';
  const faction = owner === 'npc' || owner === 'merchant' ? undefined : FACTION_MODEL[owner];
  if (faction) return faction;
  if (role === 'npc_sailor') return look % 2 ? 'fisher-deckhand' : 'shipwright-repair-master';
  return 'tide-reaver-boarder';
}

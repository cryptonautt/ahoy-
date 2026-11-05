import type { CharacterRole, FactionId } from '@ahoy/shared';
import { BUILD_DIMS } from './rig';

export const REFERENCE_CAST = [
  { id: 'player-captain', name: 'Player Captain', role: 'captain', owner: 'npc', build: 0, skin: '#c38c68', hair: '#492b20', coat: '#30445e', accent: '#9d3336', kind: 'captain', female: true, location: 'Your ship · helm' },
  { id: 'tide-reaver-boarder', name: 'Tide Reaver Boarder', role: 'crew', owner: 'tide_reavers', build: 0, skin: '#b77d55', hair: '#251a17', coat: '#342d2c', accent: '#a13836', kind: 'raider', female: false, location: 'Tide Reaver decks · boarding' },
  { id: 'ember-fleet-gunner', name: 'Ember Fleet Gunner', role: 'crew', owner: 'ember_fleet', build: 2, skin: '#bc8b6c', hair: '#aaa395', coat: '#292e39', accent: '#8f3230', kind: 'gunner', female: false, location: 'Ember Fleet decks · cannons' },
  { id: 'saltborn-marauder', name: 'Saltborn Marauder', role: 'crew', owner: 'saltborn', build: 1, skin: '#997452', hair: '#928878', coat: '#52514a', accent: '#716851', kind: 'survivor', female: false, location: 'Saltborn decks · salvage' },
  { id: 'stormcaller-saboteur', name: 'Stormcaller Saboteur', role: 'crew', owner: 'stormcallers', build: 0, skin: '#c69a7d', hair: '#211d20', coat: '#3d4e69', accent: '#5e6480', kind: 'saboteur', female: true, location: 'Stormcaller decks · sabotage' },
  { id: 'merchant-captain', name: 'Merchant Captain', role: 'merchant', owner: 'merchant', build: 1, skin: '#bd8b67', hair: '#b2aaa1', coat: '#e7ddc7', accent: '#b38432', kind: 'merchant', female: false, location: 'Merchant ships · trade' },
  { id: 'harbor-quartermaster', name: 'Harbor Quartermaster', role: 'npc_sailor', owner: 'npc', build: 0, skin: '#895b3c', hair: '#251c1b', coat: '#293e58', accent: '#b69343', kind: 'quartermaster', female: true, location: 'Harbor pier · supplies' },
  { id: 'shipwright-repair-master', name: 'Shipwright / Repair Master', role: 'npc_sailor', owner: 'npc', build: 2, skin: '#be906e', hair: '#a7a098', coat: '#69503a', accent: '#8b3c2d', kind: 'shipwright', female: false, location: 'Harbor workshop · repair crew' },
  { id: 'fisher-deckhand', name: 'Fisher Deckhand', role: 'npc_sailor', owner: 'npc', build: 0, skin: '#b9855c', hair: '#32251d', coat: '#d4c4a2', accent: '#865143', kind: 'fisher', female: true, location: 'Fishing crew · harbor pier' },
  { id: 'tavern-guide', name: 'Tavern Guide / Port Informant', role: 'npc_sailor', owner: 'npc', build: 1, skin: '#bb8863', hair: '#38231a', coat: '#67383b', accent: '#bf923e', kind: 'guide', female: false, location: 'Harbor pier · guidance' },
] as const satisfies readonly { id: string; name: string; role: CharacterRole; owner: FactionId | 'npc' | 'merchant'; build: number; skin: string; hair: string; coat: string; accent: string; kind: string; female: boolean; location: string }[];
export type ReferenceId = typeof REFERENCE_CAST[number]['id'];
export type ReferenceSpec = typeof REFERENCE_CAST[number];
export function referenceSpec(id: ReferenceId): ReferenceSpec { return REFERENCE_CAST.find(c => c.id === id)!; }
export function referenceDims(id: ReferenceId) { return BUILD_DIMS[referenceSpec(id).build]; }
export function useReferenceCast(): boolean {
  try { return typeof localStorage === 'undefined' || localStorage.getItem('ahoy-character-style') !== 'custom'; }
  catch { return true; }
}
export function referenceFor(role: CharacterRole, owner: FactionId | 'npc' | 'merchant', look: number): ReferenceId {
  if (role === 'captain') return 'player-captain';
  if (role === 'merchant') return 'merchant-captain';
  if (role === 'npc_sailor') return look % 2 ? 'fisher-deckhand' : 'shipwright-repair-master';
  if (owner === 'ember_fleet') return 'ember-fleet-gunner';
  if (owner === 'saltborn') return 'saltborn-marauder';
  if (owner === 'stormcallers') return 'stormcaller-saboteur';
  return 'tide-reaver-boarder';
}

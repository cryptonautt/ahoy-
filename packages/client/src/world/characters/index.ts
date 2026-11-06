// Character kit — procedural low-poly pirates for AHOY. CONTRACT between Agent K (owns this folder) and Agent D (deck crew).
// The exported API below is stable; Agent K replaces the PLACEHOLDER implementation with the real models & animation.
//
// Scale: world units are meters. A character's standing height is HUMAN_HEIGHT * READABILITY_SCALE (≈2.1 m rendered),
// with feet at local y = 0 and facing +Z (same convention as ships: rotation.y = heading points +Z forward).
import * as THREE from 'three';
import type { CharacterRole, FactionId } from '@ahoy/shared';
import type { Quality } from '../../state/store';
import { CharacterFigure } from './figure';
import { referenceFor, useReferenceCast, type ReferenceId } from './reference-cast';

/** Real-world human height (m). */
export const HUMAN_HEIGHT = 1.75;
/** Slight upscale so figures read at gameplay camera distance without dwarfing a 10 m Light Skiff. */
export const READABILITY_SCALE = 1.2;
export const CHARACTER_HEIGHT = HUMAN_HEIGHT * READABILITY_SCALE;

/** Station/activity poses (deck), plus water/boarding poses (swimmers). */
export type Pose =
  | 'idle' | 'helm' | 'cannons' | 'repair' | 'bail' | 'fishing'   // on deck
  | 'tread' | 'swim' | 'climb' | 'board' | 'work'                  // overboard / boarding
  | 'trade' | 'wave'                                                // merchants, lobby
  | 'walk'                                                          // deck crew moving between stations (walk-in-place; caller moves root)
  | 'run'                                                           // running on deck (in place; caller moves root at RUN_SPEED)
  | 'attack' | 'hurt' | 'cheer' | 'haul'                            // boarding fights / sabotage, hit reaction, victory, sail mending
  | 'defeated';                                                     // knocked out, floating face-up (water pose like 'tread')

export interface CharacterOptions {
  /** Named art-reference model, or custom to retain the original wardrobe kit. */
  referenceId?: ReferenceId | 'custom';
  /** Packed Appearance (see @ahoy/shared characters.ts). */
  look: number;
  role: CharacterRole;
  /** Allegiance for outfit colors (outfitPalette). */
  owner: FactionId | 'npc' | 'merchant';
  quality: Quality;
  /**
   * The local player's own figure (or the lobby showcase captain). Only affects which reference model is picked when
   * no referenceId is given: an own captain wears 'player-captain', every other captain its faction's model. The gold
   * highlight is separate (setOwn).
   */
  own?: boolean;
}

export interface Character {
  /** Add this to the scene/ship. Feet at y=0, facing +Z. */
  readonly root: THREE.Object3D;
  /** Rendered standing height in meters. */
  readonly height: number;
  setPose(pose: Pose): void;
  /** Advance animation. `dt` seconds since last frame, `t` absolute seconds (for phase offsets). */
  update(dt: number, t: number): void;
  /** Gold highlight for the local player's own character. */
  setOwn(own: boolean): void;
  /** 0..1 opacity for fade in/out. */
  setFade(alpha: number): void;
  dispose(): void;
}

/**
 * Create one procedural low-poly pirate (Agent K kit). Geometry is cached per look/role/allegiance/quality and shared;
 * all figures share one vertex-colored material; each figure renders as ONE skinned draw call (+1 per visible prop).
 * Pose conventions: deck poses stand on y = 0; 'tread'/'swim' hang below y = 0 = the water surface; 'climb' faces a hull
 * face ~0.3 m ahead (+Z). Station extras (helm wheel grip, etc.) are exported from './layout'.
 */
export function createCharacter(opts: CharacterOptions): Character {
  return new CharacterFigure({ ...opts, referenceId: opts.referenceId ?? (useReferenceCast() ? referenceFor(opts.role, opts.owner, opts.look, opts.own) : 'custom') }, CHARACTER_HEIGHT);
}

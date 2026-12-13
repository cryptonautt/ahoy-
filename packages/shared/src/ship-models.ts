// Ship model registry: ship designs drawn from a Blender GLB instead of the procedural hull (client ships.ts).
//
// A model is purely cosmetic. The ship's size, hitbox, speed and guns still come from its class (balance.ts
// SHIP_CLASSES); the model is scaled UNIFORMLY so its hull length (Hull node, bowsprit excluded) equals the class
// length, so the hitbox is never changed by the choice of design.
//
// Per-ship numbers below were measured from the files by tools/ships/optimize-ships.mjs (it prints them). Model space:
// bow = +X, up = +Y, waterline = y 0 (model origin: keel below, gunports and deck above). `transform` maps that onto
// the game's convention (bow = +Z, waterline y = 0, hull centred on the origin); nothing is baked into the GLB.
//
// To add a ship: put the .glb in incoming-ships/, add it to SHIPS in tools/ships/optimize-ships.mjs, run the optimiser,
// add a design in ship-designs.ts and an entry here with the numbers it prints.
import type { ShipDesignId } from './ship-designs.js';

export interface ShipModelDef {
  /** Display name (the design's name; kept here so the registry reads on its own). */
  name: string;
  /** Path under the client's public folder. */
  path: string;
  /** Original in incoming-ships/ (never modified). */
  source: string;
  /** Measured in model space (metres before scaling). */
  hullLength: number;
  hullBeam: number;
  /** Main deck top (walkable), above the waterline. */
  deckY: number;
  /** Model space → game space: rotation about Y (radians), offset along the model's keel axis (metres, model space,
   *  added before scaling: centres the hull on the origin) and extra lift above the waterline (game metres). */
  transform: { rotationY: number; keelOffset: number; lift: number };
  /** Base colours by glTF material name. The Blender export left the wood and canvas materials plain white, so the
   *  game colours them here. Materials not listed keep the colour in the file. */
  tints: Partial<Record<'HullWood' | 'DarkWood' | 'MastWood' | 'DeckWood' | 'BandWood' | 'Sail' | 'SailSkull', string>>;
}

/** Bow along +X → game forward (+Z). */
const BOW_X_TO_Z = -Math.PI / 2;

export const SHIP_MODELS: Partial<Record<ShipDesignId, ShipModelDef>> = {
  classic_galleon: {
    name: 'Classic Galleon', path: '/models/ships/classic_galleon.glb', source: 'incoming-ships/classic.glb',
    hullLength: 34.677, hullBeam: 8.413, deckY: 2.25,
    transform: { rotationY: BOW_X_TO_Z, keelOffset: -0.742, lift: 0 },
    tints: { HullWood: '#6e4a2c', DarkWood: '#3a271a', MastWood: '#7d5c3c', DeckWood: '#b48c5c', BandWood: '#2a1d16', Sail: '#ece2c6', SailSkull: '#ece2c6' },
  },
  crimson_raider: {
    name: 'Crimson Raider', path: '/models/ships/crimson_raider.glb', source: 'incoming-ships/crimson.glb',
    hullLength: 36.327, hullBeam: 8.217, deckY: 2.362,
    transform: { rotationY: BOW_X_TO_Z, keelOffset: -0.652, lift: 0 },
    tints: { HullWood: '#3e2620', DarkWood: '#24160f', MastWood: '#5a3e2c', DeckWood: '#8a6844', BandWood: '#7a1f1a', Sail: '#a8352b', SailSkull: '#a8352b' },
  },
  emerald_viper: {
    name: 'Emerald Viper', path: '/models/ships/emerald_viper.glb', source: 'incoming-ships/emerald.glb',
    hullLength: 27.419, hullBeam: 5.322, deckY: 1.8,
    transform: { rotationY: BOW_X_TO_Z, keelOffset: -0.562, lift: 0 },
    tints: { HullWood: '#5a3d2a', DarkWood: '#2e2018', MastWood: '#6e5038', DeckWood: '#a88458', BandWood: '#2f5e46', Sail: '#4a9a6e', SailSkull: '#4a9a6e' },
  },
  phantom_wraith: {
    name: 'Phantom Wraith', path: '/models/ships/phantom_wraith.glb', source: 'incoming-ships/ghost.glb',
    hullLength: 34.838, hullBeam: 8.608, deckY: 2.25,
    transform: { rotationY: BOW_X_TO_Z, keelOffset: -0.741, lift: 0 },
    tints: { HullWood: '#4d524d', DarkWood: '#2c302d', MastWood: '#5d625c', DeckWood: '#7d827a', BandWood: '#25302b', Sail: '#c9d6cc', SailSkull: '#c9d6cc' },
  },
  royal_sovereign: {
    name: 'Royal Sovereign', path: '/models/ships/royal_sovereign.glb', source: 'incoming-ships/royal.glb',
    hullLength: 41.902, hullBeam: 11.739, deckY: 2.7,
    transform: { rotationY: BOW_X_TO_Z, keelOffset: -0.841, lift: 0 },
    tints: { HullWood: '#5a3a24', DarkWood: '#2e1d12', MastWood: '#7a5a3a', DeckWood: '#b8925e', BandWood: '#254a8a', Sail: '#f2ead2', SailSkull: '#f2ead2' },
  },
};

export function shipModel(design: ShipDesignId | undefined): ShipModelDef | null {
  return design ? SHIP_MODELS[design] ?? null : null;
}

/** Uniform model scale that makes the model's hull exactly `classLength` long. */
export function shipModelScale(def: ShipModelDef, classLength: number): number {
  return classLength / def.hullLength;
}

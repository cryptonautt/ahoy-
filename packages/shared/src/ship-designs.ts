// Cosmetic ship designs. Hull dimensions, guns and sailing stats come from the selected class.
// Shape settings stay inside the ranges the deck/station anchors support: mastDelta −1..1, tiers 1..3, castle.
// `pattern` paints the sails (base colour `sail`, motif colour `accent`); absent = plain canvas.
export type SailPattern = 'stripes' | 'band' | 'cross' | 'chevron' | 'quarters';

export interface ShipDesign {
  name: string;
  description: string;
  hull: string;
  sail: string;
  trim: string;
  mastDelta: -1 | 0 | 1;
  tiers: 1 | 2 | 3;
  castle: boolean;
  pattern?: SailPattern;
  accent?: string;
}

export const SHIP_DESIGNS = {
  classic: { name: 'Ivory Voyager', description: 'Natural oak, ivory canvas and dark navy trim.', hull: '#795132', sail: '#eee4c9', trim: '#26384c', mastDelta: 0, tiers: 2, castle: true },
  corsair: { name: 'Crimson Corsair', description: 'Dark timber, red sails and a compact raider rig.', hull: '#422c26', sail: '#a83e32', trim: '#c79d50', mastDelta: -1, tiers: 1, castle: false },
  royal: { name: 'Royal Mariner', description: 'Cream sails, blue hull bands and a raised stern gallery.', hull: '#68452c', sail: '#f2e7c8', trim: '#254a71', mastDelta: 0, tiers: 3, castle: true },
  blackpearl: { name: 'Night Raven', description: 'Charcoal canvas, weathered dark oak and a tall rig.', hull: '#302a27', sail: '#363c42', trim: '#786a4c', mastDelta: 1, tiers: 2, castle: true },
  emerald: { name: 'Emerald Trader', description: 'Warm walnut, green trim and broad cream sails.', hull: '#725039', sail: '#e2d8b8', trim: '#305a48', mastDelta: -1, tiers: 1, castle: true },
  suncrest: { name: 'Golden Suncrest', description: 'Honey oak, golden trim and a layered sail plan.', hull: '#967044', sail: '#f5deb0', trim: '#b68b36', mastDelta: 1, tiers: 3, castle: true },
  frost: { name: 'Silver Albatross', description: 'Pale canvas, silver-blue trim and a lean open deck.', hull: '#66564c', sail: '#dce7e9', trim: '#658995', mastDelta: 0, tiers: 2, castle: false },
  storm: { name: 'Storm Warden', description: 'Slate sails, iron-colored bands and a fortified stern.', hull: '#493d32', sail: '#667887', trim: '#343b43', mastDelta: 1, tiers: 2, castle: true },
  // ── Patterned sails
  sunset: { name: 'Sunset Reaver', description: 'Striped sunset sails over a dark raider hull.', hull: '#3b2a24', sail: '#e9853a', trim: '#7d2a1e', mastDelta: 0, tiers: 2, castle: false, pattern: 'stripes', accent: '#b8342a' },
  coral: { name: 'Coral Drifter', description: 'Teal-washed hull and coral sails with a pale centre band.', hull: '#2f5b5e', sail: '#e27a68', trim: '#e8d6b0', mastDelta: -1, tiers: 1, castle: false, pattern: 'band', accent: '#f4e7cf' },
  bonecross: { name: 'Bone Marauder', description: 'Pitch-black timber and bone-white sails crossed in black.', hull: '#211d1b', sail: '#e9e2d0', trim: '#151314', mastDelta: 0, tiers: 2, castle: true, pattern: 'cross', accent: '#1d1a1a' },
  imperial: { name: 'Imperial Crown', description: 'Royal purple trim and white sails with a gold band.', hull: '#5a3b2a', sail: '#f3efe4', trim: '#4b2a6b', mastDelta: 1, tiers: 3, castle: true, pattern: 'band', accent: '#d2a43a' },
  jade: { name: 'Jade Serpent', description: 'Jade-green sails, lacquer-red trim and gold chevrons.', hull: '#5b3527', sail: '#3f8a6a', trim: '#a8322b', mastDelta: 0, tiers: 2, castle: true, pattern: 'chevron', accent: '#e0b64c' },
  dune: { name: 'Desert Wind', description: 'Sun-bleached planks and sand sails with rust stripes.', hull: '#a07e5a', sail: '#e7d3a6', trim: '#8a4a2a', mastDelta: -1, tiers: 1, castle: false, pattern: 'stripes', accent: '#b8683c' },
  midnight: { name: 'Midnight Admiral', description: 'Deep navy sails quartered in silver and a fortified stern.', hull: '#2e2a2a', sail: '#25344f', trim: '#b9c2c9', mastDelta: 1, tiers: 3, castle: true, pattern: 'quarters', accent: '#9aa7b3' },
  ember: { name: 'Ember Phoenix', description: 'Charred hull, flame-orange sails and a black chevron.', hull: '#2a201c', sail: '#e2622c', trim: '#f0b23c', mastDelta: 0, tiers: 2, castle: true, pattern: 'chevron', accent: '#2a1d18' },
  // ── Blender models (ship-models.ts). These colours drive the lobby swatch and the procedural fallback hull shown
  //    while the model loads (or if it fails to load); the model itself is tinted by SHIP_MODELS[id].tints.
  classic_galleon: { name: 'Classic Galleon', description: 'Hand-built galleon: honey oak, gilded trim and skull-marked sails.', hull: '#6e4a2c', sail: '#ece2c6', trim: '#c9a25a', mastDelta: 0, tiers: 3, castle: true },
  crimson_raider: { name: 'Crimson Raider', description: 'Hand-built raider: dark timber, blood-red canvas and loose-rigged sails.', hull: '#3e2620', sail: '#a8352b', trim: '#c2a875', mastDelta: 0, tiers: 2, castle: true },
  emerald_viper: { name: 'Emerald Viper', description: 'Hand-built sloop-of-war: lean walnut hull with emerald sails.', hull: '#5a3d2a', sail: '#4a9a6e', trim: '#2f5e46', mastDelta: -1, tiers: 3, castle: true },
  phantom_wraith: { name: 'Phantom Wraith', description: 'Hand-built ghost ship: bleached grey timber, pale sails and green lanterns.', hull: '#4d524d', sail: '#c9d6cc', trim: '#65a08f', mastDelta: 0, tiers: 2, castle: true },
  royal_sovereign: { name: 'Royal Sovereign', description: 'Hand-built flagship: four masts, royal-blue bands and gold trim.', hull: '#5a3a24', sail: '#f2ead2', trim: '#254a8a', mastDelta: 1, tiers: 3, castle: true },
  // ── Downloaded models (ship-models.ts): textured hulls with their own sails.
  pirate_galleon: { name: 'Blackwater Galleon', description: 'A weathered pirate galleon: tarred planks, patched tan canvas and a lantern at the stern.', hull: '#4a3324', sail: '#d8c8a0', trim: '#8a6a3a', mastDelta: 0, tiers: 3, castle: true },
  black_corsair: { name: 'Black Corsair', description: 'A lean black raider under dark sails. Seen at dusk, gone by morning.', hull: '#26211f', sail: '#3a3634', trim: '#9a2a22', mastDelta: 0, tiers: 2, castle: true },
  pinnace: { name: 'Rover\'s Pinnace', description: 'A tall-masted pinnace with a carved stern gallery and cream sails.', hull: '#6a4a2e', sail: '#e8dcc0', trim: '#b8923e', mastDelta: 1, tiers: 3, castle: true },
} as const satisfies Record<string, ShipDesign>;
export type ShipDesignId = keyof typeof SHIP_DESIGNS;
export const SHIP_DESIGN_IDS = Object.keys(SHIP_DESIGNS) as ShipDesignId[];
export function isShipDesign(value: unknown): value is ShipDesignId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(SHIP_DESIGNS, value);
}
/** A design's style with the optional pattern fields typed (the `as const` table narrows them away on plain designs). */
export function shipDesign(id: ShipDesignId): ShipDesign {
  return SHIP_DESIGNS[id] as ShipDesign;
}

/** The designs the sea's own ships sail under (pirates, patrols and other NPC captains): the downloaded hulls. */
export const NPC_SHIP_DESIGNS: readonly ShipDesignId[] = ['pirate_galleon', 'black_corsair', 'pinnace'];
/** An NPC ship's design, stable for its id. */
export function npcShipDesign(id: string): ShipDesignId {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  return NPC_SHIP_DESIGNS[(h >>> 0) % NPC_SHIP_DESIGNS.length];
}

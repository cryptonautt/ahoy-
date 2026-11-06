// Cosmetic ship designs. Hull dimensions, guns and sailing stats come from the selected class.
export const SHIP_DESIGNS = {
  classic: { name: 'Ivory Voyager', description: 'Natural oak, ivory canvas and dark navy trim.', hull: '#795132', sail: '#eee4c9', trim: '#26384c', mastDelta: 0, tiers: 2, castle: true },
  corsair: { name: 'Crimson Corsair', description: 'Dark timber, red sails and a compact raider rig.', hull: '#422c26', sail: '#a83e32', trim: '#c79d50', mastDelta: -1, tiers: 1, castle: false },
  royal: { name: 'Royal Mariner', description: 'Cream sails, blue hull bands and a raised stern gallery.', hull: '#68452c', sail: '#f2e7c8', trim: '#254a71', mastDelta: 0, tiers: 3, castle: true },
  blackpearl: { name: 'Night Raven', description: 'Charcoal canvas, weathered dark oak and a tall rig.', hull: '#302a27', sail: '#363c42', trim: '#786a4c', mastDelta: 1, tiers: 2, castle: true },
  emerald: { name: 'Emerald Trader', description: 'Warm walnut, green trim and broad cream sails.', hull: '#725039', sail: '#e2d8b8', trim: '#305a48', mastDelta: -1, tiers: 1, castle: true },
  suncrest: { name: 'Golden Suncrest', description: 'Honey oak, golden trim and a layered sail plan.', hull: '#967044', sail: '#f5deb0', trim: '#b68b36', mastDelta: 1, tiers: 3, castle: true },
  frost: { name: 'Silver Albatross', description: 'Pale canvas, silver-blue trim and a lean open deck.', hull: '#66564c', sail: '#dce7e9', trim: '#658995', mastDelta: 0, tiers: 2, castle: false },
  storm: { name: 'Storm Warden', description: 'Slate sails, iron-colored bands and a fortified stern.', hull: '#493d32', sail: '#667887', trim: '#343b43', mastDelta: 1, tiers: 2, castle: true },
} as const;
export type ShipDesignId = keyof typeof SHIP_DESIGNS;
export const SHIP_DESIGN_IDS = Object.keys(SHIP_DESIGNS) as ShipDesignId[];
export function isShipDesign(value: unknown): value is ShipDesignId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(SHIP_DESIGNS, value);
}

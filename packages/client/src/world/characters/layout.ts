// Station layout helpers for whoever places characters (deck crew, lobby): where the kit's poses put hands & props,
// so ship fittings (helm wheel, guns, rails) can be lined up with the figure. All values in character-root space
// (feet at y = 0, facing +Z, meters).
export { HELM_WHEEL } from './poses';
export { ROD_TIP } from './props';
/** Distance from a figure's feet to the bulwark/rail it works at (repair, fishing, bail, cannons face +Z). */
export const RAIL_REACH = 0.55;
/** Horizontal clearance radius a standing figure needs (for spacing station anchors). */
export const FIGURE_RADIUS = 0.45;

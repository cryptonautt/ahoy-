// Camera states (docs/CAMERA-STATES.md, from the "AHOY Camera State Specification"): three views the player cycles
// with C (touch: VIEW). Each state fixes a field of view, a camera offset (Z behind, Y above the focus) and a damping
// time. The spec's offsets are authored in "units": on the ship views one unit scales with the hull (shipUnit) so the
// camera stays outside every hull from the 10 m Light Skiff to the 38 m Sovereign; on deck one unit is one metre
// behind/above the player's character.

export type CameraState = 'overview' | 'gameplay' | 'deck';

export interface CameraStateSpec {
  label: string;
  /** Vertical field of view (degrees). */
  fov: number;
  /** Offset from the focus: z < 0 is behind, y > 0 above (spec units). */
  offset: { z: number; y: number };
  /** Damping time constant (s): how long the camera takes to cover ~63 % of the way to where it should be. */
  damping: number;
}

export const CAMERA_STATES: Record<CameraState, CameraStateSpec> = {
  // Zoomed-out overview: FOV 75–85°, Z −8 / Y +4, high damping (smooth, gradual).
  overview: { label: 'Overview', fov: 80, offset: { z: -8, y: 4 }, damping: 0.6 },
  // Zoomed-in gameplay: FOV 60°, Z −4 / Y +2, moderate damping.
  gameplay: { label: 'Close', fov: 60, offset: { z: -4, y: 2 }, damping: 0.3 },
  // On-deck detailed view: FOV 50–55°, Z −2.5 / Y +1.5, 0.1 s damping (follows deck activity).
  deck: { label: 'On deck', fov: 52, offset: { z: -2.5, y: 1.5 }, damping: 0.1 },
};

export const CAMERA_STATE_ORDER: readonly CameraState[] = ['overview', 'gameplay', 'deck'];

/** Next state in the C-key cycle; `deckAvailable` false skips the on-deck view (swimming, no ship). */
export function nextCameraState(s: CameraState, deckAvailable: boolean): CameraState {
  const order = CAMERA_STATE_ORDER.filter(c => c !== 'deck' || deckAvailable);
  const i = order.indexOf(s);
  return order[(i + 1) % order.length] ?? 'overview';
}

/** Metres per spec unit for the ship views: 5 m on a 10 m skiff, ~13.4 m on a 38 m Sovereign. */
export function shipUnit(length: number): number { return 2 + 0.3 * Math.max(8, length); }

/** Ship-view boom for a state: distance from the focus and pitch (rad, above the horizon). */
export function shipBoom(state: Exclude<CameraState, 'deck'>, length: number): { dist: number; pitch: number } {
  const o = CAMERA_STATES[state].offset, u = shipUnit(length);
  return { dist: Math.hypot(o.z, o.y) * u, pitch: Math.atan2(o.y, -o.z) };
}

/** Deck-view boom: 2.5 m behind and 1.5 m above the character's eye pivot → spring-arm length and look-down pitch. */
export function deckBoom(): { boom: number; pitch: number } {
  const o = CAMERA_STATES.deck.offset;
  return { boom: Math.hypot(o.z, o.y), pitch: Math.atan2(o.y, -o.z) };
}

/** Exponential smoothing factor for a damping time constant (frame-rate independent). */
export function damp(dt: number, tau: number): number { return tau <= 0 ? 1 : 1 - Math.exp(-dt / tau); }

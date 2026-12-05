// New wire messages for the sea-to-land flow (spec §6.3). Kept out of protocol.ts to avoid merge conflicts: ahoy-2c wires
// `LandC2S` into the ClientMessage union and the session parser at integration. Server validation lives in
// packages/server/src/world/land.ts; failures answer with the usual `error` event carrying a human reason string.

export type LandC2S =
  /** Step off your ship onto the nearest valid landing (pier berth when moored, else a safe shore / shallows spot). */
  | { t: 'disembark' }
  /** Climb back aboard your own ship from shore or the pier (must be within LAND.reboardReach of the hull). */
  | { t: 'reboard' }
  /** Hold to run while on foot (walk speed otherwise). Sent on change only. */
  | { t: 'sprint'; on: boolean };

export const LAND_C2S_TYPES = ['disembark', 'reboard', 'sprint'] as const;

/** Parse untrusted JSON into a LandC2S message, or null. Mirrors the style of session.ts parsing. */
export function parseLandMessage(data: unknown): LandC2S | null {
  if (typeof data !== 'object' || data === null) return null;
  const d = data as Record<string, unknown>;
  switch (d.t) {
    case 'disembark': return { t: 'disembark' };
    case 'reboard': return { t: 'reboard' };
    case 'sprint': return typeof d.on === 'boolean' ? { t: 'sprint', on: d.on } : null;
    default: return null;
  }
}

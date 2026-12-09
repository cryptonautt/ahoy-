// The player's own "voyage day". The world sky is one shared real-time clock (atmosphere.ts) that nobody can skip, so a
// player's day is: the shared day number + the days they have rested through. Both parts are saved (rest days live in
// LandProgress.flags as `rest:<n>`; the shared part is derived from the server clock), so timers survive a reload.
import { ATMOSPHERE_EPOCH_MS, DAY_LENGTH_MS } from '../atmosphere.js';

export const REST_PREFIX = 'rest:', READY_PREFIX = 'readyday:';
const num = (flags: readonly string[], prefix: string): number | undefined => {
  const f = flags.find(x => x.startsWith(prefix));
  const n = f === undefined ? NaN : Number(f.slice(prefix.length));
  return Number.isInteger(n) ? n : undefined;
};
const swap = (flags: readonly string[], prefix: string, value: number | undefined): string[] =>
  [...flags.filter(f => !f.startsWith(prefix)), ...(value === undefined ? [] : [prefix + value])];

export const naturalDay = (ms: number): number => Math.floor((ms - ATMOSPHERE_EPOCH_MS) / DAY_LENGTH_MS);
export const restDays = (flags: readonly string[]): number => Math.max(0, num(flags, REST_PREFIX) ?? 0);
/** The player's current voyage day. */
export const voyageDay = (flags: readonly string[], ms: number): number => naturalDay(ms) + restDays(flags);
export const withRest = (flags: readonly string[], days: number): string[] => swap(flags, REST_PREFIX, restDays(flags) + Math.max(0, Math.floor(days)));
export const readyDay = (flags: readonly string[]): number | undefined => num(flags, READY_PREFIX);
export const withReadyDay = (flags: readonly string[], day: number | undefined): string[] => swap(flags, READY_PREFIX, day);
/** Is a pending timer due? */
export const timerDue = (flags: readonly string[], ms: number): boolean => { const r = readyDay(flags); return r !== undefined && voyageDay(flags, ms) >= r; };

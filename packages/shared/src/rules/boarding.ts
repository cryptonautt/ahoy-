/** Pure phase-2 state machine: aboard -> swimming -> climbing -> boarding ->
 * swimming -> returned. The host supplies authoritative ship positions and hit
 * damage, never client-claimed results. Loot stays on the boarder until returned;
 * death returns dropped cargo for the host to spawn (no automatic banking).
 * Baseline: 30 HP, 5 m/s swim (the host may boost a step via speedMult, e.g. when closing on an enemy hull), 0.25 HP/s exposure (sharks, rules/shark.ts, are the real time limit), 2m hull reach, 3s climb,
 * 5 cargo units at 1 unit/s. Structural damage is temporary impairment too:
 * all effects expire, can be cleared in 3 defender-seconds, and never stack.
 * Tide Reavers climb/steal 25% faster; Stormcallers sabotage strength/duration
 * +25%. No randomness is needed. Timers use seconds, cargo remains integral. */
import { SHIP_CLASSES } from '../balance.js';
import { emptyCargo, type Cargo, type CargoKind, type FactionId, type FireSide, type ShipPrivate, type ShipPublic, type Vec2 } from '../types.js';
import { cargoUsed, pointInHull } from './index.js';

export const BOARDING = {
  captureSec: 12, maxHp: 30, swimSpeed: 5, exposureDamagePerSec: 0.25, reach: 2, climbSec: 3,
  carryCapacity: 5, stealPerSec: 1, damageSec: 4, plantSec: 5, inspectSec: 1,
  effectSec: 20, clearSec: 3, slowStrength: 0.25, floodPerSec: 0.01,
  reaverRate: 1.25, stormStrength: 1.25, stormDuration: 1.25,
} as const;
export type SabotageKind = 'mast' | 'cannons' | 'helm' | 'slow' | 'disable_battery' | 'flood';
export interface SabotageEffect {
  id: string; shipId: string; kind: SabotageKind; side?: FireSide;
  strength: number; remainingSec: number; clearRemainingSec: number;
}
export type BoardingAction = { kind: 'steal'; cargo: CargoKind }
  | { kind: 'inspect' }
  | { kind: 'capture' }
  | { kind: 'damage'; component: 'mast' | 'cannons' | 'helm' }
  | { kind: 'plant'; effect: 'slow' | 'flood' }
  | { kind: 'plant'; effect: 'disable_battery'; side: FireSide };
export interface BoarderState extends Vec2 {
  playerId: string; faction: FactionId; homeShipId: string;
  phase: 'aboard' | 'swimming' | 'climbing' | 'boarding' | 'returned' | 'dead';
  hp: number; carried: Cargo; targetShipId: string | null;
  climbRemainingSec: number; actionKey: string | null; actionProgressSec: number;
}
export interface BoardingTarget { ship: ShipPublic; cargo: Cargo; hunger: ShipPrivate['hunger'] }
export type BoarderCommand = { kind: 'jump' } | { kind: 'swim'; direction: Vec2; speedMult?: number }
  | { kind: 'climb' } | { kind: 'wait' } | { kind: 'return' };
function nonnegative(value: number, label: string) {
  if (!Number.isFinite(value) || value < 0) throw new RangeError(`${label} must be finite and nonnegative`);
}
function copy(s: BoarderState): BoarderState { return { ...s, carried: { ...s.carried } }; }
function resetAction(s: BoarderState) { s.actionKey = null; s.actionProgressSec = 0; }
export function createBoarder(playerId: string, faction: FactionId, homeShipId: string, position: Vec2): BoarderState {
  return { ...position, playerId, faction, homeShipId, phase: 'aboard', hp: BOARDING.maxHp, carried: emptyCargo(), targetShipId: null, climbRemainingSec: 0, actionKey: null, actionProgressSec: 0 };
}
/** Expanded elliptical hull approximates a climb reach margin on both axes. */
export function withinBoardingReach(position: Vec2, ship: ShipPublic): boolean {
  const stats = SHIP_CLASSES[ship.shipClass];
  return !ship.sinking && pointInHull(position.x, position.z, ship.x, ship.z, ship.heading, stats.length + 2 * BOARDING.reach, stats.beam + 2 * BOARDING.reach);
}
function enemy(s: BoarderState, ship?: ShipPublic): ship is ShipPublic {
  return !!ship && ship.id !== s.homeShipId && ship.faction !== s.faction && !ship.sinking;
}
/** Commands describe one step. Supplying the current target every tick is required
 * during climbing/boarding; disappearance/sinking interrupts and drops to water.
 * Return transfers cargo exactly once, only within reach of the original ship. */
export function stepBoarder(state: BoarderState, dt: number, command: BoarderCommand, context: { target?: ShipPublic; home?: ShipPublic; incomingDamage?: number; /** Standing on dry land: no exposure damage. */ ashore?: boolean } = {}) {
  nonnegative(dt, 'dt'); nonnegative(context.incomingDamage ?? 0, 'incomingDamage');
  const s = copy(state); let returnedCargo = emptyCargo(), droppedCargo = emptyCargo();
  if (s.phase === 'dead' || s.phase === 'returned') return { state: s, returnedCargo, droppedCargo };
  if (command.kind === 'jump' && (s.phase === 'aboard' || s.phase === 'boarding' || s.phase === 'climbing')) {
    s.phase = 'swimming'; s.targetShipId = null; s.climbRemainingSec = 0; resetAction(s);
  }
  if (s.phase === 'aboard') return { state: s, returnedCargo, droppedCargo };
  if ((s.phase === 'climbing' || s.phase === 'boarding') && (!enemy(s, context.target) || context.target.id !== s.targetShipId)) {
    s.phase = 'swimming'; s.targetShipId = null; s.climbRemainingSec = 0; resetAction(s);
  }
  const inWater = s.phase === 'swimming' || s.phase === 'climbing';
  s.hp = Math.max(0, s.hp - (context.incomingDamage ?? 0) - (inWater && !context.ashore ? dt * BOARDING.exposureDamagePerSec : 0));
  if (s.hp <= 0) {
    s.phase = 'dead'; droppedCargo = { ...s.carried }; s.carried = emptyCargo(); s.targetShipId = null; resetAction(s);
    return { state: s, returnedCargo, droppedCargo };
  }
  if (command.kind === 'swim' && s.phase === 'swimming') {
    const { x, z } = command.direction;
    if (!Number.isFinite(x) || !Number.isFinite(z)) throw new RangeError('Swim direction must be finite');
    const mult = command.speedMult !== undefined && Number.isFinite(command.speedMult) && command.speedMult > 0 ? command.speedMult : 1;
    const length = Math.hypot(x, z), scale = BOARDING.swimSpeed * mult * dt / Math.max(1, length);
    s.x += x * scale; s.z += z * scale;
  }
  if (command.kind === 'return' && s.phase === 'swimming' && context.home?.id === s.homeShipId && context.home.faction === s.faction && withinBoardingReach(s, context.home)) {
    returnedCargo = { ...s.carried }; s.carried = emptyCargo(); s.phase = 'returned';
    return { state: s, returnedCargo, droppedCargo };
  }
  if (command.kind === 'climb' && s.phase === 'swimming' && enemy(s, context.target) && withinBoardingReach(s, context.target)) {
    s.phase = 'climbing'; s.targetShipId = context.target.id;
    s.climbRemainingSec = BOARDING.climbSec / (s.faction === 'tide_reavers' ? BOARDING.reaverRate : 1);
    // Climb starts at the end of this step; do not count the swim step twice.
  } else if (s.phase === 'climbing' && context.target) {
    if (!withinBoardingReach(s, context.target)) {
      s.phase = 'swimming'; s.targetShipId = null; s.climbRemainingSec = 0;
    } else {
      s.climbRemainingSec = Math.max(0, s.climbRemainingSec - dt);
      if (s.climbRemainingSec === 0) s.phase = 'boarding';
    }
  }
  if (s.phase === 'boarding' && context.target) { s.x = context.target.x; s.z = context.target.z; }
  return { state: s, returnedCargo, droppedCargo };
}
export interface BoardingActionResult {
  state: BoarderState; cargo: Cargo; effects: SabotageEffect[]; completed: boolean;
  inspection: { hunger: number; hullHealth: number; maxHullHealth: number } | null;
}
/** Advance a held action; changing action resets progress. Interrupt with null.
 * One sabotage/inspection completion per call, with excess time discarded.
 * Stealing accumulates fractional work but transfers only whole cargo units. */
export function applyBoardingAction(state: BoarderState, target: BoardingTarget, action: BoardingAction | null, dt: number, effects: readonly SabotageEffect[] = []): BoardingActionResult {
  nonnegative(dt, 'dt');
  const s = copy(state), cargo = { ...target.cargo };
  const result: BoardingActionResult = { state: s, cargo, effects: effects.map(e => ({ ...e })), completed: false, inspection: null };
  if (!action || s.phase !== 'boarding' || s.hp <= 0 || !enemy(s, target.ship) || s.targetShipId !== target.ship.id) { resetAction(s); return result; }
  if (action.kind === 'capture' && !effects.some(e => e.shipId === target.ship.id && e.kind === 'helm' && e.remainingSec > 0 && e.clearRemainingSec > 0)) { resetAction(s); return result; }
  const key = JSON.stringify(action);
  if (s.actionKey !== key) { resetAction(s); s.actionKey = key; }
  s.actionProgressSec += dt;
  if (action.kind === 'steal') {
    const rate = BOARDING.stealPerSec * (s.faction === 'tide_reavers' ? BOARDING.reaverRate : 1);
    const work = Math.floor(s.actionProgressSec * rate + 1e-9);
    const taken = Math.max(0, Math.min(work, cargo[action.cargo], BOARDING.carryCapacity - cargoUsed(s.carried)));
    cargo[action.cargo] -= taken; s.carried[action.cargo] += taken;
    s.actionProgressSec = (s.actionProgressSec * rate - work) / rate;
    result.completed = taken > 0;
    return result;
  }
  const required = action.kind === 'capture' ? BOARDING.captureSec : action.kind === 'inspect' ? BOARDING.inspectSec : action.kind === 'damage' ? BOARDING.damageSec : BOARDING.plantSec;
  if (s.actionProgressSec < required) return result;
  resetAction(s); result.completed = true;
  if (action.kind === 'capture') return result;
  if (action.kind === 'inspect') {
    result.inspection = { hunger: target.hunger, hullHealth: target.ship.hullHealth, maxHullHealth: target.ship.maxHullHealth };
    return result;
  }
  const kind = action.kind === 'damage' ? action.component : action.effect;
  const side = action.kind === 'plant' && action.effect === 'disable_battery' ? action.side : undefined;
  const id = `${target.ship.id}:${kind}:${side ?? 'all'}`;
  const storm = s.faction === 'stormcallers';
  const strength = (kind === 'flood' ? BOARDING.floodPerSec : kind === 'disable_battery' ? 1 : BOARDING.slowStrength) * (storm && kind !== 'disable_battery' ? BOARDING.stormStrength : 1);
  const previous = result.effects.find(e => e.id === id);
  const effect: SabotageEffect = { id, shipId: target.ship.id, kind, side, strength, remainingSec: BOARDING.effectSec * (storm ? BOARDING.stormDuration : 1), clearRemainingSec: previous?.clearRemainingSec ?? BOARDING.clearSec };
  // Refreshing never erases defenders' accumulated clearing work.
  result.effects = result.effects.filter(e => e.id !== id).concat(effect);
  return result;
}
/** Each effect gets its explicitly assigned defenders; the host enforces that a
 * defender is assigned once. Clear work and natural expiration run concurrently.
 * Return exact added water for the elapsed active fraction, including expiry. */
export function stepSabotage(effects: readonly SabotageEffect[], dt: number, defenders: Readonly<Record<string, number>> = {}) {
  nonnegative(dt, 'dt');
  const next: SabotageEffect[] = [], floodByShip: Record<string, number> = {};
  for (const original of effects) {
    const workers = defenders[original.id] ?? 0; nonnegative(workers, 'defenders');
    const active = original.clearRemainingSec <= 0 ? 0 : Math.max(0, Math.min(dt, original.remainingSec, workers ? original.clearRemainingSec / workers : Infinity));
    if (original.kind === 'flood') floodByShip[original.shipId] = (floodByShip[original.shipId] ?? 0) + active * original.strength;
    const e = { ...original, remainingSec: Math.max(0, original.remainingSec - dt), clearRemainingSec: Math.max(0, original.clearRemainingSec - workers * dt) };
    if (e.remainingSec > 0 && e.clearRemainingSec > 0) next.push(e);
  }
  return { effects: next, floodByShip };
}
/** Strongest impairment wins across effects; speed/turn never drop below 50%.
 * Flood inflow is returned by stepSabotage, not applied to hull permanently.
 * Defenders can bail accumulated water using the existing flooding rules. */
export function effectiveModifiersFromSabotage(effects: readonly SabotageEffect[], shipId: string) {
  let speed = 1, turn = 1, reload = 1;
  const disabled = new Set<FireSide>();
  for (const e of effects) {
    if (e.shipId !== shipId || e.remainingSec <= 0 || e.clearRemainingSec <= 0) continue;
    if (e.kind === 'mast' || e.kind === 'slow') speed = Math.min(speed, Math.max(0.5, 1 - e.strength));
    if (e.kind === 'helm') turn = Math.min(turn, Math.max(0.5, 1 - e.strength));
    if (e.kind === 'cannons') reload = Math.max(reload, 1 + e.strength);
    if (e.kind === 'disable_battery' && e.side) disabled.add(e.side);
  }
  return { speed, turn, reload, disabledBatteries: (['port', 'starboard', 'bow'] as FireSide[]).filter(side => disabled.has(side)) };
}

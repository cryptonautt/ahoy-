// Single source of truth for *when a hit lands inside an attack*, shared by the server (resolves the hit at that
// instant) and the client (animation clips are scaled so the visible cut/thrust lands at that same instant).
// Spec §12.3: hitboxes and parry windows must match what players see.
import type { EnemyAttack } from './enemies.js';
import type { WeaponDef } from './weapons.js';

export type ClipPose = 'slash' | 'stab' | 'lunge' | 'shoot';
/** Phase (0..1) of each client clip at which the blade connects / the shot breaks. Mirrored by the keyframes in
 *  client characters/poses.ts (a client test pins them together). */
export const IMPACT_U: Readonly<Record<ClipPose, number>> = { slash: 0.4, stab: 0.34, lunge: 0.34, shoot: 0 };

export interface AttackTiming {
  pose: ClipPose;
  /** Whole clip length (s). */
  clipSec: number;
  /** Seconds from the start of the attack (or of the aim hold, for `delaySec`) until the hit resolves. */
  impactSec: number;
  /** Ranged enemies hold an aim pose this long before the shot clip starts (the shot has no mid-clip windup). */
  delaySec: number;
}

/** Player swing/shot. Dagger finishers lunge; clip speed follows the weapon's attack interval. */
export function weaponTiming(w: Pick<WeaponDef, 'kind' | 'family' | 'attackInterval' | 'recoverySec' | 'comboLength'>, comboIndex: number): AttackTiming {
  if (w.kind === 'ranged') { const clipSec = Math.max(0.35, w.attackInterval + w.recoverySec * 0.5); return { pose: 'shoot', clipSec, impactSec: 0, delaySec: 0 }; }
  const finisher = w.comboLength > 1 && comboIndex >= w.comboLength - 1;
  const pose: ClipPose = w.family === 'dagger' ? (finisher ? 'lunge' : 'stab') : w.family === 'fists' ? 'stab' : 'slash';
  const clipSec = w.family === 'dagger' || w.family === 'fists' ? Math.max(0.22, w.attackInterval * (finisher ? 1.6 : 1.1)) : Math.max(0.3, w.attackInterval * (finisher ? 1.25 : 1));
  return { pose, clipSec, impactSec: clipSec * IMPACT_U[pose], delaySec: 0 };
}

/** Enemy attack: the clip is stretched so its cut lands exactly at the server's strike (end of the wind-up). */
export function enemyTiming(a: Pick<EnemyAttack, 'kind' | 'windupSec' | 'activeSec' | 'damage'>): AttackTiming {
  if (a.kind === 'ranged') return { pose: 'shoot', clipSec: 0.5, impactSec: a.windupSec, delaySec: a.windupSec };
  const pose: ClipPose = a.kind === 'pounce' || a.kind === 'charge' ? 'lunge' : a.damage >= 20 ? 'slash' : 'stab';
  const clipSec = a.windupSec / IMPACT_U[pose];
  return { pose, clipSec, impactSec: a.windupSec, delaySec: 0 };
}

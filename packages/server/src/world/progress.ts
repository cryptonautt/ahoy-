// Progression port between the World (which knows nothing about profiles) and the Game (which owns them).
// The World buffers fractional XP / reputation here and flushes whole points through a GameplayBridge
// (installed by voyage.ts `bindGameplay(game)`). Awards made before a bridge is attached are kept until it is.
import type { GameEvent, SkillId } from '@ahoy/shared';

export interface GameplayBridge {
  /** Permanent cosmetic stored on the profile; not duplicated in voyage checkpoints. */
  look(playerId: string): number;
  /** Skill XP of a player (for skillBonus); null if unknown. Must be cheap — called per crew member per tick. */
  skills(playerId: string): Record<SkillId, number> | null;
  /** Add whole XP to the player's profile (rules/progression.ts awardXp); return any level-ups. Must NOT notify. */
  awardXp(playerId: string, skill: SkillId, amount: number): { skillLevel?: number; playerLevel?: number };
  /** Add (or remove, if negative) reputation. Must NOT notify. */
  addReputation(playerId: string, delta: number): void;
  /** Profile changed: persist + push `profile` to the client (game.profileChanged). */
  profileChanged(playerId: string): void;
  /** A swimmer reached an allied ship that is not their home ship and has a free slot: move their crew
   *  membership there (player.shipId) and tell the client (`voyage_start`). Crew lists are already updated. */
  transferCrew(playerId: string, toShipId: string): void;
}

export class ProgressLedger {
  /** playerId → skill → buffered (possibly fractional) XP. Transient; losing it on restart is harmless. */
  xp = new Map<string, Partial<Record<SkillId, number>>>();
  rep = new Map<string, number>();
  timer = 0;

  addXp(playerId: string | null | undefined, skill: SkillId, amount: number): void {
    if (!playerId || !(amount > 0)) return;
    let row = this.xp.get(playerId);
    if (!row) { row = {}; this.xp.set(playerId, row); }
    row[skill] = (row[skill] ?? 0) + amount;
  }

  addRep(playerId: string | null | undefined, delta: number): void {
    if (!playerId || !Number.isFinite(delta) || delta === 0) return;
    this.rep.set(playerId, (this.rep.get(playerId) ?? 0) + delta);
  }

  /** Flush whole XP / reputation points (all players, or one). Emits level_up events. */
  flush(bridge: GameplayBridge, emit: (e: GameEvent) => void, onlyPlayer?: string): void {
    const touched = new Set<string>();
    for (const [pid, row] of this.xp) {
      if (onlyPlayer && pid !== onlyPlayer) continue;
      for (const skill of Object.keys(row) as SkillId[]) {
        const whole = Math.floor((row[skill] ?? 0) + 1e-9);
        if (whole < 1) continue;
        row[skill] = (row[skill] ?? 0) - whole;
        const lv = bridge.awardXp(pid, skill, whole);
        touched.add(pid);
        if (lv.skillLevel) emit({ e: 'level_up', playerId: pid, skill, level: lv.skillLevel });
        if (lv.playerLevel) emit({ e: 'level_up', playerId: pid, skill: null, level: lv.playerLevel });
      }
      if (Object.values(row).every(v => !(v && v > 1e-9))) this.xp.delete(pid);
    }
    for (const [pid, amount] of this.rep) {
      if (onlyPlayer && pid !== onlyPlayer) continue;
      const whole = Math.trunc(amount);
      if (whole === 0) continue;
      bridge.addReputation(pid, whole);
      touched.add(pid);
      const rest = amount - whole;
      if (Math.abs(rest) < 1e-9) this.rep.delete(pid); else this.rep.set(pid, rest);
    }
    for (const pid of touched) bridge.profileChanged(pid);
  }
}

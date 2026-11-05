// Pure progression rules (GDD §10.3 skills, player level). Owner: lead.
import { PROGRESSION } from '../balance.js';
import { SKILL_IDS, type SkillId } from '../types.js';

/** Level for an XP total (level 1 at 0 XP). */
export function levelFromXp(xp: number, maxLevel: number = PROGRESSION.maxSkillLevel): number {
  if (!(xp > 0)) return 1;
  const lvl = Math.floor(Math.sqrt(xp / PROGRESSION.xpBase)) + 1;
  return Math.min(maxLevel, lvl);
}
/** XP required to reach `level`. */
export function xpForLevel(level: number): number {
  return level <= 1 ? 0 : PROGRESSION.xpBase * (level - 1) ** 2;
}
export function playerLevel(totalXp: number): number { return levelFromXp(totalXp, PROGRESSION.maxPlayerLevel); }
export function skillLevel(skills: Record<SkillId, number>, skill: SkillId): number { return levelFromXp(skills[skill] ?? 0); }
/** Multiplier for a skill's activity rate (1.0 at level 1). */
export function skillBonus(skills: Record<SkillId, number>, skill: SkillId): number {
  return 1 + PROGRESSION.bonusPerLevel * (skillLevel(skills, skill) - 1);
}
export function emptySkills(): Record<SkillId, number> {
  return Object.fromEntries(SKILL_IDS.map(s => [s, 0])) as Record<SkillId, number>;
}
/**
 * Award XP to a profile-like object in place. Returns level-ups that occurred
 * (skill level and/or player level) so the host can emit `level_up` events.
 */
export function awardXp(p: { xp: number; skills: Record<SkillId, number> }, skill: SkillId, amount: number): { skillLevel?: number; playerLevel?: number } {
  if (!(amount > 0)) return {};
  const beforeSkill = skillLevel(p.skills, skill), beforePlayer = playerLevel(p.xp);
  p.skills[skill] = (p.skills[skill] ?? 0) + amount;
  p.xp += amount;
  const out: { skillLevel?: number; playerLevel?: number } = {};
  const afterSkill = skillLevel(p.skills, skill), afterPlayer = playerLevel(p.xp);
  if (afterSkill > beforeSkill) out.skillLevel = afterSkill;
  if (afterPlayer > beforePlayer) out.playerLevel = afterPlayer;
  return out;
}

// v2 gameplay tunables owned by the server gameplay lane (Agent G) that are not (yet) in balance.ts.
// Every value here is a requested addition to balance.ts (suggested section: GAMEPLAY_TUNING) — see the G report.

export const GAMEPLAY = {
  // ── Swimmers (GDD §6.2)
  /** Horizontal hit radius of a swimmer for cannonballs (m). */
  swimmerHitRadius: 1.5,
  /** A ball must be below this height (m) to hit a swimmer (they are at the waterline). */
  swimmerHitHeight: 1.5,
  /** Cannonball damage to a swimmer = ball damage × this (BOARDING.maxHp is 30 → two direct hits kill). */
  swimmerDamageMult: 1.5,
  /** Seconds a dead swimmer waits before respawning aboard their home ship. */
  swimmerRespawnSec: 5,
  /** A jumper lands this far (m) beyond BOARDING.reach off the port side of the hull (just out of reach). */
  jumpClearance: 1,

  // ── NPC crew (GDD §12)
  /** Each NPC gunner (× NPC_CREW.efficiency) cuts reload time by this fraction... */
  npcGunnerReloadCut: 0.25,
  /** ...down to at most this multiplier of the base reload time. */
  npcGunnerMinReloadMult: 0.6,
  /** Default launch assignment order (cycled): a solo captain gets repairers & bailers first. Fishing is opt-in. */
  npcDefaultOrder: ['repair', 'bail', 'cannons'] as const,

  // ── Progression (GDD §10.3)
  /** Fractional XP is buffered and flushed to profiles in whole points this often (s). */
  xpFlushSec: 1,
  /** XP for clearing one sabotage effect completely (repair skill), split among human defenders by work. */
  repairXpPerSabotageCleared: 8,
  /** Extraction XP (PROGRESSION.xp.extraction) is booked to this skill. */
  extractionSkill: 'sailing' as const,

  // ── Inspection
  /** Seconds an inspection result stays in YouState.inspected. */
  inspectionTtlSec: 120,
};

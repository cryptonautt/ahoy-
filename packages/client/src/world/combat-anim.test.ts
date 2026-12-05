import { describe, expect, it } from 'vitest';
import { ENEMIES, WEAPONS, decodeAppearance, type HitEvent } from '@ahoy/shared';
import { addHitFeedback, attackClip, enemyAttackClip, enemyLook, newFx, propFor, reactionClip, reloadClip, showHealthBar, stancePose, stepFx, timeScale } from './combat-anim';

const hit = (o: Partial<HitEvent> = {}): HitEvent => ({ t: 'combat_hit', attackerId: 'a', targetId: 'b', targetKind: 'enemy', damage: 10, crit: false, blocked: false, parried: false, guardBroken: false, staggered: false, knockback: 0, killed: false, ...o });

describe('clips', () => {
  it('picks a clip per family and finishers escalate', () => {
    expect(attackClip(WEAPONS.cutlass_t1, 0).pose).toBe('slash');
    expect(attackClip(WEAPONS.dagger_t1, 0).pose).toBe('stab');
    expect(attackClip(WEAPONS.dagger_t1, 2).pose).toBe('lunge');
    expect(attackClip(WEAPONS.deagle_t1, 0).pose).toBe('shoot');
    expect(reloadClip(WEAPONS.deagle_t2).sec).toBeCloseTo(2.4);
    expect(propFor(WEAPONS.deagle_t1)).toBe('pistol'); expect(propFor(WEAPONS.dagger_t3)).toBe('dagger');
  });
  it('faster weapons animate faster, all clips are playable lengths', () => {
    expect(attackClip(WEAPONS.dagger_t4, 0).sec).toBeLessThan(attackClip(WEAPONS.cutlass_t4, 0).sec);
    for (const w of Object.values(WEAPONS)) { const c = attackClip(w, 0); expect(c.sec).toBeGreaterThanOrEqual(0.22); expect(c.sec).toBeLessThan(1.5); }
  });
  it('enemy clips land their cut at the server strike (windup), ranged aim first', () => {
    const impact: Record<string, number> = { slash: 0.4, stab: 0.34, lunge: 0.34, shoot: 0 };
    for (const e of Object.values(ENEMIES)) for (const a of e.attacks) {
      const c = enemyAttackClip(a);
      expect((c.delay ?? 0) + c.sec * impact[c.pose], `${e.id}.${a.id}`).toBeCloseTo(a.windupSec, 1);
    }
    expect(enemyAttackClip(ENEMIES.brute.attacks[0]).pose).toBe('slash');
    expect(enemyAttackClip(ENEMIES.beast.attacks[1]).pose).toBe('lunge');
    expect(enemyAttackClip(ENEMIES.ranged.attacks[0])).toMatchObject({ pose: 'shoot', lead: 'aim', delay: ENEMIES.ranged.attacks[0].windupSec });
  });
  it('reactions: kill > parry > stagger > block > none; guard only for guard weapons', () => {
    expect(reactionClip(hit({ killed: true, staggered: true }))).toMatchObject({ pose: 'fall', hold: true });
    expect(reactionClip(hit({ parried: true, blocked: true }))?.pose).toBe('parry');
    expect(reactionClip(hit({ staggered: true }))?.pose).toBe('stagger');
    expect(reactionClip(hit({ guardBroken: true }))?.pose).toBe('stagger');
    expect(reactionClip(hit({ blocked: true }))?.pose).toBe('parry');
    expect(reactionClip(hit())).toBeNull();
    expect(stancePose(WEAPONS.cutlass_t1, true)).toBe('guard'); expect(stancePose(WEAPONS.dagger_t1, true)).toBeNull(); expect(stancePose(WEAPONS.cutlass_t1, false)).toBeNull();
  });
});

describe('enemy looks', () => {
  it('are deterministic, valid and follow the kit', () => {
    for (const e of Object.values(ENEMIES)) {
      const a = enemyLook('e1', e.kit), b = enemyLook('e1', e.kit);
      expect(a).toBe(b); const d = decodeAppearance(a); expect(d.build).toBe(e.kit.build); expect(d.eyepatch).toBe(e.kit.mask ? 1 : 0);
    }
    expect(enemyLook('e1', ENEMIES.raider.kit)).not.toBe(enemyLook('e2', ENEMIES.raider.kit));
  });
});

describe('hit feedback', () => {
  it('shows damage numbers, crits, blocks and parries; shakes harder when the player is hurt', () => {
    const fx = newFx();
    addHitFeedback(fx, hit({ damage: 12.4 }), { x: 0, z: 0 }, true, false);
    addHitFeedback(fx, hit({ damage: 30, crit: true }), { x: 0, z: 0 }, true, false);
    addHitFeedback(fx, hit({ blocked: true, damage: 0 }), { x: 0, z: 0 }, false, true);
    addHitFeedback(fx, hit({ parried: true, damage: 0 }), { x: 0, z: 0 }, false, true);
    expect(fx.texts.map((t) => t.text)).toEqual(['12', '30', 'BLOCK', 'PARRY']);
    expect(fx.texts[1].kind).toBe('crit');
    expect(fx.hitStop).toBeGreaterThan(0.05);
    const hurt = newFx(); addHitFeedback(hurt, hit({ damage: 9, targetKind: 'player' }), { x: 0, z: 0 }, false, true);
    expect(hurt.shake).toBeGreaterThan(0.3); expect(hurt.texts[0].kind).toBe('hurt');
  });
  it('decays, expires, caps the pile, and hit-stop slows time briefly', () => {
    const fx = newFx(); for (let i = 0; i < 40; i++) addHitFeedback(fx, hit({ damage: 5 }), { x: 0, z: 0 }, true, false);
    expect(fx.texts.length).toBeLessThanOrEqual(24); expect(timeScale(fx)).toBeLessThan(0.5);
    stepFx(fx, 0.2); expect(timeScale(fx)).toBe(1); stepFx(fx, 2); expect(fx.texts).toHaveLength(0); expect(fx.shake).toBe(0); expect(fx.flash.size).toBe(0);
  });
  it('health bars only for hurt or engaged enemies', () => {
    const v = { id: 'x', archetype: 'raider', x: 0, z: 0, heading: 0, hp: 60, maxHp: 60, state: 'idle' } as const;
    expect(showHealthBar(v)).toBe(false); expect(showHealthBar({ ...v, hp: 30 })).toBe(true);
    expect(showHealthBar({ ...v, state: 'attack' })).toBe(true); expect(showHealthBar({ ...v, state: 'dead' })).toBe(false);
  });
});

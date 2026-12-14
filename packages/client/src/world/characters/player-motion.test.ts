import { describe, expect, it } from 'vitest';
import { CLIPS } from './clip-data';
import { createCharacter } from './index';
import { IDLE_CALM_SEC, IDLE_FADE_SEC, JUMP_AIR, POSES, POSE_LOOP, PoseState, drawFrame, drawKindOf, idlePlan, jumpArc, type PoseCtx } from './poses';
import { BUILD_DIMS, Y } from './rig';

const ctx = (over: Partial<PoseCtx> = {}, v: 0 | 1 | 2 = 1): PoseCtx => ({ d: BUILD_DIMS[v], variant: v, role: 'crew', T: 0, unarmedIdle: true, mocap: true, ...over });
const at = (pose: keyof typeof POSES, over: Partial<PoseCtx> = {}, v: 0 | 1 | 2 = 1) => { const P = new PoseState(); POSES[pose](P, ctx(over, v)); return P; };
const mk = () => createCharacter({ look: 7, role: 'crew', owner: 'npc', quality: 'high', unarmedIdle: true, mocap: true });

describe('standing idle: calm, then the fidget', () => {
  it('starts calm, fidgets after IDLE_CALM_SEC, fades in and out, then repeats', () => {
    expect(idlePlan(0).fidget).toBe(0);
    expect(idlePlan(IDLE_CALM_SEC - IDLE_FADE_SEC - 0.1).fidget).toBe(0);
    expect(idlePlan(IDLE_CALM_SEC - IDLE_FADE_SEC / 2).fidget).toBeGreaterThan(0);
    expect(idlePlan(IDLE_CALM_SEC - IDLE_FADE_SEC / 2).fidget).toBeLessThan(1);
    expect(idlePlan(IDLE_CALM_SEC + 3).fidget).toBe(1);
    expect(idlePlan(IDLE_CALM_SEC + 3).fidgetT).toBeCloseTo(3, 6);
    const cycle = IDLE_CALM_SEC + CLIPS.idle.duration;
    expect(idlePlan(cycle - 0.01).fidget).toBeLessThan(0.05);
    expect(idlePlan(cycle + 1).fidget).toBe(0);
    for (let t = 0; t < cycle * 2; t += 0.1) { const p = idlePlan(t); expect(p.fidget).toBeGreaterThanOrEqual(0); expect(p.fidget).toBeLessThanOrEqual(1); }
  });
  it('the fade never jumps: the idle pose moves smoothly through the whole cycle', () => {
    const cycle = IDLE_CALM_SEC + CLIPS.idle.duration, step = 0.05;
    let prev = at('idle', { idleFor: 0 }), worst = 0;
    for (let t = step; t < cycle * 1.5; t += step) {
      const P = at('idle', { idleFor: t });
      worst = Math.max(worst, P.hipsPos.distanceTo(prev.hipsPos), P.armL.target.distanceTo(prev.armL.target), P.armR.target.distanceTo(prev.armR.target), P.legL.target.distanceTo(prev.legL.target));
      prev = P;
    }
    expect(worst).toBeLessThan(0.09);
  });
  it('the fidget moves the hands far more than the calm stand', () => {
    const range = (from: number, to: number) => { let lo = Infinity, hi = -Infinity; for (let t = from; t < to; t += 0.1) { const y = at('idle', { idleFor: t }).armR.target.y; lo = Math.min(lo, y); hi = Math.max(hi, y); } return hi - lo; };
    expect(range(IDLE_CALM_SEC + 1, IDLE_CALM_SEC + 10)).toBeGreaterThan(range(0, IDLE_CALM_SEC - 2) * 2);
  });
  it('a figure counts the time it stands still, and moving resets it', () => {
    const c = mk(), cx = (c as unknown as { ctx: PoseCtx }).ctx;
    for (let i = 0; i < 100; i++) c.update(0.1, i * 0.1);
    expect(cx.idleFor).toBeCloseTo(10, 0);
    c.setPose('walk'); c.update(0.1, 10.1);
    expect(cx.idleFor).toBe(0);
  });
});

describe('drawing and putting away a weapon', () => {
  it('swords and guns have a captured motion, daggers do not', () => {
    expect(drawKindOf('cutlass')).toBe('sword'); expect(drawKindOf('rustySword')).toBe('sword');
    expect(drawKindOf('pistol')).toBe('gun'); expect(drawKindOf('rifle')).toBe('gun');
    expect(drawKindOf('dagger')).toBeNull(); expect(drawKindOf(undefined)).toBeNull();
  });
  it('the weapon leaves the sheath when the hand reaches it and is in the hand by the end of the draw', () => {
    for (const kind of ['sword', 'gun'] as const) {
      expect(drawFrame(kind, 'draw', 0).inHand).toBe(0);
      expect(drawFrame(kind, 'draw', 1).inHand).toBe(1);
      expect(drawFrame(kind, 'sheathe', 0).inHand).toBe(1);
      expect(drawFrame(kind, 'sheathe', 1).inHand).toBe(0);
      for (const pose of ['draw', 'sheathe'] as const) {
        let prev = drawFrame(kind, pose, 0).inHand;
        for (let i = 1; i <= 40; i++) { const k = drawFrame(kind, pose, i / 40).inHand; expect(pose === 'draw' ? k >= prev - 1e-9 : k <= prev + 1e-9).toBe(true); prev = k; }
      }
    }
  });
  it('drawing plays the sheathing clip backwards, so the hand is at the hip when the weapon leaves', () => {
    const c = CLIPS.sheatheSword, d = drawFrame('sword', 'draw', 0.24), s = drawFrame('sword', 'sheathe', 0.76);
    expect(d.t).toBeCloseTo(c.impact!, 1); expect(s.t).toBeCloseTo(c.impact!, 1);
  });
  it('the poses are finite on every build and put the carried weapon in the right hand', () => {
    for (const pose of ['draw', 'sheathe'] as const) for (const weapon of ['cutlass', 'pistol'] as const) for (const v of [0, 1, 2] as const) for (let i = 0; i <= 20; i++) {
      const P = at(pose, { T: (i / 20) * POSE_LOOP[pose], weapon }, v);
      expect(P.propR).toBe(weapon);
      const vals = [...P.hipsPos.toArray(), ...P.propDir.toArray()]; for (const [a] of P.arms) vals.push(...a.target.toArray()); for (const [l] of P.legs) vals.push(...l.target.toArray());
      expect(vals.every(Number.isFinite), `${pose} ${weapon} v${v} i${i}`).toBe(true);
    }
  });
  it('a standing player plays it when the weapon is drawn and put away; a walking one does not', () => {
    const c = mk(); c.setCarry('cutlass'); c.update(0.1, 0.1);
    c.setDrawn(true); expect(c.playing()).toBe('draw');
    for (let i = 0; i < 12; i++) c.update(0.1, 1 + i * 0.1);
    expect(c.playing()).toBeNull(); expect(c.isDrawn()).toBe(true);
    c.setDrawn(false); expect(c.playing()).toBe('sheathe');
    for (let i = 0; i < 20; i++) c.update(0.1, 3 + i * 0.1);
    expect(c.playing()).toBeNull(); expect(c.isDrawn()).toBe(false);
    const w = mk(); w.setCarry('cutlass'); w.setPose('walk'); w.update(0.1, 0.1);
    w.setDrawn(true); expect(w.playing()).toBeNull();
  });
  it('a dagger or an NPC has no captured draw', () => {
    const c = mk(); c.setCarry('dagger'); c.update(0.1, 0.1); c.setDrawn(true); expect(c.playing()).toBeNull();
    const n = createCharacter({ look: 7, role: 'crew', owner: 'npc', quality: 'high' }); n.setCarry('cutlass'); n.update(0.1, 0.1); n.setDrawn(true); expect(n.playing()).toBeNull();
  });
});

describe('the jump', () => {
  it('rises and falls once, at the middle of the clip', () => {
    expect(jumpArc(0)).toBe(0); expect(jumpArc(JUMP_AIR.from)).toBe(0); expect(jumpArc(JUMP_AIR.to)).toBe(0); expect(jumpArc(1)).toBe(0);
    expect(jumpArc((JUMP_AIR.from + JUMP_AIR.to) / 2)).toBeCloseTo(1, 6);
    let peak = 0; for (let i = 0; i <= 100; i++) peak = Math.max(peak, jumpArc(i / 100)); expect(peak).toBeLessThanOrEqual(1 + 1e-9);
  });
  it('crouches before the push and again on landing, with the feet off the ground in between', () => {
    const y = (u: number) => at('jump', { T: u * POSE_LOOP.jump, mocap: false }).hipsPos.y, foot = (u: number) => at('jump', { T: u * POSE_LOOP.jump, mocap: false }).legL.target.y;
    expect(y(0.18)).toBeLessThan(y(0) - 0.1); expect(y(0.5)).toBeGreaterThan(y(0.18) + 0.1); expect(y(0.78)).toBeLessThan(y(0.5) - 0.05);
    expect(foot(0.5)).toBeGreaterThan(Y.ankle + 0.05); expect(foot(0)).toBeCloseTo(Y.ankle, 3); expect(foot(1)).toBeCloseTo(Y.ankle, 2);
    expect(at('jump', { T: 0, mocap: false }).hipsPos.y).toBeCloseTo(Y.hips - 0.01, 3);
  });
  it('the captured jump (Jump.fbx) is finite, stays on the figure (the root does the lifting) and tucks the feet in the air', () => {
    for (let i = 0; i <= 30; i++) { const P = at('jump', { T: i / 30 * POSE_LOOP.jump, mocap: true }); expect([...P.hipsPos.toArray(), P.legL.target.y, P.legR.target.y].every(Number.isFinite)).toBe(true); expect(P.hipsPos.y).toBeLessThan(Y.hips + 0.12); }
  });
  it('is finite and starts and ends in the standing pose on every build', () => {
    for (const v of [0, 1, 2] as const) {
      for (let i = 0; i <= 30; i++) { const P = at('jump', { T: i / 30 }, v); expect([...P.hipsPos.toArray(), P.spine.x, P.armL.upper.x, P.armL.upper.y, P.armL.upper.z].every(Number.isFinite)).toBe(true); }
      const a = at('jump', { T: 0 }, v), b = at('jump', { T: 1 }, v);
      expect(a.hipsPos.distanceTo(b.hipsPos)).toBeLessThan(0.03); expect(a.armL.upper.x).toBeCloseTo(b.armL.upper.x, 1);
    }
  });
  it('a figure hops once, lifts its body while airborne, and ignores a second press mid-air', () => {
    const c = mk(); c.update(0.05, 0.05);
    expect(c.jumpLift!()).toBe(0);
    expect(c.jump!()).toBe(true); expect(c.playing()).toBe('jump');
    let peak = 0; for (let i = 0; i < 80; i++) { c.update(0.01, 0.1 + i * 0.01); peak = Math.max(peak, c.jumpLift!()); if (i === 40) expect(c.jump!()).toBe(false); }
    expect(peak).toBeGreaterThan(0.45); expect(peak).toBeLessThan(0.9);
    expect(c.playing()).toBeNull(); expect(c.jumpLift!()).toBe(0);
  });
  it('a weapon stays in its sheath during a jump', () => {
    const c = mk(); c.setCarry('cutlass'); c.update(0.05, 0.05); c.jump!();
    for (let i = 0; i < 30; i++) c.update(0.02, 0.1 + i * 0.02);
    expect(c.isDrawn()).toBe(false);
  });
});

describe('enemy humanoids: captured fight clips, own idle', () => {
  const enemy = () => createCharacter({ look: 7, role: 'npc_sailor', owner: 'npc', quality: 'high', mocapCombat: true });
  const solved = (c: ReturnType<typeof enemy>, pose: 'slash' | 'shoot' | 'idle', u: number) => {
    const cx = (c as unknown as { ctx: PoseCtx }).ctx; const P = new PoseState();
    POSES[pose](P, { ...cx, T: u * POSE_LOOP[pose] }); return P;
  };
  it('slashes and shots use the captured clips; idle does not', () => {
    const e = enemy(), plain = createCharacter({ look: 7, role: 'npc_sailor', owner: 'npc', quality: 'high' });
    expect(solved(e, 'slash', 0.4).armR.target.distanceTo(solved(plain, 'slash', 0.4).armR.target)).toBeGreaterThan(0.02);
    expect(solved(e, 'shoot', 0.3).armR.target.distanceTo(solved(plain, 'shoot', 0.3).armR.target)).toBeGreaterThan(0.01);
    expect(solved(e, 'idle', 0.3).hipsPos.distanceTo(solved(plain, 'idle', 0.3).hipsPos)).toBeLessThan(1e-9);
  });
  it('consecutive enemy slashes alternate the outward and the inward cut', () => {
    const e = enemy(); e.setWeapon('cutlass');
    e.play('slash', 0.6); e.update(0.01, 0.01); const a = solved(e, 'slash', 0.4).propDir.clone();
    e.stopPlay(); e.play('slash', 0.6); e.update(0.01, 0.02); const b = solved(e, 'slash', 0.4).propDir.clone();
    expect(a.distanceTo(b)).toBeGreaterThan(0.3);
  });
});

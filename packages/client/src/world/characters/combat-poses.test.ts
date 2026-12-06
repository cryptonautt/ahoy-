import { describe, expect, it } from 'vitest';
import type { Pose } from './index';
import { createCharacter } from './index';
import { HOLD_U, POSES, POSE_LOOP, PoseState, type PoseCtx } from './poses';
import { BUILD_DIMS, Y } from './rig';

const COMBAT: Pose[] = ['guard', 'parry', 'slash', 'stab', 'lunge', 'aim', 'shoot', 'reload', 'stagger', 'fall'];
const ctx = (v: 0 | 1 | 2, weapon?: PoseCtx['weapon']): PoseCtx => ({ d: BUILD_DIMS[v], variant: v, role: 'crew', T: 0, weapon });
function snap(P: PoseState): number[] {
  const out: number[] = [...P.hipsPos.toArray(), P.hips.x, P.hips.y, P.hips.z, P.spine.x, P.spine.y, P.spine.z, P.chest.x, P.chest.y, P.chest.z, P.head.x, P.head.y, P.head.z];
  for (const [a] of P.arms) out.push(...a.target.toArray(), a.upper.x, a.upper.y, a.upper.z, a.elbow);
  for (const [l] of P.legs) out.push(...l.target.toArray());
  out.push(...P.propDir.toArray());
  return out;
}
const at = (pose: Pose, u: number, v: 0 | 1 | 2 = 1, weapon?: PoseCtx['weapon']) => { const P = new PoseState(); POSES[pose](P, { ...ctx(v, weapon), T: u * POSE_LOOP[pose] }); return P; };
const dist = (a: number[], b: number[]) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));

describe('combat poses', () => {
  it.each(COMBAT)('%s stays finite across builds and the whole phase', (pose) => {
    for (const v of [0, 1, 2] as const) for (let i = 0; i <= 60; i++) {
      expect(snap(at(pose, i / 60, v)).every(Number.isFinite), `${pose} v${v} u${i}`).toBe(true);
    }
  });
  it.each(['slash', 'stab', 'lunge', 'shoot', 'reload', 'stagger', 'parry'] as Pose[])('%s starts and ends in a stance close enough to chain (no pop)', (pose) => {
    const a = snap(at(pose, 0)), b = snap(at(pose, 0.999));
    expect(dist(a, b), pose).toBeLessThan(0.08);
  });
  it('fall ends where it began after the get-up and lies low at the held frame', () => {
    expect(dist(snap(at('fall', 0)), snap(at('fall', 0.999)))).toBeLessThan(0.08);
    const lying = at('fall', HOLD_U.fall!);
    expect(lying.hipsPos.y).toBeLessThan(Y.hips * 0.4);
    expect(lying.hips.x).toBeLessThan(-1.2);
  });
  it('the slash winds up (arm high and behind) before the cut passes in front', () => {
    const wind = at('slash', 0.26), cut = at('slash', 0.4);
    expect(wind.armR.target.y).toBeGreaterThan(1.6);
    expect(wind.armR.target.z).toBeLessThan(0.1);
    expect(cut.armR.target.z).toBeGreaterThan(0.45);
    expect(wind.spine.y).toBeLessThan(0); expect(cut.spine.y).toBeGreaterThan(0);
  });
  it('the lunge travels farther than the quick stab; thrusts extend the arm', () => {
    expect(at('lunge', 0.34).hipsPos.z).toBeGreaterThan(at('stab', 0.34).hipsPos.z + 0.15);
    expect(at('stab', 0.34).armR.target.z).toBeGreaterThan(at('stab', 0.18).armR.target.z + 0.4);
  });
  it('the shot kicks the muzzle up and the body back, then recovers', () => {
    const pre = at('shoot', 0), kick = at('shoot', 0.1), late = at('shoot', 0.9);
    expect(kick.propDir.y).toBeGreaterThan(pre.propDir.y + 0.3);
    expect(kick.spine.x).toBeLessThan(pre.spine.x - 0.1);
    expect(Math.abs(late.propDir.y - pre.propDir.y)).toBeLessThan(0.1);
  });
  it('reload lowers the pistol and brings the free hand to it', () => {
    const aim = at('aim', 0), mid = at('reload', 0.5);
    expect(mid.armR.target.y).toBeLessThan(aim.armR.target.y - 0.3);
    expect(mid.armL.ik).toBe(true);
  });
  it('holds the right weapon: default per pose, ctx.weapon overrides', () => {
    expect(at('slash', 0.3).propR).toBe('cutlass');
    expect(at('stab', 0.3).propR).toBe('dagger');
    expect(at('aim', 0).propR).toBe('pistol');
    expect(at('slash', 0.3, 1, 'dagger').propR).toBe('dagger');
  });
  it('guard keeps the blade up and across the body', () => {
    const g = at('guard', 0);
    expect(g.propDir.y).toBeGreaterThan(0.7); expect(g.propDir.x).toBeGreaterThan(0.1);
  });
  it('feet stay on or above the ground in every clip', () => {
    for (const pose of COMBAT) for (let i = 0; i <= 40; i++) for (const [l] of at(pose, i / 40).legs) if (l.ik) expect(l.target.y, `${pose}@${i}`).toBeGreaterThan(Y.ankle - 0.002);
  });
});

describe('Character.play (one-shot clips)', () => {
  const mk = () => createCharacter({ look: 7, role: 'crew', owner: 'npc', quality: 'high' });
  it('plays a clip, reports it, and returns to the base pose when done', () => {
    const c = mk(); c.setPose('idle'); c.update(0.016, 0);
    c.play('slash', 0.4);
    expect(c.playing()).toBe('slash');
    let t = 0; for (let i = 0; i < 15; i++) { t += 0.016; c.update(0.016, t); }
    expect(c.playing()).toBe('slash');
    for (let i = 0; i < 20; i++) { t += 0.016; c.update(0.016, t); }
    expect(c.playing()).toBeNull();
    c.dispose();
  });
  it('setPose during a clip changes what it returns to, without interrupting it', () => {
    const c = mk(); c.update(0.016, 0); c.play('stab', 0.3); c.setPose('walk');
    expect(c.playing()).toBe('stab');
    let t = 0; for (let i = 0; i < 30; i++) { t += 0.016; c.update(0.016, t); }
    expect(c.playing()).toBeNull(); c.dispose();
  });
  it('a held fall stays down until stopPlay', () => {
    const c = mk(); c.update(0.016, 0); c.play('fall', 1, true);
    let t = 0; for (let i = 0; i < 200; i++) { t += 0.016; c.update(0.016, t); }
    expect(c.playing()).toBe('fall');
    c.stopPlay(); expect(c.playing()).toBeNull(); c.dispose();
  });
  it('replaying the same clip restarts it; bad durations are tolerated', () => {
    const c = mk(); c.update(0.016, 0); c.play('slash', 0.4); c.update(0.2, 0.2); c.play('slash', 0.4); expect(c.playing()).toBe('slash');
    c.play('shoot', NaN); expect(c.playing()).toBe('shoot'); c.setWeapon('pistol'); c.update(0.1, 1); c.dispose();
  });
});

describe('animation keyframes agree with the shared impact constants', () => {
  it('slash cuts and stab/lunge thrusts peak at IMPACT_U', async () => {
    const { IMPACT_U } = await import('@ahoy/shared');
    const { SLASH_KEYS, STAB_KEYS } = await import('./poses');
    // The cut key is the one whose hand z first reaches forward of the body; the thrust key has the greatest reach.
    const cut = SLASH_KEYS.reduce((a, k) => (k[3] > a[3] ? k : a));
    expect(cut[0]).toBeCloseTo(IMPACT_U.slash, 5);
    const thrust = STAB_KEYS.reduce((a, k) => (k[3] > a[3] ? k : a));
    expect(thrust[0]).toBeCloseTo(IMPACT_U.stab, 5); expect(IMPACT_U.lunge).toBe(IMPACT_U.stab);
    // The shot breaks at the very start of its clip: recoil is already rising by u = 0.1.
    expect(at('shoot', 0.1).propDir.y).toBeGreaterThan(at('shoot', 0).propDir.y + 0.3);
  });
});

import { describe, expect, it } from 'vitest';
import type { CharacterRole } from '@ahoy/shared';
import type { Pose } from './index';
import { POSES, POSE_LOOP, PoseState, RUN, RUN_SPEED, WALK, WATER_POSES, type PoseCtx } from './poses';
import { WALK_SPEED } from './layout';
import { BUILD_DIMS, Y } from './rig';
import { REFERENCE_IDS, referenceDims, referenceSpec } from './reference-cast';
import { footFloor } from './gait-retarget';

const ALL = Object.keys(POSES) as Pose[];
const subjects: { label: string; ctx: Omit<PoseCtx, 'T'> }[] = [
  ...REFERENCE_IDS.map((id) => ({ label: id, ctx: { d: referenceDims(id), variant: 0, role: referenceSpec(id).role as CharacterRole, ref: id } })),
  ...[0, 1, 2].map((v) => ({ label: `custom-${v}`, ctx: { d: BUILD_DIMS[v], variant: v, role: (v === 1 ? 'captain' : 'crew') as CharacterRole } })),
];

function snapshot(P: PoseState): number[] {
  const out: number[] = [...P.hipsPos.toArray(), P.hips.x, P.hips.y, P.hips.z, P.spine.x, P.spine.y, P.spine.z,
    P.chest.x, P.chest.y, P.chest.z, P.head.x, P.head.y, P.head.z];
  for (const [a] of P.arms) out.push(...a.target.toArray(), a.upper.x, a.upper.y, a.upper.z, a.elbow, a.hand.x, a.hand.y, a.hand.z, a.ik ? 1 : 0);
  for (const [l] of P.legs) out.push(...l.target.toArray(), l.thigh.x, l.thigh.y, l.thigh.z, l.knee, l.pitch ?? 9, l.ik ? 1 : 0);
  out.push(...P.propDir.toArray(), ...P.propLDir.toArray(), P.line, ...P.lineEnd.toArray());
  return out;
}

describe('poses', () => {
  it('lists a loop length for every pose', () => {
    for (const p of ALL) expect(POSE_LOOP[p]).toBeGreaterThan(0);
    expect(Object.keys(POSE_LOOP).sort()).toEqual([...ALL].sort());
  });

  it.each(ALL)('%s loops seamlessly (state at T equals state at T + loop) and stays finite', (pose) => {
    const P = new PoseState(), L = POSE_LOOP[pose];
    for (const s of subjects) {
      for (const T0 of [0.13, 3.7, 41.9, 96.2]) {
        const c: PoseCtx = { ...s.ctx, T: T0 };
        POSES[pose](P, c);
        const a = snapshot(P), props = [P.propR, P.propL];
        c.T = T0 + L;
        POSES[pose](P, c);
        const b = snapshot(P);
        expect(a.every(Number.isFinite), `${pose}/${s.label}`).toBe(true);
        for (let i = 0; i < a.length; i++) expect(Math.abs(a[i] - b[i]), `${pose}/${s.label} T=${T0} channel ${i}`).toBeLessThan(2e-6);
        expect([P.propR, P.propL]).toEqual(props);
      }
    }
  });

  it.each(ALL.filter((p) => !WATER_POSES.includes(p) && p !== 'climb' && p !== 'swim'))('%s keeps both ankles at or above standing height (feet on or over the deck)', (pose) => {
    const P = new PoseState();
    for (const s of subjects) {
      const L = POSE_LOOP[pose];
      for (let i = 0; i < 240; i++) {
        POSES[pose](P, { ...s.ctx, T: (i / 240) * L + 5 * L });
        for (const [l] of P.legs) if (l.ik) expect(l.target.y, `${pose}/${s.label} @${i}`).toBeGreaterThan(Y.ankle - 0.002);
      }
    }
  });

  it.each([['walk', WALK, WALK_SPEED], ['run', RUN, RUN_SPEED]] as const)('%s plants its feet: a flat foot moves back exactly as fast as the root moves forward', (pose, gait, speed) => {
    expect(speed).toBeCloseTo((4 * gait.amp) / gait.period, 9);
    const P = new PoseState();
    for (const rate of [0.93, 1, 1.07]) {
      const ctx: PoseCtx = { d: BUILD_DIMS[1], variant: 0, role: 'crew', T: 0, rate };
      let planted = 0;
      // Root-relative ankle z + distance the root has travelled (wall time = T / rate) must stay constant while flat.
      let prev: number | null = null;
      const dT = gait.period / 400;
      for (let i = 0; i < 400; i++) {
        ctx.T = 10 * gait.period + i * dT;
        POSES[pose](P, ctx);
        // Flat foot = ankle exactly at the sole floor with the foot (nearly) level: the retargeted gait holds it still on the ground.
        const flat = Math.abs(P.legL.pitch ?? 1) < 0.02 && Math.abs(P.legL.target.y - footFloor(P.legL.pitch ?? 0)) < 1e-9;
        const world = P.legL.target.z + (speed * ctx.T) / rate;
        if (flat && prev !== null) { expect(Math.abs(world - prev)).toBeLessThan(2e-3); planted++; }   // within 2 mm per 1/400 cycle
        prev = flat ? world : null;
      }
      expect(planted).toBeGreaterThan(pose === 'walk' ? 80 : 10);   // a sprint spends less of the cycle on a flat foot
    }
  });
});

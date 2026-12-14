// Pure arm animation of a server-driven ghost (wraith-figure.ts). Poses are [left pitch, left roll, right pitch, right roll] as in
// haunted-wraiths ARM_POSES (pitch = raised forward / negative = drawn back, roll = swung outward, negative crosses over the chest).
// An attack clip of length 1 (normalised): 0..WINDUP the arms rise and draw back, WINDUP..STRIKE_END both hands sweep across in an arc
// toward the target, then they ease back to idle. enemyAttackClip stretches the clip so the cut lands at the end of the wind-up (40 %).
export type ArmPose = [number, number, number, number];
export const WINDUP = 0.4, STRIKE_END = 0.58;
export const IDLE_ARMS: Readonly<ArmPose> = [0.1, 0.18, 0.08, 0.2];
const WIND: Readonly<ArmPose> = [-0.35, 1.25, -0.35, 1.25];     // arms up and out, drawn back
const SWEEP_START: Readonly<ArmPose> = [0.95, 1.05, 0.95, 1.05];
const SWEEP_END: Readonly<ArmPose> = [1.2, -0.75, 1.2, -0.75];   // hands crossed in front of the chest
const ease = (x: number): number => { const t = x < 0 ? 0 : x > 1 ? 1 : x; return t * t * (3 - 2 * t); };
const mix = (a: Readonly<ArmPose>, b: Readonly<ArmPose>, k: number, out: ArmPose): ArmPose => { for (let i = 0; i < 4; i++) out[i] = a[i] + (b[i] - a[i]) * k; return out; };

/** Arm pose at normalised attack time u in 0..1 (u > 1 = idle). */
export function swingPose(u: number, idle: Readonly<ArmPose> = IDLE_ARMS, out: ArmPose = [0, 0, 0, 0]): ArmPose {
  if (u <= 0 || u >= 1) return mix(idle, idle, 0, out);
  if (u < WINDUP) {
    const k = u / WINDUP;
    return mix(idle, WIND, ease(k), out);                                  // rise and draw back
  }
  if (u < STRIKE_END) {
    const k = (u - WINDUP) / (STRIKE_END - WINDUP);
    // the sweep starts from the drawn-back pose: first a quick throw forward (first 30 %), then the arc across
    return k < 0.3 ? mix(WIND, SWEEP_START, ease(k / 0.3), out) : mix(SWEEP_START, SWEEP_END, ease((k - 0.3) / 0.7), out);
  }
  return mix(SWEEP_END, idle, ease((u - STRIKE_END) / (1 - STRIKE_END)), out);   // recover
}
/** How far the whole body lunges toward the target (0..1) at attack time u. */
export function lunge(u: number): number {
  if (u <= WINDUP * 0.6 || u >= 1) return 0;
  if (u < WINDUP) return -0.3 * ease((u - WINDUP * 0.6) / (WINDUP * 0.4));   // leans back
  if (u < STRIKE_END) return -0.3 + 1.3 * ease((u - WINDUP) / (STRIKE_END - WINDUP));
  return ease(1 - (u - STRIKE_END) / (1 - STRIKE_END));
}
/** Dissolve on death: alpha, sink (m) and the burst's progress at seconds since death. */
export function dissolve(sec: number, total = 1.4): { alpha: number; sink: number; burst: number } {
  const k = Math.min(1, Math.max(0, sec / total));
  return { alpha: 1 - ease(k), sink: 1.1 * ease(k), burst: k };
}

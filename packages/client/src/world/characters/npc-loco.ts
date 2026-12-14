// Gives a figure that is moved by something else (a villager's routine, a crew path, a server enemy) the same walking the
// player has: the distance-driven gait of locomotion.ts, built from the two motion references (Mr Man Walking and the
// Low Poly Pirate run, see gait-data.ts). Only the player runs: these figures always show the WALK cycle. Without it the figure falls back to a time-driven in-place cycle, whose feet slide
// on the ground and ignore slopes. Pure maths + a Locomotion record: unit-tested in npc-loco.test.ts.
import { GaitState, type Locomotion } from './locomotion';

/** World ground height at (x, z). */
export type GroundFn = (x: number, z: number) => number;

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** Below this measured speed (m/s) the figure is standing (a creeping speed must not step the legs). */
export const STAND_BELOW = 0.12;

export class NpcLoco {
  readonly gait = Object.assign(new GaitState(), { walkOnly: true });
  private readonly cell = { x: 0, z: 0, f: 0, y: 0, s: 1 };
  private readonly loco: Locomotion;
  private prevYaw = NaN;
  private speed = 0;

  /** `ground`: world height sampler (null = flat, e.g. a ship's deck). */
  constructor(ground: GroundFn | null = null) {
    const c = this.cell;
    this.loco = {
      speed: 0, phase: 0, stride: 1, yawRate: 0, sink: 0, walkOnly: true,
      // Ground height under a root-local point, relative to the root's own height, in the root's (scaled) units.
      groundAt: ground ? (lx, lz) => {
        const cs = Math.cos(c.f), sn = Math.sin(c.f);
        return (ground(c.x + (lx * cs + lz * sn) * c.s, c.z + (-lx * sn + lz * cs) * c.s) - c.y) / c.s;
      } : null,
    };
  }

  /** The record handed to the figure (read-only; tests). */
  get state(): Readonly<Locomotion> { return this.loco; }

  /**
   * Call once per frame before the figure's update(). `speed` is the ground speed in m/s (measured or intended), `scale` the
   * root's uniform scale (a child at 0.64 has shorter legs, so its gait runs in root units).
   */
  apply(fig: { setLocomotion?(l: Locomotion | null): void }, x: number, z: number, y: number, yaw: number, speed: number, dt: number, scale = 1): void {
    if (!fig.setLocomotion || dt <= 0) return;
    const c = this.cell, L = this.loco;
    c.x = x; c.z = z; c.y = y; c.f = yaw; c.s = scale || 1;
    const yr = Number.isFinite(this.prevYaw) ? wrap(yaw - this.prevYaw) / dt : 0;
    this.prevYaw = yaw;
    L.yawRate += (Math.max(-12, Math.min(12, yr)) - L.yawRate) * (1 - Math.exp(-dt * 10));
    this.speed += (speed - this.speed) * (1 - Math.exp(-dt * 16));
    const v = (speed < STAND_BELOW && this.speed < STAND_BELOW ? 0 : this.speed) / c.s;
    this.gait.update(v, dt);
    L.speed = v; L.phase = this.gait.phase; L.stride = this.gait.stride;
    fig.setLocomotion(L);
  }

  /** Forget the walk (figure teleported, pose replaced): the next step starts from a planted left foot. */
  reset(): void { this.gait.reset(); this.speed = 0; this.prevYaw = NaN; }
}

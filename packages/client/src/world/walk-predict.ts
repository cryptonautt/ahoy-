// Local prediction for your own figure walking ashore (DOM-free; unit-tested in walk-predict.test.ts).
//
// Why: on foot the server is authoritative (server/world/swimmers.ts steps the walker with rules/boarding.ts at a
// constant speed, no acceleration). The client used to draw your own figure exactly like everyone else's —
// interpolated between the last two snapshots — so a key press only showed up after the input reached the server,
// the next snapshot came back AND one interpolation interval passed (≈ RTT + 50–100 ms), and the figure only turned
// once the server had already moved it. That is the "sluggish" on-foot feel.
//
// Now your own walker moves the frame you press the key, at the same speed the server uses (BOARDING.swimSpeed, or
// LAND.sprintSpeed while sprinting), through the same solid-structure push-out. Every frame it is pulled smoothly
// toward where the server will have you by now (latest snapshot + your current velocity × the time the snapshot is
// behind), so it can never drift: small differences fade out in a fraction of a second and a big one (teleport,
// respawn, knock-back, being blocked) snaps. The server still owns position; this changes only what you see.
export interface WalkIntent { dx: number; dz: number; speed: number }
export type Collide = (x: number, z: number) => { x: number; z: number };
/** Optional extra rule on a step (the slope limit): from the previous position to the wanted one. */
export type StepLimit = (px: number, pz: number, nx: number, nz: number) => { x: number; z: number };

/** Tuning (kept together, not scattered): pull-to-server rate (1/s), snap distance (m), lead cap (s), allowed
 *  distance ahead of the server beyond velocity × lead (m). */
export const WALK_PREDICT = { correctRate: 7, snapDist: 2.5, maxLeadSec: 0.3, slack: 0.25 } as const;

export class OwnWalkPredictor {
  x = 0; z = 0;
  private active = false;

  reset(): void { this.active = false; }

  /** `server` = latest snapshot position; `leadSec` = how far behind real time it is (snapshot age + one interval). */
  step(server: { x: number; z: number }, leadSec: number, intent: WalkIntent, dt: number, collide: Collide, limit?: StepLimit): { x: number; z: number } {
    const len = Math.hypot(intent.dx, intent.dz);
    // Same normalisation as rules/boarding.ts stepBoarder: direction length ≤ 1 scales the speed.
    const s = len > 1e-6 ? intent.speed / Math.max(1, len) : 0;
    const vx = intent.dx * s, vz = intent.dz * s;
    const lead = Math.max(0, Math.min(WALK_PREDICT.maxLeadSec, leadSec));
    const tx = server.x + vx * lead, tz = server.z + vz * lead;
    if (!this.active || Math.hypot(this.x - tx, this.z - tz) > WALK_PREDICT.snapDist) {
      this.active = true;
      const c = collide(tx, tz);
      this.x = c.x; this.z = c.z;
      return { x: this.x, z: this.z };
    }
    const k = 1 - Math.exp(-dt * WALK_PREDICT.correctRate);
    let x = this.x + vx * dt, z = this.z + vz * dt;
    if (limit) { const l = limit(this.x, this.z, x, z); x = l.x; z = l.z; }
    x += (tx - x) * k; z += (tz - z) * k;
    // Never run further ahead of the server than the lead explains: if the server holds you (a blocker or a root this
    // client does not simulate) the figure stays within a hand's breadth of the lead instead of walking on alone.
    const ahead = Math.hypot(intent.dx, intent.dz) > 1e-6 ? Math.hypot(vx, vz) * lead + WALK_PREDICT.slack : WALK_PREDICT.slack + Math.hypot(this.x - server.x, this.z - server.z);
    const ox = x - server.x, oz = z - server.z, od = Math.hypot(ox, oz);
    if (od > ahead) { x = server.x + ox * ahead / od; z = server.z + oz * ahead / od; }
    const c = collide(x, z);
    this.x = c.x; this.z = c.z;
    return { x: this.x, z: this.z };
  }
}

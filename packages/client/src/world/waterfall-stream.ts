// The outflow: a short stream from the pool across the plain toward the sea, only over dry ground that slopes down, <= 40 m.
import { groundY, type Falls } from '@ahoy/shared';

export interface StreamPt { x: number; z: number; y: number }
export const OUTFLOW_MAX = 40;
const STEP = 2, SEA_MIN = 0.35;

/** World-space points (y = ground height) from the pool rim downhill; deterministic; may be empty if the land does not fall away. */
export function outflowPath(f: Falls, maxLen = OUTFLOW_MAX): StreamPt[] {
  let ang = f.yaw;
  let x = f.pool.x + Math.sin(ang) * f.pool.r * 0.92, z = f.pool.z + Math.cos(ang) * f.pool.r * 0.92;
  let cur = Math.max(groundY(x, z), f.pool.y);
  const pts: StreamPt[] = [];
  let len = 0;
  if (groundY(x, z) < SEA_MIN) return pts;
  pts.push({ x, z, y: groundY(x, z) });
  while (len + STEP <= maxLen) {
    let best = Infinity, bk = 0, bx = x, bz = z, bg = 0;
    for (let k = -2; k <= 2; k++) {
      const a = ang + k * 0.3, nx = x + Math.sin(a) * STEP, nz = z + Math.cos(a) * STEP, g = groundY(nx, nz), score = g + Math.abs(k) * 0.08;
      if (score < best) { best = score; bk = k; bx = nx; bz = nz; bg = g; }
    }
    if (bg < SEA_MIN || bg > cur + 0.02) break;     // the sea, or the ground would climb
    ang += bk * 0.3 * 0.6; x = bx; z = bz; cur = Math.min(cur, bg); len += STEP;
    pts.push({ x, z, y: bg });
  }
  return pts.length >= 3 ? pts : [];
}

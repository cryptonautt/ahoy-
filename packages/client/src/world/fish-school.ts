// School steering for the diver-view fish: separation / alignment / cohesion plus a wandering leader, a gentle drift along
// the creature's heading, bounded by a hard leash, and a startle flash when a predator (the player) comes close. Pure and
// deterministic (no Math.random): positions are in the school's local frame (origin = the creature's position).

export interface SchoolFish {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  /** Startle flash 0..1 (decays). */
  flash: number;
  /** Seconds left of a nibbling pause (head down, almost still). */
  nib: number;
}
export interface SchoolOpts {
  /** Hard radius (m) the fish never leave, and the vertical half range. */
  leash: number; yRange: number;
  cruise: number; maxSpeed: number;
  /** Creature heading (forward = (sin h, cos h)): the school drifts that way. */
  heading: number;
  t: number;
  /** A threat in school-local metres (horizontal); fish within `radius` bolt away. */
  predator?: { x: number; z: number; radius: number } | null;
  /** Bottom feeders occasionally stop and nibble. */
  nibble?: boolean;
}

const hash = (n: number): number => { const s = Math.sin(n * 12.9898) * 43758.5453; return s - Math.floor(s); };

export function makeSchool(n: number, seed: number, leash: number): SchoolFish[] {
  const out: SchoolFish[] = [];
  for (let i = 0; i < n; i++) {
    const a = hash(seed * 17 + i * 3.1) * Math.PI * 2, r = Math.sqrt(hash(seed * 29 + i * 5.7)) * leash * 0.6;
    out.push({ x: Math.cos(a) * r, y: (hash(seed * 7 + i * 2.3) - 0.5) * 0.8, z: Math.sin(a) * r, vx: Math.sin(a + 1.5), vy: 0, vz: Math.cos(a + 1.5), flash: 0, nib: 0 });
  }
  return out;
}

/** Advance the school by dt seconds (dt is clamped to 0.1). Mutates `fish`. */
export function schoolStep(fish: SchoolFish[], dt: number, o: SchoolOpts): void {
  dt = Math.max(0, Math.min(0.1, dt));
  const n = fish.length;
  if (!n || dt === 0) return;
  let cx = 0, cy = 0, cz = 0, avx = 0, avy = 0, avz = 0;
  for (const f of fish) { cx += f.x; cy += f.y; cz += f.z; avx += f.vx; avy += f.vy; avz += f.vz; }
  cx /= n; cy /= n; cz /= n; avx /= n; avy /= n; avz /= n;
  const dx = Math.sin(o.heading), dz = Math.cos(o.heading);
  // The leader (fish 0) wanders on a slow Lissajous loop; the rest weakly follow it.
  const lead = fish[0];
  const wx = Math.sin(o.t * 0.31) * o.leash * 0.55 + dx * 0.5, wz = Math.cos(o.t * 0.23 + 1.3) * o.leash * 0.55 + dz * 0.5, wy = Math.sin(o.t * 0.17) * o.yRange * 0.6;
  for (let i = 0; i < n; i++) {
    const f = fish[i];
    let ax = 0, ay = 0, az = 0;
    // Cohesion, alignment.
    ax += (cx - f.x) * 0.9 + (avx - f.vx) * 0.8; ay += (cy - f.y) * 0.9 + (avy - f.vy) * 0.8; az += (cz - f.z) * 0.9 + (avz - f.vz) * 0.8;
    // Separation.
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const ox = f.x - fish[j].x, oy = f.y - fish[j].y, oz = f.z - fish[j].z, d2 = ox * ox + oy * oy + oz * oz;
      if (d2 < 0.36 && d2 > 1e-6) { const d = Math.sqrt(d2), k = (0.6 - d) / d * 4; ax += ox * k; ay += oy * k; az += oz * k; }
    }
    if (i === 0) { ax += (wx - f.x) * 1.4; ay += (wy - f.y) * 1.4; az += (wz - f.z) * 1.4; }
    else { ax += (lead.x - f.x) * 0.25; ay += (lead.y - f.y) * 0.25; az += (lead.z - f.z) * 0.25; ax += dx * 0.3; az += dz * 0.3; }
    // Predator: bolt away and flash.
    let bolt = 1;
    if (o.predator) {
      const px = f.x - o.predator.x, pz = f.z - o.predator.z, d = Math.hypot(px, pz);
      if (d < o.predator.radius) {
        const k = (1 - d / o.predator.radius) * 9 / Math.max(d, 0.2);
        ax += px * k; az += pz * k; ay += 0.6 * (1 - d / o.predator.radius);
        f.flash = 1; f.nib = 0; bolt = 1.8;
      }
    }
    f.flash = Math.max(0, f.flash - dt * 2.2);
    // Soft leash and depth band.
    const r = Math.hypot(f.x, f.z);
    if (r > o.leash * 0.8) { const k = (r - o.leash * 0.8) * 6 / r; ax -= f.x * k; az -= f.z * k; }
    if (Math.abs(f.y) > o.yRange * 0.7) ay -= Math.sign(f.y) * (Math.abs(f.y) - o.yRange * 0.7) * 6;
    ay -= f.vy * 1.5;
    // Nibbling: stop, nose down, then move on.
    if (o.nibble) {
      if (f.nib > 0) { f.nib -= dt; ax -= f.vx * 4; az -= f.vz * 4; ay -= 0.6 + f.y * 2; }
      else if (hash(o.t * 0.5 + i * 7.7 + Math.floor(o.t * 0.5) * 3.3) > 1 - 0.06 * dt) f.nib = 1.2 + hash(i + o.t) * 1.5;
    }
    f.vx += ax * dt; f.vy += ay * dt; f.vz += az * dt;
    const sp = Math.hypot(f.vx, f.vy, f.vz) || 1;
    const lo = f.nib > 0 ? 0 : o.cruise * 0.55, hi = o.maxSpeed * bolt, target = Math.min(hi, Math.max(lo, sp));
    f.vx *= target / sp; f.vy *= target / sp; f.vz *= target / sp;
    f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt;
    // Hard clamp: the leash and depth band are never exceeded.
    const rr = Math.hypot(f.x, f.z);
    if (rr > o.leash) { f.x *= o.leash / rr; f.z *= o.leash / rr; }
    if (Math.abs(f.y) > o.yRange) { f.y = Math.sign(f.y) * o.yRange; f.vy = 0; }
  }
}

/** Mean speed of the school (m/s). */
export function schoolSpeed(fish: readonly SchoolFish[]): number {
  let s = 0;
  for (const f of fish) s += Math.hypot(f.vx, f.vy, f.vz);
  return fish.length ? s / fish.length : 0;
}

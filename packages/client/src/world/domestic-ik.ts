// Domestic animals: two-bone analytic IK on plain numbers (no three.js), used by the dog and rat rigs and tested on its own.
export type V3 = [number, number, number];

/**
 * Knee (middle joint) position for a limb of lengths l1 (hip to knee) and l2 (knee to ankle) whose hip is at `hip` and whose ankle
 * should reach `target`. The bend is toward `pole` (a direction). The target is pulled in if it is out of reach (never stretched
 * beyond l1 + l2, never folded tighter than |l1 - l2|). Returns the knee and the ankle that is actually reached.
 */
export function solveTwoBone(hip: V3, target: V3, l1: number, l2: number, pole: V3): { knee: V3; ankle: V3; stretched: boolean } {
  const dx = target[0] - hip[0], dy = target[1] - hip[1], dz = target[2] - hip[2];
  const dRaw = Math.hypot(dx, dy, dz) || 1e-9;
  const maxD = (l1 + l2) * 0.9995, minD = Math.abs(l1 - l2) + 1e-4;
  const d = Math.min(maxD, Math.max(minD, dRaw));
  const ux = dx / dRaw, uy = dy / dRaw, uz = dz / dRaw;
  const ankle: V3 = [hip[0] + ux * d, hip[1] + uy * d, hip[2] + uz * d];
  // distance along the hip-ankle line to the knee's foot-of-perpendicular, and the bend height
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  // pole direction made perpendicular to the line
  const dot = pole[0] * ux + pole[1] * uy + pole[2] * uz;
  let px = pole[0] - ux * dot, py = pole[1] - uy * dot, pz = pole[2] - uz * dot;
  let pl = Math.hypot(px, py, pz);
  if (pl < 1e-6) { px = -uy; py = ux; pz = 0; pl = Math.hypot(px, py, pz) || 1; }
  px /= pl; py /= pl; pz /= pl;
  return { knee: [hip[0] + ux * a + px * h, hip[1] + uy * a + py * h, hip[2] + uz * a + pz * h], ankle, stretched: dRaw > maxD };
}

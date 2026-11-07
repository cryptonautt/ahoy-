// Procedural bottlenose-style dolphin: lofted countershaded body with melon and rostrum, falcate dorsal fin, pectoral
// flippers and horizontal flukes. About 2.5 m long at scale 1, nose toward +Z, dorsal toward +Y. Same vertex layout as
// fishGeometry (position, normal, color, uv, aSkin) so it shares the marine swim shader.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export function dolphinGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (geometry: THREE.BufferGeometry, color?: THREE.ColorRepresentation) => {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    if (g !== geometry) geometry.dispose();
    const count = g.getAttribute('position').count;
    if (color !== undefined) {
      const c = new THREE.Color(color), colors = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) c.toArray(colors, i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    }
    if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    g.setAttribute('aSkin', new THREE.BufferAttribute(new Float32Array(count), 1));
    parts.push(g);
  };
  // [z, half width, half height, centre y]: laterally compressed tail stock, deep chest, bulging melon, short beak.
  const profile = [
    [-1.06, 0.03, 0.06, 0.03], [-0.86, 0.06, 0.12, 0.035], [-0.55, 0.14, 0.2, 0.04], [-0.15, 0.22, 0.26, 0.03],
    [0.3, 0.245, 0.275, 0.015], [0.62, 0.21, 0.23, 0.0], [0.84, 0.155, 0.175, 0.012], [0.95, 0.105, 0.125, -0.012],
    [1.0, 0.07, 0.072, -0.045], [1.14, 0.052, 0.05, -0.052], [1.27, 0.026, 0.024, -0.056],
  ];
  const sample = (z: number) => {
    let k = 0;
    while (k < profile.length - 2 && z > profile[k + 1][0]) k++;
    const a = profile[k], b = profile[k + 1];
    const u = THREE.MathUtils.clamp((z - a[0]) / (b[0] - a[0]), 0, 1), s = u * u * (3 - 2 * u);
    return [a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s, a[3] + (b[3] - a[3]) * s];
  };
  const rings = 34, sides = 18, positions: number[] = [], colors: number[] = [], uv: number[] = [], indices: number[] = [];
  const back = new THREE.Color('#4a5866'), flank = new THREE.Color('#7d8b97'), belly = new THREE.Color('#dfe3e4');
  const z0 = profile[0][0], z1 = profile[profile.length - 1][0];
  const tmp = new THREE.Color();
  for (let r = 0; r <= rings; r++) {
    const u = r / rings, z = z0 + u * (z1 - z0), [w, h, cy] = sample(z);
    for (let j = 0; j <= sides; j++) {
      const v = j / sides, ang = v * Math.PI * 2, sy = Math.sin(ang);
      positions.push(Math.cos(ang) * w, cy + sy * h, z);
      // Dark cape over the back, soft grey flanks, pale belly whose edge sweeps up toward the flippers.
      const cape = THREE.MathUtils.smoothstep(sy, 0.05, 0.6);
      const pale = THREE.MathUtils.smoothstep(-sy, 0.05 + 0.15 * Math.sin(u * Math.PI), 0.5);
      tmp.copy(flank).lerp(back, cape).lerp(belly, pale).toArray(colors, colors.length);
      uv.push(u, v);
      if (r < rings && j < sides) { const a = r * (sides + 1) + j, b = a + sides + 1; indices.push(a, a + 1, b, a + 1, b + 1, b); }
    }
  }
  for (const [ring, z, cy, reverse] of [[0, z0 - 0.015, profile[0][3], 0], [rings, z1 + 0.012, profile[profile.length - 1][3], 1]]) {
    const center = positions.length / 3;
    positions.push(0, cy, z); flank.toArray(colors, colors.length); uv.push(reverse, 0.5);
    for (let j = 0; j < sides; j++) { const a = ring * (sides + 1) + j; indices.push(...(reverse ? [center, a, a + 1] : [center, a + 1, a])); }
  }
  const body = new THREE.BufferGeometry();
  body.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  body.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  body.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  body.setIndex(indices); body.computeVertexNormals(); add(body);

  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  /** Closed fin lobe with thickness (fan from its centroid on both faces). */
  const fin = (outline: THREE.Vector3[], thickness: THREE.Vector3, color: string) => {
    const center = new THREE.Vector3(); for (const p of outline) center.add(p); center.divideScalar(outline.length);
    const pos: number[] = [], idx: number[] = [];
    for (const sign of [-1, 1]) { pos.push(...center.clone().addScaledVector(thickness, sign).toArray()); for (const p of outline) pos.push(...p.toArray()); }
    const n = outline.length, stride = n + 1;
    for (let i = 0; i < n; i++) { const a = i + 1, b = ((i + 1) % n) + 1; idx.push(0, b, a, stride, stride + a, stride + b, a, b, stride + b, a, stride + b, stride + a); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx); geo.computeVertexNormals(); add(geo, color);
  };
  // Falcate dorsal fin: leading edge curves up and back to a swept tip, concave trailing edge.
  fin([v(0, 0.25, 0.2), v(0, 0.38, 0.08), v(0, 0.5, -0.07), v(0, 0.6, -0.25), v(0, 0.55, -0.24), v(0, 0.42, -0.2), v(0, 0.3, -0.27), v(0, 0.23, -0.36)], v(0.035, 0, 0), '#465361');
  for (const sign of [-1, 1]) {
    // Pectoral flippers angled down and back.
    fin([v(sign * 0.17, -0.1, 0.62), v(sign * 0.3, -0.2, 0.5), v(sign * 0.47, -0.33, 0.28), v(sign * 0.42, -0.31, 0.24), v(sign * 0.2, -0.17, 0.4)], v(0, 0.02, 0), '#5b6875');
    // Horizontal fluke half: swept lobe with a central notch.
    fin([v(0, 0.03, -0.98), v(sign * 0.18, 0.03, -1.1), v(sign * 0.45, 0.035, -1.3), v(sign * 0.4, 0.035, -1.38), v(sign * 0.16, 0.03, -1.3), v(sign * 0.02, 0.03, -1.27)], v(0, 0.022, 0), '#4d5a68');
    const eye = new THREE.SphereGeometry(1, 10, 6); eye.scale(0.022, 0.02, 0.026); eye.translate(sign * 0.122, 0.0, 0.86); add(eye, '#0e1418');
    // Mouth line along the rostrum, curving up into the slight "smile".
    add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([v(sign * 0.02, -0.065, 1.255), v(sign * 0.048, -0.07, 1.1), v(sign * 0.07, -0.055, 0.98), v(sign * 0.085, -0.03, 0.93)]), 8, 0.006, 4, false), '#2d353c');
  }
  const blow = new THREE.SphereGeometry(1, 8, 5); blow.scale(0.03, 0.012, 0.018); blow.translate(0, 0.205, 0.74); add(blow, '#262e35');
  const geometry = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  geometry.computeBoundingSphere();
  return geometry;
}

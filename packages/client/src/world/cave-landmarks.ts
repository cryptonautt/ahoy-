// The landmarks of a cave interior: the things that make each part recognisable and that guide you along the way on.
// Everything is drawn at the positions the SHARED planner chose (`cave.features`, `cave.trail`: see shared cave-features.ts), the
// same ones the server collides with, so a solid feature you see is a solid feature you cannot walk through.
//
//  * guidance:  cairns at forks (their top stone leans the way on), painted ochre arrows on the walls toward the way on, red crosses on
//               the dead ends, a worn trail of footprints along the way on, rope posts with a rope along the squeezes.
//  * parts:     glowing crystal gardens (grotto), glowing mushrooms (fungus cave), a dead camp with a fire ring and skeletons, crates and
//               barrels, broken mining posts and lying beams (collapse), a cascade pouring from the roof (falls / pool).
//  * `CaveLandmarks` builds instanced meshes from the plan, animates the cascades and glows, and frees what it made.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { caveFloorY, type CaveDef, type CaveFeature, type FeatureKind } from '@ahoy/shared';
import { GLSL_NOISE, TAU, disposeTree, radialTexture } from './cave-fx';
import type { Quality } from '../state/store';

/** Footprints drawn per quality tier (the plan has about one per 1.7 m of the way on). */
export const LANDMARK_CAPS: Record<Quality, { prints: number; glows: number }> = { low: { prints: 70, glows: 20 }, medium: { prints: 160, glows: 60 }, high: { prints: 260, glows: 120 } };

function paint(g: THREE.BufferGeometry, hex: number, jitter = 0.1): THREE.BufferGeometry {
  const n = g.getAttribute('position').count, col = new Float32Array(n * 3), c = new THREE.Color(hex);
  for (let i = 0; i < n; i++) { const k = 1 + Math.sin(i * 12.9898 + hex) * jitter; col[i * 3] = c.r * k; col[i * 3 + 1] = c.g * k; col[i * 3 + 2] = c.b * k; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
const flat = (g: THREE.BufferGeometry): THREE.BufferGeometry => { const r = g.index ? g.toNonIndexed() : g; if (r !== g) g.dispose(); r.deleteAttribute('uv'); return r; };
const merge = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => { const f = parts.map(flat); const g = mergeGeometries(f)!; f.forEach(p => p.dispose()); return g; };

/** A cairn: five stacked stones, the top one pushed forward (+Z) so it points the way. About 1 m tall. */
export function cairnGeometry(): THREE.BufferGeometry {
  const stones: [number, number, number, number, number][] = [[0, 0.12, 0, 0.3, 0x6f695e], [0.02, 0.33, 0.01, 0.24, 0x7b7568], [-0.02, 0.5, 0, 0.19, 0x69645a], [0, 0.65, 0.02, 0.15, 0x827b6c], [0, 0.78, 0.12, 0.1, 0x9a927f]];
  return merge(stones.map(([x, y, z, r, hex], i) => paint(new THREE.IcosahedronGeometry(r, 0).scale(1.15, 0.7, 1).rotateY(i * 1.3).translate(x, y, z), hex, 0.12)));
}
/** A painted arrow on a wall, pointing along +X in the XY plane (normal +Z). 0.9 m long. */
export function arrowGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape(); s.moveTo(-0.45, -0.07); s.lineTo(0.12, -0.07); s.lineTo(0.12, -0.2); s.lineTo(0.45, 0); s.lineTo(0.12, 0.2); s.lineTo(0.12, 0.07); s.lineTo(-0.45, 0.07); s.closePath();
  return flat(new THREE.ShapeGeometry(s));
}
/** A painted cross (two bars) on a wall, 0.7 m across. */
export function crossGeometry(): THREE.BufferGeometry {
  return merge([new THREE.PlaneGeometry(0.75, 0.13).rotateZ(Math.PI / 4), new THREE.PlaneGeometry(0.75, 0.13).rotateZ(-Math.PI / 4)]);
}
/** A cluster of crystal prisms, unit tall, tapering to a point (pale core, saturated tips): the colour is set per instance. */
export function crystalGeometry(seed: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [], rnd = (i: number): number => { const x = Math.sin(seed * 78.233 + i * 12.9898) * 43758.5453; return x - Math.floor(x); };
  for (let i = 0; i < 5; i++) {
    const h = i === 0 ? 1 : 0.4 + rnd(i) * 0.45, r = (i === 0 ? 0.2 : 0.11 + rnd(i + 9) * 0.07), a = rnd(i + 3) * TAU, d = i === 0 ? 0 : 0.18 + rnd(i + 5) * 0.12;
    const g = new THREE.CylinderGeometry(r * 0.12, r, h, 6, 1).translate(0, h / 2, 0).rotateZ((rnd(i + 7) - 0.5) * 0.35 * (i ? 1 : 0.2)).rotateY(a).translate(Math.cos(a) * d, 0, Math.sin(a) * d);
    parts.push(paint(g, 0xffffff, 0.18));
  }
  return merge(parts);
}
/** A glowing mushroom, 1 m tall: a pale stalk and a rounded cap. */
export function shroomGeometry(): THREE.BufferGeometry {
  return merge([paint(new THREE.CylinderGeometry(0.05, 0.075, 0.7, 6).translate(0, 0.35, 0), 0xc9e8c0, 0.08), paint(new THREE.SphereGeometry(0.28, 8, 5, 0, TAU, 0, Math.PI * 0.55).scale(1, 0.7, 1).translate(0, 0.66, 0), 0x55e0b0, 0.1)]);
}
/** A rope-post (thin, 1 m) / a broken mining post (rough, 1 m, unit height). */
export function postGeometry(): THREE.BufferGeometry {
  return merge([paint(new THREE.CylinderGeometry(0.06, 0.08, 1, 6).translate(0, 0.5, 0), 0x6b5236, 0.18), paint(new THREE.CylinderGeometry(0.075, 0.075, 0.06, 6).translate(0, 1.0, 0), 0x2a2018)]);
}
/** A fallen beam, 1 m long along X. */
export function beamGeometry(): THREE.BufferGeometry { return merge([paint(new THREE.BoxGeometry(1, 0.22, 0.2).translate(0, 0.14, 0), 0x5b4630, 0.2), paint(new THREE.BoxGeometry(0.06, 0.24, 0.22).translate(0.32, 0.14, 0), 0x2f251a)]); }
export function crateGeometry(): THREE.BufferGeometry { return merge([paint(new THREE.BoxGeometry(0.85, 0.6, 0.7).translate(0, 0.3, 0), 0x765a3a, 0.15), paint(new THREE.BoxGeometry(0.87, 0.06, 0.72).translate(0, 0.3, 0), 0x4b3924)]); }
export function barrelGeometry(): THREE.BufferGeometry {
  return merge([paint(new THREE.CylinderGeometry(0.34, 0.3, 0.75, 9).translate(0, 0.38, 0), 0x5c4630, 0.15), ...[0.18, 0.58].map(y => paint(new THREE.TorusGeometry(0.33, 0.025, 4, 12).rotateX(Math.PI / 2).translate(0, y, 0), 0x2b2824))]);
}
/** A dead fire: ring of stones, ash, two charred logs (about 1.4 m across). */
export function fireGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [paint(new THREE.CylinderGeometry(0.5, 0.55, 0.03, 10).translate(0, 0.015, 0), 0x2a2724, 0.15)];
  for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; parts.push(paint(new THREE.IcosahedronGeometry(0.1 + (i % 3) * 0.02, 0).translate(Math.cos(a) * 0.62, 0.07, Math.sin(a) * 0.62), 0x6b665c, 0.2)); }
  for (const a of [0.4, 2.1]) parts.push(paint(new THREE.CylinderGeometry(0.05, 0.06, 0.7, 6).rotateZ(Math.PI / 2).rotateY(a).translate(0, 0.08, 0), 0x1d1814, 0.2));
  return merge(parts);
}
/** A skeleton lying on its back (1.6 m): skull, spine, ribs, a few long bones. */
export function skeletonGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [paint(new THREE.SphereGeometry(0.11, 7, 5).scale(1, 0.85, 1.1).translate(0, 0.1, 0.75), 0xe0dac6, 0.05), paint(new THREE.CylinderGeometry(0.025, 0.03, 0.8, 5).rotateX(Math.PI / 2).translate(0, 0.04, 0.2), 0xd2cab5)];
  for (let i = 0; i < 5; i++) for (const s of [-1, 1]) parts.push(paint(new THREE.TorusGeometry(0.17, 0.012, 3, 8, Math.PI).rotateX(Math.PI / 2).rotateZ(s > 0 ? 0 : Math.PI).translate(0, 0.07, 0.45 - i * 0.1), 0xd9d2bd));
  for (const [x, z, r] of [[0.16, -0.4, 0.2], [-0.16, -0.5, -0.15], [0.3, 0.2, 0.9], [-0.28, 0.1, -0.8]] as const) parts.push(paint(new THREE.CylinderGeometry(0.028, 0.034, 0.6, 5).rotateX(Math.PI / 2).rotateY(r).translate(x, 0.04, z), 0xd2cab5));
  return merge(parts);
}

const CASCADE_VS = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const CASCADE_FS = /* glsl */ `
uniform float uTime, uBright; varying vec2 vUv;
${GLSL_NOISE}
void main(){
  float edge = smoothstep(0.0, 0.2, vUv.x) * smoothstep(1.0, 0.8, vUv.x), top = smoothstep(1.0, 0.92, vUv.y);
  float s1 = vnoise(vec2(vUv.x * 9.0, vUv.y * 2.0 + uTime * 2.4)), s2 = vnoise(vec2(vUv.x * 30.0, vUv.y * 6.0 + uTime * 5.0));
  float a = edge * top * (0.25 + 0.6 * s1 * (0.5 + 0.5 * s2)) * (1.0 - 0.5 * smoothstep(0.25, 0.0, vUv.y));
  gl_FragColor = vec4(vec3(0.62, 0.8, 0.92) * uBright, a * 0.8);
}`;

/** Everything drawn for the landmarks of one cave. Add `group` to the cave's interior group; call `update` each frame it is shown. */
export class CaveLandmarks {
  readonly group = new THREE.Group();
  /** Where fires burn (they join the pooled lantern lights) and how many instanced draws were made. */
  readonly fires: THREE.Vector3[] = [];
  drawCalls = 0;
  private cascade: THREE.ShaderMaterial | null = null;
  private glowMat: THREE.PointsMaterial | null = null;
  private disposed = false;

  constructor(cave: CaveDef, quality: Quality) {
    const caps = LANDMARK_CAPS[quality], by = new Map<FeatureKind, CaveFeature[]>();
    this.group.name = 'cave-landmarks';
    for (const f of cave.features) { let l = by.get(f.kind); if (!l) by.set(f.kind, l = []); l.push(f); }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), ps = new THREE.Vector3(), sc = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    const inst = (geo: THREE.BufferGeometry, mat: THREE.Material, list: CaveFeature[], place: (f: CaveFeature, i: number) => void, colorOf?: (f: CaveFeature) => THREE.Color): THREE.InstancedMesh | null => {
      if (!list.length) { geo.dispose(); mat.dispose(); return null; }
      const mesh = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((f, i) => { place(f, i); mesh.setMatrixAt(i, m4); if (colorOf) mesh.setColorAt(i, colorOf(f)); });
      mesh.frustumCulled = false; mesh.userData.skipAutoShadow = true; this.group.add(mesh); this.drawCalls++;
      return mesh;
    };
    const lambert = (extra: THREE.MeshLambertMaterialParameters = {}): THREE.MeshLambertMaterial => new THREE.MeshLambertMaterial({ vertexColors: true, ...extra });
    const floor = (f: CaveFeature): number => caveFloorY(cave, f.x, f.z);
    // Cairns: top stone points toward the way on (yaw).
    inst(cairnGeometry(), lambert(), by.get('cairn') ?? [], f => { q.setFromAxisAngle(up, f.yaw); m4.compose(ps.set(f.x, floor(f) - 0.04, f.z), q, sc.setScalar(0.9 + f.seed * 0.3)); });
    // Painted markers on the walls (flat, facing into the open space).
    const wallMat = (hex: number, em: number): THREE.MeshLambertMaterial => new THREE.MeshLambertMaterial({ color: hex, emissive: em, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const wallPlace = (f: CaveFeature): void => {
      const n = new THREE.Vector3(f.nx ?? 0, 0, f.nz ?? 1), t = new THREE.Vector3(-n.z, 0, n.x);
      const heading = new THREE.Vector3(Math.sin(f.yaw), 0, Math.cos(f.yaw));
      if (f.kind === 'arrow' && heading.dot(t) < 0) t.negate();
      m4.makeBasis(t, up, n).setPosition(f.x, floor(f) + f.h, f.z);
    };
    inst(arrowGeometry(), wallMat(0xd9a24a, 0x4a2a08), by.get('arrow') ?? [], wallPlace);
    inst(crossGeometry(), wallMat(0xb23a2a, 0x3a0c06), by.get('cross') ?? [], wallPlace);
    // Footprints: dark, soft, flat on the floor along the way on.
    const prints = cave.trail.length > caps.prints ? cave.trail.filter((_, i) => i % Math.ceil(cave.trail.length / caps.prints) === 0) : cave.trail;
    if (prints.length) {
      const pm = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 8).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x1f1810, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), prints.length);
      prints.forEach((p, i) => { q.setFromAxisAngle(up, p.yaw); m4.compose(ps.set(p.x, caveFloorY(cave, p.x, p.z) + 0.045, p.z), q, sc.set(0.1, 1, 0.24)); pm.setMatrixAt(i, m4); });
      pm.frustumCulled = false; pm.renderOrder = 1; pm.userData.skipAutoShadow = true; this.group.add(pm); this.drawCalls++;
    }
    // Posts (rope posts are straight, mining posts lean), the rope between rope posts, fallen beams.
    const posts = by.get('post') ?? [];
    inst(postGeometry(), lambert(), posts, f => { q.setFromEuler(e.set(0, f.seed * TAU, f.grp ? 0 : f.yaw)); m4.compose(ps.set(f.x, floor(f) - 0.05, f.z), q, sc.set(1, f.h, 1)); });
    const rope: number[] = [], groups = new Map<number, CaveFeature[]>();
    for (const f of posts) if (f.grp) { let l = groups.get(f.grp); if (!l) groups.set(f.grp, l = []); l.push(f); }
    for (const l of groups.values()) for (let i = 0; i < l.length - 1; i++) {
      const a = l[i]!, b = l[i + 1]!, ya = floor(a) + 1.0, yb = floor(b) + 1.0;
      for (let s = 0; s < 4; s++) { const t0 = s / 4, t1 = (s + 1) / 4, sag = (t: number): number => -Math.sin(t * Math.PI) * 0.18; rope.push(a.x + (b.x - a.x) * t0, ya + (yb - ya) * t0 + sag(t0), a.z + (b.z - a.z) * t0, a.x + (b.x - a.x) * t1, ya + (yb - ya) * t1 + sag(t1), a.z + (b.z - a.z) * t1); }
    }
    if (rope.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(rope, 3)); const ls = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xb59c6a })); ls.frustumCulled = false; this.group.add(ls); this.drawCalls++; }
    inst(beamGeometry(), lambert(), by.get('beam') ?? [], f => { q.setFromAxisAngle(up, f.yaw); m4.compose(ps.set(f.x, floor(f), f.z), q, sc.set(f.w, 1, 1)); });
    // Crates, barrels, the dead camp.
    inst(crateGeometry(), lambert(), by.get('crate') ?? [], f => { q.setFromAxisAngle(up, f.yaw); m4.compose(ps.set(f.x, floor(f) - 0.02, f.z), q, sc.setScalar(1)); });
    inst(barrelGeometry(), lambert(), by.get('barrel') ?? [], f => { q.setFromAxisAngle(up, f.yaw); m4.compose(ps.set(f.x, floor(f) - 0.02, f.z), q, sc.setScalar(1)); });
    inst(fireGeometry(), lambert(), by.get('fire') ?? [], f => { q.setFromAxisAngle(up, f.yaw); m4.compose(ps.set(f.x, floor(f), f.z), q, sc.setScalar(1)); });
    for (const f of by.get('fire') ?? []) this.fires.push(new THREE.Vector3(f.x, floor(f) + 0.6, f.z));
    inst(skeletonGeometry(), lambert(), by.get('skeleton') ?? [], f => { q.setFromAxisAngle(up, f.yaw); m4.compose(ps.set(f.x, floor(f), f.z), q, sc.setScalar(1)); });
    // Glowing growth: crystals (tinted per instance) and mushrooms.
    const crystals = by.get('crystal') ?? [];
    const HUES = [new THREE.Color(0x56e8d6), new THREE.Color(0xa77cff), new THREE.Color(0xffc15a), new THREE.Color(0x66b8ff)];
    inst(crystalGeometry(cave.seed % 97), new THREE.MeshBasicMaterial({ vertexColors: true }), crystals, f => { q.setFromAxisAngle(up, f.yaw); m4.compose(ps.set(f.x, floor(f) - 0.05, f.z), q, sc.set(f.w, f.h, f.w)); }, f => HUES[Math.floor(f.seed * 3.99) % HUES.length]!);
    inst(shroomGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true }), by.get('shroom') ?? [], f => { q.setFromAxisAngle(up, f.yaw); m4.compose(ps.set(f.x, floor(f) - 0.03, f.z), q, sc.set(f.w * 0.7, f.h, f.w * 0.7)); });
    // One additive points draw gives every glowing thing its halo.
    const glow: number[] = [], gcol: number[] = [];
    const pushGlow = (x: number, y: number, z: number, c: THREE.Color): void => { glow.push(x, y, z); gcol.push(c.r, c.g, c.b); };
    crystals.forEach(f => pushGlow(f.x, floor(f) + f.h * 0.5, f.z, HUES[Math.floor(f.seed * 3.99) % HUES.length]!));
    for (const f of by.get('shroom') ?? []) pushGlow(f.x, floor(f) + f.h * 0.7, f.z, new THREE.Color(0x3fe0a8));
    for (const v of this.fires) pushGlow(v.x, v.y, v.z, new THREE.Color(0xff9a4a));
    const cap = caps.glows * 3;
    if (glow.length) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(glow.slice(0, cap * 3), 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(gcol.slice(0, cap * 3), 3));
      this.glowMat = new THREE.PointsMaterial({ size: 3.2, map: radialTexture(), vertexColors: true, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true });
      const pts = new THREE.Points(g, this.glowMat); pts.frustumCulled = false; this.group.add(pts); this.drawCalls++;
    }
    // Cascades: a thin sheet of falling water from the roof to the floor on the wall.
    const cas = by.get('cascade') ?? [];
    if (cas.length) {
      this.cascade = new THREE.ShaderMaterial({ vertexShader: CASCADE_VS, fragmentShader: CASCADE_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, uniforms: { uTime: { value: 0 }, uBright: { value: 0.8 } } });
      for (const f of cas) {
        const w = 1.1 * f.w * (1 + f.seed), mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, f.h), this.cascade);
        const n = new THREE.Vector3(f.nx ?? 0, 0, f.nz ?? 1), t = new THREE.Vector3(-n.z, 0, n.x);
        mesh.matrixAutoUpdate = false; mesh.matrix.makeBasis(t, up, n).setPosition(f.x, floor(f) + f.h / 2, f.z); mesh.frustumCulled = false; this.group.add(mesh); this.drawCalls++;
      }
    }
  }

  update(t: number, _camera?: THREE.Camera | null): void {
    if (this.disposed) return;
    if (this.cascade) (this.cascade.uniforms as Record<string, THREE.IUniform>).uTime!.value = t;
    if (this.glowMat) this.glowMat.opacity = 0.5 + Math.sin(t * 1.7) * 0.06;
  }

  dispose(): void { if (this.disposed) return; this.disposed = true; disposeTree(this.group); }
}

// The summit of Whisper Steps (island 'rumour_rock'): the boss cave's face, made to stand out. An island extra (island-extras.ts), in the island's
// local coordinates. The great mouth itself (a monumental arch crowned by a massif of crags) is the cave entrance every cave has (caves.ts, from the
// shared `mouth`); this adds what makes it THE boss cave, from far away and up close:
//   * a slim, pale, cold beam of light rising from the crown of rock (one additive open cylinder, soft edged, brighter at night): visible from the sea
//     and across the island;
//   * a violet-green ghost-fire glow in the throat (a single additive plane in the recess) and a halo round the crown;
//   * tall braziers flanking the mouth and the way up, burning a cold ghost-fire (instanced flames + one points draw for the halos);
//   * the colonnade along the approach from the doric kit (altar-set.ts): standing, leaning and snapped columns, a fallen capital, drums and rubble
//     (the same columns the server collides with: shared summit.ts `summitColonnade`);
//   * a worn path of pale flagstones and scattered bones leading up from the beach side, over the level plaza (shared summit.ts shapes the ground).
// Quality tiers: low = beam, glow, 2 braziers, 6 columns, a little path; high = everything. All geometry is merged / instanced, seeded by hashes.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ALTAR_CAVE_ID, caveById, groundY, hash, summitColonnade, SUMMIT_PLAZA, type IslandDef } from '@ahoy/shared';
import type { Quality } from '../state/store';
import type { IslandExtra, IslandExtraCtx } from './island-extras';
import { altarPiece, type AltarPieceName } from './altar-set';
import { boneGeometry, skullGeometry } from './altar-dressing';

const TAU = Math.PI * 2;
const smooth = (a: number, b: number, v: number): number => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

export interface SummitTier { braziers: number; columns: number; fullColumns: boolean; stones: number; bones: number; rubble: number; mist: number; beamSeg: number }
export const SUMMIT_TIERS: Record<Quality, SummitTier> = {
  low: { braziers: 2, columns: 6, fullColumns: false, stones: 36, bones: 0, rubble: 8, mist: 0, beamSeg: 8 },
  medium: { braziers: 4, columns: 8, fullColumns: false, stones: 70, bones: 14, rubble: 22, mist: 4, beamSeg: 12 },
  high: { braziers: 6, columns: 10, fullColumns: true, stones: 110, bones: 30, rubble: 40, mist: 8, beamSeg: 16 },
};

/** Height (m) of the beam above its base at the crown, so that it clears the island's peak and shows from the sea. */
export const BEAM_HEIGHT = 230;

export interface SummitStats { tier: SummitTier; columns: number; braziers: number; stones: number; bones: number; triangles: number }
export interface SummitView extends IslandExtra { stats: SummitStats }

const BEAM_VS = `varying vec3 vN, vV; varying float vH; uniform float uH; void main(){ vN = normalize(normalMatrix*normal); vec4 mv = modelViewMatrix*vec4(position,1.0); vV = normalize(-mv.xyz); vH = clamp(position.y/uH + 0.5, 0.0, 1.0); gl_Position = projectionMatrix*mv; }`;
const BEAM_FS = `
uniform float uTime, uIntensity; uniform vec3 uColA, uColB; varying vec3 vN, vV; varying float vH;
void main(){
  float facing = pow(abs(dot(normalize(vN), normalize(vV))), 1.6);
  float fade = smoothstep(0.0, 0.04, vH) * (1.0 - smoothstep(0.55, 1.0, vH));
  float pulse = 0.85 + 0.15*sin(uTime*0.9 + vH*7.0);
  vec3 col = mix(uColB, uColA, smoothstep(0.0, 0.5, vH));
  gl_FragColor = vec4(col, facing*fade*pulse*uIntensity);
}`;
const MIST_VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`;
const MIST_FS = `
uniform float uTime, uIntensity; uniform vec3 uColA, uColB; varying vec2 vUv;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
void main(){
  vec2 p = vec2((vUv.x-0.5)*2.0, vUv.y);
  float arch = 1.0 - smoothstep(0.55, 1.0, pow(abs(p.x), 2.6) + pow(vUv.y*1.0, 2.6));
  float t = uTime*0.12;
  float f = n(vec2(p.x*2.2, vUv.y*2.5 - t*3.0)) * 0.6 + n(vec2(p.x*5.0 + t, vUv.y*5.0 - t*5.0)) * 0.4;
  float core = pow(1.0 - vUv.y, 1.6) * (1.0 - abs(p.x)*0.6);
  float a = arch * (0.25 + 0.75*f) * (0.2 + 0.8*core) * uIntensity;
  gl_FragColor = vec4(mix(uColA, uColB, f), a);
}`;
const HALO_VS = `uniform float uTime, uScale; attribute vec3 aColor; attribute float aSize; attribute vec4 aRand; varying vec3 vC; varying float vA;
void main(){ float fl = 1.0 + aRand.y*0.5*sin(uTime*aRand.z + aRand.x*40.0) + aRand.y*0.5*sin(uTime*aRand.z*2.3 + aRand.x*17.0); vA = clamp(fl,0.0,1.7)*aRand.w; vC = aColor;
  vec4 mv = modelViewMatrix*vec4(position,1.0); gl_Position = projectionMatrix*mv; gl_PointSize = clamp(aSize*(0.92+0.08*fl)*uScale/max(0.5,-mv.z), 1.0, 360.0); }`;
const HALO_FS = `varying vec3 vC; varying float vA; void main(){ float r = length(gl_PointCoord-0.5)*2.0; float a = pow(max(0.0,1.0-r),2.0); gl_FragColor = vec4(vC, a*vA); }`;

function paint(g: THREE.BufferGeometry, hex: string, jitter = 0.14, seed = 1): THREE.BufferGeometry {
  const n = g.getAttribute('position').count, col = new Float32Array(n * 3), c = new THREE.Color(hex);
  for (let i = 0; i < n; i++) { const k = 1 + (hash(i, seed, 7) - 0.5) * 2 * jitter; col[i * 3] = c.r * k; col[i * 3 + 1] = c.g * k; col[i * 3 + 2] = c.b * k; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
const flat = (g: THREE.BufferGeometry): THREE.BufferGeometry => { const r = g.index ? g.toNonIndexed() : g; if (r !== g) g.dispose(); r.deleteAttribute('uv'); return r; };
const merge = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => { const f = parts.map(flat); const g = mergeGeometries(f)!; f.forEach(p => p.dispose()); return g; };

/** A tall ghost-fire brazier: a stone foot, an iron post, a rimmed iron bowl (about 4.2 m; the flame stands on its rim). */
function brazierPostGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [
    paint(new THREE.BoxGeometry(1.0, 0.5, 1.0).translate(0, 0.25, 0), '#5b5f57'), paint(new THREE.CylinderGeometry(0.14, 0.2, 3.1, 6).translate(0, 2.05, 0), '#2c2e2d'),
    paint(new THREE.CylinderGeometry(0.85, 0.45, 0.65, 10).translate(0, 3.9, 0), '#34372f'), paint(new THREE.TorusGeometry(0.88, 0.07, 4, 12).rotateX(Math.PI / 2).translate(0, 4.22, 0), '#5a574b'),
    paint(new THREE.TorusGeometry(0.34, 0.05, 4, 10).rotateX(Math.PI / 2).translate(0, 1.9, 0), '#2a2c2b'),
  ];
  return merge(parts);
}

export function buildAltarSummitView(def: IslandDef, quality: Quality): SummitView | null {
  const cave = caveById(ALTAR_CAVE_ID);
  if (!cave || cave.islandId !== def.id) return null;
  const tier = SUMMIT_TIERS[quality], m = cave.mouth, sd = cave.seed;
  const group = new THREE.Group(); group.name = 'altar-summit';
  const geos: THREE.BufferGeometry[] = [], mats: THREE.Material[] = [], texs: THREE.Texture[] = [];
  const own = <T extends THREE.BufferGeometry | THREE.Material>(o: T): T => { if ((o as THREE.Material).isMaterial) mats.push(o as THREE.Material); else geos.push(o as THREE.BufferGeometry); return o; };
  const L = (x: number, z: number): [number, number] => [x - def.x, z - def.z];
  const cy = Math.cos(cave.yaw), sy = Math.sin(cave.yaw);
  /** Entrance-local (u across, w outward) -> world. */
  const at = (u: number, w: number): [number, number] => [cave.x + u * cy + w * sy, cave.z - u * sy + w * cy];
  const land = (x: number, z: number): number => Math.max(groundY(x, z), cave.padY - 0.2);
  const mark = <T extends THREE.Object3D>(o: T, parent: THREE.Object3D = group): T => { o.userData.skipAutoShadow = true; o.frustumCulled = false; parent.add(o); return o; };
  let triangles = 0;
  const countTris = (g: THREE.BufferGeometry, n = 1): void => { triangles += (g.index ? g.index.count / 3 : g.getAttribute('position').count / 3) * n; };

  // ── The beam: from the crown of the massif up past the peak. ──
  const crownY = cave.padY + m.height * 1.15, [bx, bz] = at(0, -m.depth * 0.55);
  const beamGeo = own(new THREE.CylinderGeometry(1.35, 0.85, BEAM_HEIGHT, tier.beamSeg, 1, true));
  const beamMat = own(new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uIntensity: { value: 0.3 }, uH: { value: BEAM_HEIGHT }, uColA: { value: new THREE.Color(0xc6fff0) }, uColB: { value: new THREE.Color(0x9d86ff) } },
    vertexShader: BEAM_VS, fragmentShader: BEAM_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  }));
  const beam = mark(new THREE.Mesh(beamGeo, beamMat)); const [lbx, lbz] = L(bx, bz); beam.position.set(lbx, crownY + BEAM_HEIGHT / 2 - 2, lbz); beam.renderOrder = 5;
  countTris(beamGeo);

  // ── The glow in the throat: a cold violet-green mist across the opening, just inside the lip. ──
  const mistGeo = own(new THREE.PlaneGeometry(m.halfW * 2.0, m.height * 0.98));
  const mistMat = own(new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uIntensity: { value: 0.55 }, uColA: { value: new THREE.Color(0x5fe8c4) }, uColB: { value: new THREE.Color(0x8a6bff) } },
    vertexShader: MIST_VS, fragmentShader: MIST_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  }));
  const mist = mark(new THREE.Mesh(mistGeo, mistMat)); const [mx, mz] = at(0, -3.2); const [lmx, lmz] = L(mx, mz);
  mist.position.set(lmx, cave.padY + m.height * 0.49, lmz); mist.rotation.y = cave.yaw; mist.renderOrder = 4;
  countTris(mistGeo);

  // ── Braziers flanking the mouth and the way up, burning cold fire. ──
  const brazierSpots: { x: number; z: number; s: number }[] = [];
  const bSpec: [number, number, number][] = [[-(m.halfW + 2.4), 4.5, 1.35], [m.halfW + 2.4, 4.5, 1.35], [-6.4, 14, 1.05], [6.4, 14, 1.05], [-6.4, 24, 0.95], [6.4, 24, 0.95]];
  for (const [u, w, s] of bSpec.slice(0, tier.braziers)) { const [x, z] = at(u, w); brazierSpots.push({ x, z, s }); }
  const flameBase: THREE.Matrix4[] = [], m4 = new THREE.Matrix4(), qn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), sc = new THREE.Vector3(), ps = new THREE.Vector3();
  const postMats: THREE.Matrix4[] = [];
  const haloP: number[] = [], haloC: number[] = [], haloS: number[] = [], haloR: number[] = [];
  const halo = (x: number, y: number, z: number, hex: number, size: number, alpha: number, flick: number, speed: number, n: number): void => {
    const c = new THREE.Color(hex); haloP.push(x, y, z); haloC.push(c.r, c.g, c.b); haloS.push(size); haloR.push(hash(n, 3, sd), flick, speed * (0.8 + 0.5 * hash(n, 4, sd)), alpha);
  };
  brazierSpots.forEach((b, i) => {
    const y = land(b.x, b.z), [lx, lz] = L(b.x, b.z);
    postMats.push(m4.clone().compose(ps.set(lx, y - 0.05, lz), qn.setFromAxisAngle(up, i * 1.3), sc.setScalar(b.s)));
    flameBase.push(m4.clone().compose(ps.set(lx, y + 4.2 * b.s, lz), qn.identity(), sc.set(0.9 * b.s, 1.9 * b.s, 0.9 * b.s)));
    halo(lx, y + 4.9 * b.s, lz, i % 2 ? 0xa88cff : 0x8fffe4, 9 * b.s, 0.75, 0.25, 6, i);
  });
  const postGeo = own(brazierPostGeometry()), postMat = own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.1 }));
  const posts = new THREE.InstancedMesh(postGeo, postMat, postMats.length); postMats.forEach((x, i) => posts.setMatrixAt(i, x)); mark(posts); countTris(postGeo, postMats.length);
  const flameGeo = own(new THREE.ConeGeometry(0.5, 1.4, 7, 1, true).translate(0, 0.7, 0));
  const flames = new THREE.InstancedMesh(flameGeo, own(new THREE.MeshBasicMaterial({ color: 0x9ffbe6, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })), flameBase.length);
  flameBase.forEach((x, i) => flames.setMatrixAt(i, x)); mark(flames); flames.renderOrder = 3; countTris(flameGeo, flameBase.length);

  // ── The colonnade along the approach. ──
  const cols = summitColonnade(def).slice().sort((a, b) => a.w - b.w || a.side - b.side).slice(0, tier.columns);
  const stone = own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 }));
  const lists = new Map<AltarPieceName, THREE.Matrix4[]>();
  const put = (name: AltarPieceName, mm: THREE.Matrix4): void => { const l = lists.get(name); if (l) l.push(mm); else lists.set(name, [mm]); };
  const fullName: AltarPieceName = tier.fullColumns ? 'pillar' : 'pillar_lo';
  cols.forEach((c, i) => {
    const y = groundY(c.x, c.z) - 0.14, [lx, lz] = L(c.x, c.z);
    qn.setFromAxisAngle(up, c.yaw);
    if (c.variant === 'full') put(fullName, m4.clone().compose(ps.set(lx, y, lz), qn.clone(), sc.setScalar(1)));
    else if (c.variant === 'lean') {
      const dir = cave.yaw + (c.side > 0 ? 1.2 : -1.2), ax = new THREE.Vector3(-Math.sin(dir), 0, Math.cos(dir)).normalize();
      qn.premultiply(new THREE.Quaternion().setFromAxisAngle(ax, 0.1 + 0.04 * hash(i, 5, sd)));
      put(fullName, m4.clone().compose(ps.set(lx, y, lz), qn.clone(), sc.setScalar(1)));
    } else {
      put(c.variant, m4.clone().compose(ps.set(lx, y, lz), qn.clone(), sc.setScalar(1)));
      if (c.variant === 'stump_b') {   // its top lies in front of the stump, pointing along the way down
        const d = new THREE.Vector3(Math.sin(cave.yaw), 0, Math.cos(cave.yaw)).applyAxisAngle(up, c.side * 0.5);
        const qq = new THREE.Quaternion().setFromUnitVectors(up, d.normalize());
        put('top_a', m4.clone().compose(ps.set(lx + d.x * 2.2, groundY(c.x + d.x * 2.2, c.z + d.z * 2.2) + 1.1, lz + d.z * 2.2), qq, sc.setScalar(1)));
      }
      for (let j = 0; j < 2; j++) { const a = hash(i, 10 + j, sd) * TAU, r = 2.4 + 1.6 * hash(i, 12 + j, sd); put('drum', m4.clone().compose(ps.set(lx + Math.cos(a) * r, groundY(c.x + Math.cos(a) * r, c.z + Math.sin(a) * r) + 0.1, lz + Math.sin(a) * r), qn.setFromAxisAngle(up, a), sc.setScalar(0.8 + 0.3 * hash(i, 14 + j, sd)))); }
    }
  });
  for (const [name, list] of lists) {
    const g = own(altarPiece(name)), im = new THREE.InstancedMesh(g, stone, list.length);
    list.forEach((x, i) => im.setMatrixAt(i, x)); mark(im); countTris(g, list.length);
  }

  // ── Rubble round the columns. ──
  if (tier.rubble) {
    const g = own(new THREE.IcosahedronGeometry(1, 1)), p = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 0.72 + 0.5 * hash(Math.round(x * 20), Math.round(y * 20), Math.round(z * 20)); p.setXYZ(i, x * k * 1.1, Math.max(-0.2, y * k * 0.7), z * k); }
    const gg = own(paint(flat(g), '#8d9086', 0.12));
    const im = new THREE.InstancedMesh(gg, own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 })), tier.rubble);
    for (let i = 0; i < tier.rubble; i++) {
      const c = cols.length ? cols[i % cols.length]! : null, a = hash(i, 20, sd) * TAU, r = 1.6 + 4 * hash(i, 21, sd);
      const x = (c ? c.x : cave.x) + Math.cos(a) * r, z = (c ? c.z : cave.z) + Math.sin(a) * r, s = 0.25 + 0.9 * Math.pow(hash(i, 22, sd), 1.7), [lx, lz] = L(x, z);
      im.setMatrixAt(i, m4.compose(ps.set(lx, land(x, z) - 0.05 * s, lz), qn.setFromAxisAngle(up, hash(i, 23, sd) * TAU), sc.set(s, s * 0.8, s)));
    }
    mark(im); countTris(gg, tier.rubble);
  }

  // ── The worn path of pale flagstones, and bones beside it. ──
  const stoneGeo = own(paint(new THREE.BoxGeometry(1, 0.14, 1).translate(0, 0.05, 0), '#aaa99a', 0.12));
  const flags = new THREE.InstancedMesh(stoneGeo, own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 })), tier.stones);
  const wobble = (w: number): number => Math.sin(w * 0.11 + 1) * 2.2 + Math.sin(w * 0.04) * 3;
  const reach = SUMMIT_PLAZA.ahead + SUMMIT_PLAZA.r + 24;
  for (let i = 0; i < tier.stones; i++) {
    const w = 2.5 + (i / tier.stones) * (reach - 2.5) + (hash(i, 30, sd) - 0.5) * 0.7, u = wobble(w) * Math.min(1, w / 24) + (hash(i, 31, sd) - 0.5) * (2.1 + w * 0.02) * (i % 2 ? 1 : -1) * 0.5 + (i % 2 ? 0.8 : -0.8);
    const [x, z] = at(u, w), [lx, lz] = L(x, z), s = 0.55 + 0.5 * hash(i, 32, sd);
    flags.setMatrixAt(i, m4.compose(ps.set(lx, land(x, z) + 0.01, lz), qn.setFromAxisAngle(up, hash(i, 33, sd) * TAU), sc.set(s, 0.8 + 0.5 * hash(i, 34, sd), s * (0.7 + 0.4 * hash(i, 35, sd)))));
  }
  mark(flags); countTris(stoneGeo, tier.stones);
  if (tier.bones) {
    const bg = own(boneGeometry()), sg = own(skullGeometry()), bm = own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
    const nb = tier.bones, nsk = Math.max(2, Math.round(nb / 5));
    const bi = new THREE.InstancedMesh(bg, bm, nb), si = new THREE.InstancedMesh(sg, bm, nsk);
    for (let i = 0; i < nb + nsk; i++) {
      const w = 6 + hash(i, 40, sd) * (reach - 6), u = (hash(i, 41, sd) < 0.5 ? -1 : 1) * (2.6 + 5 * hash(i, 42, sd)) + wobble(w) * 0.5, [x, z] = at(u, w), [lx, lz] = L(x, z);
      const mm = m4.compose(ps.set(lx, land(x, z) + 0.02, lz), qn.setFromAxisAngle(up, hash(i, 43, sd) * TAU), sc.setScalar(1.2 + 0.5 * hash(i, 44, sd)));
      if (i < nb) bi.setMatrixAt(i, mm); else si.setMatrixAt(i - nb, mm);
    }
    mark(bi); mark(si); countTris(bg, nb); countTris(sg, nsk);
  }

  // ── Halos: round the crown, the throat and the braziers (one points draw). ──
  { const [lx, lz] = L(bx, bz); halo(lx, crownY + 1, lz, 0x9be8d6, 46, 0.22, 0.15, 1.5, 90); }
  { const [lx, lz] = L(...at(0, 1.5)); halo(lx, cave.padY + m.height * 0.35, lz, 0x7bf0d0, 26, 0.3, 0.2, 2, 91); }
  const hg = own(new THREE.BufferGeometry());
  hg.setAttribute('position', new THREE.Float32BufferAttribute(haloP, 3)); hg.setAttribute('aColor', new THREE.Float32BufferAttribute(haloC, 3)); hg.setAttribute('aSize', new THREE.Float32BufferAttribute(haloS, 1)); hg.setAttribute('aRand', new THREE.Float32BufferAttribute(haloR, 4));
  const haloMat = own(new THREE.ShaderMaterial({ uniforms: { uTime: { value: 0 }, uScale: { value: 900 } }, vertexShader: HALO_VS, fragmentShader: HALO_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  const halos = mark(new THREE.Points(hg, haloMat)); halos.renderOrder = 6;

  // The detailed pieces (everything but the beam, the throat glow and the crown halo) are only drawn when the camera is near the island.
  const detail = [posts, flames, flags, ...group.children.filter(o => (o as THREE.InstancedMesh).isInstancedMesh && o !== posts && o !== flames && o !== flags)];
  const flameTmp = new THREE.Matrix4(), v = new THREE.Vector3(), q2 = new THREE.Quaternion(), s2 = new THREE.Vector3(), p2 = new THREE.Vector3();
  const stats: SummitStats = { tier, columns: cols.length, braziers: brazierSpots.length, stones: tier.stones, bones: tier.bones, triangles: Math.round(triangles) };
  void texs;

  const view: SummitView = {
    name: 'altar-summit', group, stats,
    update(c: IslandExtraCtx): void {
      const night = 1 - smooth(0.12, 0.6, c.daylight), t = c.t;
      beamMat.uniforms.uTime!.value = t; beamMat.uniforms.uIntensity!.value = 0.2 + 0.5 * night;
      mistMat.uniforms.uTime!.value = t; mistMat.uniforms.uIntensity!.value = 0.4 + 0.45 * night;
      haloMat.uniforms.uTime!.value = t;
      const sw = typeof window !== 'undefined' ? window.innerHeight * 0.5 / Math.tan(THREE.MathUtils.degToRad(50) / 2) : 900; haloMat.uniforms.uScale!.value = sw;
      for (const o of detail) o.visible = c.close;
      if (c.close) {
        flameBase.forEach((b, i) => {
          b.decompose(p2, q2, v); const fl = 1 + Math.sin(t * 8 + i * 3) * 0.12 + Math.sin(t * 19 + i) * 0.07;
          flames.setMatrixAt(i, flameTmp.compose(p2, q2.setFromAxisAngle(up, t * 1.5 + i), s2.set(v.x * (0.95 + 0.1 * Math.sin(t * 7 + i)), v.y * fl, v.z * (0.95 + 0.1 * Math.cos(t * 6 + i)))));
        });
        flames.instanceMatrix.needsUpdate = true;
      }
    },
    dispose(): void {
      geos.forEach(g => g.dispose()); mats.forEach(m => m.dispose());
      group.traverse(o => { if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose(); });
      group.removeFromParent(); group.clear();
    },
  };
  return view;
}

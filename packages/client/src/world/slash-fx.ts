// Bright additive slash trails for melee swings, anchored to the real blade: every frame of the strike window the blade root
// and tip of the carried weapon prop are sampled in world space (props carry `geometry.userData.blade`, see characters/swords.ts)
// and drawn as a three-row ribbon (coloured edge fading to a white core), ~0.2 s life, then a small spark burst. If the blade
// cannot be found the fixed fan of slash-plan.ts is used. Pooled: a few ribbon meshes, one spark Points object, shared material;
// nothing is allocated per swing. The caller adds `group` to the scene and calls update(dt).
import * as THREE from 'three';
import type { WeaponDef } from '@ahoy/shared';
import type { Character } from './characters';
import type { Quality } from '../state/store';
import { bladeAnchors } from './characters/swords';
import { columnFade, columnRows, fanAnchors, isSlashPose, slashStyle, strikeWindow, type SlashPose, type SlashStyle, type V3 } from './slash-plan';

const ROWS = 3;
interface Sample { b: V3; t: V3; at: number }
interface Session {
  on: boolean; mesh: THREE.Mesh; geo: THREE.BufferGeometry; pos: Float32Array; col: Float32Array;
  ch: Character | null; blade: THREE.Mesh | null; pose: SlashPose; style: SlashStyle; reach: number;
  clock: number; start: number; end: number; samples: Sample[]; sparked: boolean; edge: THREE.Color; core: THREE.Color;
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Color();

/** The visible weapon prop on a figure: a plain mesh child of the root whose geometry knows its blade anchors. */
export function findBlade(ch: Character): THREE.Mesh | null {
  for (const o of ch.root.children) { const m = o as THREE.Mesh; if (m.isMesh && m.visible && m.geometry && bladeAnchors(m.geometry)) return m; }
  return null;
}

export class SlashFx {
  readonly group = new THREE.Group();
  private sessions: Session[] = [];
  private mat: THREE.MeshBasicMaterial;
  private maxCols: number;
  private sparkGeo: THREE.BufferGeometry; private sparkMat: THREE.PointsMaterial; private sparkPts: THREE.Points;
  private sp: { x: number; y: number; z: number; vx: number; vy: number; vz: number; age: number; life: number; r: number; g: number; b: number; on: boolean }[] = [];
  private cursor = 0;
  private disposed = false;

  constructor(quality: Quality = 'high') {
    this.group.name = 'slash-fx';
    const low = quality === 'low';
    this.maxCols = low ? 12 : 22;
    this.mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false });
    for (let i = 0; i < (low ? 2 : 4); i++) {
      const n = this.maxCols * ROWS, pos = new Float32Array(n * 3), col = new Float32Array(n * 4), idx: number[] = [];
      for (let c = 0; c < this.maxCols - 1; c++) for (let r = 0; r < ROWS - 1; r++) { const a = c * ROWS + r, b = a + 1, d = a + ROWS, e = d + 1; idx.push(a, b, e, a, e, d); }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 4).setUsage(THREE.DynamicDrawUsage));
      geo.setIndex(idx); geo.setDrawRange(0, 0);
      const mesh = new THREE.Mesh(geo, this.mat); mesh.frustumCulled = false; mesh.renderOrder = 6; mesh.visible = false; this.group.add(mesh);
      this.sessions.push({ on: false, mesh, geo, pos, col, ch: null, blade: null, pose: 'slash', style: slashStyle(0, 1, 1), reach: 1.4, clock: 0, start: 0, end: 0, samples: [], sparked: false, edge: new THREE.Color(), core: new THREE.Color() });
    }
    const ns = low ? 0 : 48;
    this.sparkGeo = new THREE.BufferGeometry();
    this.sparkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ns * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.sparkGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(ns * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.sparkMat = new THREE.PointsMaterial({ size: 0.07, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false });
    this.sparkPts = new THREE.Points(this.sparkGeo, this.sparkMat); this.sparkPts.frustumCulled = false; this.sparkPts.renderOrder = 7; this.sparkPts.visible = false; this.group.add(this.sparkPts);
    for (let i = 0; i < ns; i++) this.sp.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 1, r: 1, g: 1, b: 1, on: false });
  }

  /** A melee swing starts now (call from the attack clip hook). Fists, guns and unknown clips are ignored. */
  start(ch: Character, w: Pick<WeaponDef, 'kind' | 'family' | 'tier' | 'reach' | 'comboLength'>, comboIndex: number, clip: { pose: string; sec: number }): void {
    if (this.disposed || w.kind !== 'melee' || w.family === 'fists' || !isSlashPose(clip.pose)) return;
    let s = this.sessions.find((x) => !x.on);
    if (!s) s = this.sessions.reduce((a, b) => (a.clock > b.clock ? a : b));   // all busy: recycle the oldest
    const win = strikeWindow(clip.pose, clip.sec);
    s.on = true; s.ch = ch; s.blade = null; s.pose = clip.pose; s.style = slashStyle(comboIndex, w.comboLength, w.tier); s.reach = w.reach;
    s.clock = 0; s.start = win.start; s.end = win.end; s.samples.length = 0; s.sparked = false;
    s.edge.setHex(s.style.edge); s.core.setHex(s.style.core); s.mesh.visible = true;
  }

  /** Active trails (tests / budget). */
  active(): number { let n = 0; for (const s of this.sessions) if (s.on) n++; return n; }

  update(dt: number): void {
    if (this.disposed) return;
    for (const s of this.sessions) if (s.on) this.step(s, dt);
    this.stepSparks(dt);
  }

  private sample(s: Session): Sample | null {
    const ch = s.ch; if (!ch || !ch.root.parent) return null;
    if (!s.blade || !s.blade.visible || s.blade.parent !== ch.root) s.blade = findBlade(ch);
    ch.root.updateWorldMatrix(true, false);
    const a = s.blade ? bladeAnchors(s.blade.geometry) : null;
    if (s.blade && a) {
      s.blade.updateWorldMatrix(false, false);
      _a.set(...a.base).applyMatrix4(s.blade.matrixWorld); _b.set(...a.tip).applyMatrix4(s.blade.matrixWorld);
    } else {
      const f = fanAnchors(s.pose, s.style.step, (s.clock - s.start) / Math.max(1e-3, s.end - s.start), s.reach);
      _a.set(...f.base).applyMatrix4(ch.root.matrixWorld); _b.set(...f.tip).applyMatrix4(ch.root.matrixWorld);
    }
    return { b: [_a.x, _a.y, _a.z], t: [_b.x, _b.y, _b.z], at: s.clock };
  }

  private step(s: Session, dt: number): void {
    s.clock += dt;
    if (s.clock >= s.start && s.clock <= s.end + dt) {
      const sm = this.sample(s);
      if (sm) {
        const prev = s.samples[0];
        // A weapon snapping from the sheath to the hand is not a swing: restart the ribbon.
        if (prev && Math.hypot(sm.t[0] - prev.t[0], sm.t[1] - prev.t[1], sm.t[2] - prev.t[2]) > 2.2) s.samples.length = 0;
        s.samples.unshift(sm); if (s.samples.length > this.maxCols) s.samples.length = this.maxCols;
      }
    }
    // Spark burst where the cut ended.
    if (!s.sparked && s.clock > s.end && s.samples.length) { s.sparked = true; this.burst(s); }
    while (s.samples.length && s.clock - s.samples[s.samples.length - 1].at > s.style.life) s.samples.pop();
    if (!s.samples.length && s.clock > s.end) { s.on = false; s.mesh.visible = false; s.ch = null; s.blade = null; s.geo.setDrawRange(0, 0); return; }
    this.build(s);
  }

  private build(s: Session): void {
    const n = s.samples.length;
    if (n < 2) { s.geo.setDrawRange(0, 0); return; }
    const { pos, col } = s;
    for (let i = 0; i < n; i++) {
      const sm = s.samples[i], age = s.clock - sm.at, f = columnFade(age, s.style.life) * s.style.alpha;
      const rows = columnRows(s.pose, sm.b, sm.t, Math.min(1, age / s.style.life), s.style.width);
      for (let r = 0; r < ROWS; r++) {
        const v = (i * ROWS + r), p = rows.pts[r];
        pos[v * 3] = p[0]; pos[v * 3 + 1] = p[1]; pos[v * 3 + 2] = p[2];
        // Outer row white-hot, inner rows the combo colour.
        const hot = r === 1 && s.pose !== 'slash' ? 1 : r === 2 && s.pose === 'slash' ? 1 : r === 1 ? 0.25 : 0;
        _c.copy(s.edge).lerp(s.core, hot);
        col[v * 4] = _c.r; col[v * 4 + 1] = _c.g; col[v * 4 + 2] = _c.b; col[v * 4 + 3] = rows.alpha[r] * f;
      }
    }
    s.geo.getAttribute('position').needsUpdate = true; s.geo.getAttribute('color').needsUpdate = true;
    s.geo.setDrawRange(0, (n - 1) * (ROWS - 1) * 6);
  }

  private burst(s: Session): void {
    const n = Math.min(s.style.sparks, this.sp.length); if (!n) return;
    const tip = s.samples[0].t, e = s.samples[Math.min(2, s.samples.length - 1)].t;
    const dx = tip[0] - e[0], dy = tip[1] - e[1], dz = tip[2] - e[2], dl = Math.hypot(dx, dy, dz) || 1;
    const seed = s.style.step * 7.3 + s.clock * 31;
    for (let i = 0; i < n; i++) {
      const p = this.sp[this.cursor]; this.cursor = (this.cursor + 1) % this.sp.length;
      const a = Math.sin(seed + i * 12.9898) * 43758.5453, r1 = a - Math.floor(a), b = Math.sin(seed * 1.7 + i * 78.233) * 12543.31, r2 = b - Math.floor(b);
      const k = 1.5 + 2.5 * r1, th = r2 * Math.PI * 2;
      p.on = true; p.age = 0; p.life = 0.2 + 0.2 * r1; p.x = tip[0]; p.y = tip[1]; p.z = tip[2];
      p.vx = dx / dl * k * 0.8 + Math.cos(th) * k * 0.6; p.vy = dy / dl * k * 0.8 + Math.sin(th) * k * 0.6 + 0.6; p.vz = dz / dl * k * 0.8 + Math.sin(th * 1.3) * k * 0.6;
      _c.set(s.style.core).lerp(_c.set(s.style.edge), r2 * 0.6); p.r = _c.r; p.g = _c.g; p.b = _c.b;
    }
  }

  private stepSparks(dt: number): void {
    if (!this.sp.length) return;
    const pos = this.sparkGeo.getAttribute('position') as THREE.BufferAttribute, col = this.sparkGeo.getAttribute('color') as THREE.BufferAttribute;
    let any = false;
    this.sp.forEach((p, i) => {
      if (p.on) { p.age += dt; if (p.age >= p.life) p.on = false; else { p.vy -= 7 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; any = true; } }
      const f = p.on ? 1 - p.age / p.life : 0;
      pos.setXYZ(i, p.x, p.on ? p.y : -999, p.z); col.setXYZ(i, p.r * f, p.g * f, p.b * f);
    });
    this.sparkPts.visible = any;
    if (any) { pos.needsUpdate = true; col.needsUpdate = true; }
  }

  dispose(): void {
    this.disposed = true;
    for (const s of this.sessions) { s.geo.dispose(); this.group.remove(s.mesh); s.ch = null; s.blade = null; }
    this.mat.dispose(); this.sparkGeo.dispose(); this.sparkMat.dispose(); this.group.remove(this.sparkPts);
  }
}

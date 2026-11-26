// Moored ships: mooring lines to posts on the pier, rope fenders along the hull, a gangplank to the planking, a stern
// lantern that glows at dusk, and a calmer ride. Everything follows the server's berth (shared docking.ts), so what you see
// lines up with where crew step ashore. Rendering is unverified in a real browser; the geometry helpers below are tested.
import * as THREE from 'three';
import { berthFor, islandById, pierOf, type DockSide, type IslandDef, type ShipPublic } from '@ahoy/shared';
import type { ShipVisual } from './ships';
import { currentDaylight, glowTexture } from './settlements';

export interface Vec3 { x: number; y: number; z: number }

/** A hanging rope from `a` to `b`: a parabola that sags `sag` metres below the straight line at its middle. Pure. */
export function ropeCurve(a: Vec3, b: Vec3, sag: number, segments = 10): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t - sag * 4 * t * (1 - t), z: a.z + (b.z - a.z) * t });
  }
  return out;
}

/** Pier-local (u across to the right, v seaward along the pier, height y) to world coordinates. Pure. */
export function pierToWorld(pier: { x: number; z: number; yaw: number }, u: number, v: number, y: number): Vec3 {
  const sin = Math.sin(pier.yaw), cos = Math.cos(pier.yaw);
  return { x: pier.x + u * cos + v * sin, y, z: pier.z - u * sin + v * cos };
}

export interface MooringPlan {
  /** Post tops on the pier edge facing the ship (bow and stern lines). */
  posts: [Vec3, Vec3];
  /** Hull cleat positions in ship-body-local coordinates (bow, stern). */
  cleats: [Vec3, Vec3];
  /** Fender positions in ship-body-local coordinates. */
  fenders: Vec3[];
  /** Gangplank ends: on the ship deck (body-local) and on the pier planking (world). */
  gangShip: Vec3;
  gangPier: Vec3;
  /** Stern lantern, body-local. */
  lantern: Vec3;
}

/**
 * Where everything goes for a ship moored on `side` of an island's pier. The pier is on the ship's `-side` (the ship lies on
 * the pier's `side`), so cleats and fenders are on the ship's local x = -side * half-beam. Pure.
 */
export function planMooring(def: IslandDef, shipClass: ShipPublic['shipClass'], side: DockSide, hull: { length: number; halfBeamAt(z: number): number; deckAt(z: number): number }): MooringPlan | null {
  const pier = pierOf(def), berth = berthFor(def, shipClass, side);
  if (!pier || !berth) return null;
  // The ship's centre sits at pier-local v = along (recovered from the berth: its distance seaward of the pier middle).
  const fx = Math.sin(pier.yaw), fz = Math.cos(pier.yaw);
  const along = (berth.x - pier.x) * fx + (berth.z - pier.z) * fz;
  const L = hull.length, toward = -side;
  const edge = side * (pier.w / 2);
  const postV = (z: number) => Math.max(-pier.d / 2 + 1, Math.min(pier.d / 2 - 1, along + z));
  const bowZ = L * 0.34, sternZ = -L * 0.34;
  const post = (z: number): Vec3 => pierToWorld(pier, edge, postV(z), pier.y + 0.45);
  const cleat = (z: number): Vec3 => ({ x: toward * hull.halfBeamAt(z) * 0.96, y: hull.deckAt(z) + 0.1, z });
  const fenders = [-0.3, 0, 0.3].map(f => ({ x: toward * hull.halfBeamAt(L * f) * 0.99, y: hull.deckAt(L * f) - 0.35, z: L * f }));
  const lv = (berth.landing.x - pier.x) * fx + (berth.landing.z - pier.z) * fz;
  const zl = Math.max(-L * 0.3, Math.min(L * 0.3, lv - along));
  return {
    posts: [post(bowZ), post(sternZ)],
    cleats: [cleat(bowZ), cleat(sternZ)],
    fenders,
    gangShip: { x: toward * hull.halfBeamAt(zl) * 0.9, y: hull.deckAt(zl) + 0.1, z: zl },
    gangPier: pierToWorld(pier, side * (pier.w / 2 - 0.25), along + zl, pier.y + 0.06),
    lantern: { x: 0, y: hull.deckAt(sternZ) + 2.1, z: sternZ },
  };
}

/** Lantern strength 0..1 from daylight 0..1 (off in daytime, full at night). Pure. */
export function lanternGlow(daylight: number): number {
  const d = Number.isFinite(daylight) ? Math.max(0, Math.min(1, daylight)) : 1; // unknown light counts as day
  return d > 0.65 ? 0 : d < 0.3 ? 1 : Math.min(1, (0.65 - d) / 0.35);
}

// ───────── Rendering ─────────

const ROPE = new THREE.LineBasicMaterial({ color: 0x8a6b3d });
const POST = new THREE.MeshLambertMaterial({ color: 0x5a4028 });
const FENDER = new THREE.MeshLambertMaterial({ color: 0x3a2e24 });
const PLANK = new THREE.MeshLambertMaterial({ color: 0xb08a58 });
const LANTERN = new THREE.MeshBasicMaterial({ color: 0xffcf7a, transparent: true });
const postGeo = new THREE.CylinderGeometry(0.14, 0.17, 0.9, 6);
const fenderGeo = new THREE.SphereGeometry(0.34, 7, 5);
const plankGeo = new THREE.BoxGeometry(1, 1, 1);
const lanternGeo = new THREE.BoxGeometry(0.26, 0.36, 0.26);

interface Entry {
  key: string;
  plan: MooringPlan;
  group: THREE.Group;
  ropes: THREE.Line[];
  plank: THREE.Mesh;
  onBody: THREE.Object3D[];
  glow: THREE.Sprite;
  lantern: THREE.Mesh;
  vis: ShipVisual;
}

export interface MooringShip { data: ShipPublic; vis: ShipVisual }

export class MooringLayer {
  private entries = new Map<string, Entry>();
  private tmp = new THREE.Vector3();
  constructor(private scene: THREE.Scene) {}

  /** Call once per frame with every ship the renderer holds. */
  sync(ships: Iterable<MooringShip>, t: number, dt: number): void {
    const seen = new Set<string>();
    const night = lanternGlow(currentDaylight());
    for (const s of ships) {
      const dk = s.data.docked;
      s.vis.setMoored(!!dk);
      if (!dk || s.data.sinking) continue;
      const def = islandById(dk.islandId);
      if (!def) continue;
      const key = `${dk.islandId}|${dk.side}|${s.data.shipClass}`;
      let e = this.entries.get(s.data.id);
      if (e && (e.key !== key || e.vis !== s.vis)) { this.drop(s.data.id); e = undefined; }
      if (!e) {
        const plan = planMooring(def, s.data.shipClass, dk.side, s.vis);
        if (!plan) continue;
        e = this.build(key, plan, s.vis);
        this.entries.set(s.data.id, e);
      }
      seen.add(s.data.id);
      this.update(e, dk.moored, night, t, dt);
    }
    for (const id of [...this.entries.keys()]) if (!seen.has(id)) this.drop(id);
  }

  private build(key: string, plan: MooringPlan, vis: ShipVisual): Entry {
    const group = new THREE.Group();
    group.name = 'mooring';
    this.scene.add(group);
    const ropes: THREE.Line[] = [];
    for (let i = 0; i < 2; i++) {
      const post = new THREE.Mesh(postGeo, POST);
      post.position.set(plan.posts[i].x, plan.posts[i].y - 0.45, plan.posts[i].z);
      group.add(post);
      const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(11 * 3), 3));
      const line = new THREE.Line(geo, ROPE);
      line.frustumCulled = false;
      group.add(line);
      ropes.push(line);
    }
    const plank = new THREE.Mesh(plankGeo, PLANK);
    group.add(plank);
    const onBody: THREE.Object3D[] = [];
    for (const f of plan.fenders) {
      const m = new THREE.Mesh(fenderGeo, FENDER);
      m.position.set(f.x, f.y, f.z);
      vis.body.add(m); onBody.push(m);
    }
    const lantern = new THREE.Mesh(lanternGeo, LANTERN.clone());
    lantern.position.set(plan.lantern.x, plan.lantern.y, plan.lantern.z);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: 0xffc766, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
    glow.scale.setScalar(5);
    glow.position.copy(lantern.position);
    vis.body.add(lantern, glow); onBody.push(lantern, glow);
    return { key, plan, group, ropes, plank, onBody, glow, lantern, vis };
  }

  private update(e: Entry, moored: boolean, night: number, t: number, dt: number): void {
    void dt;
    const a = this.tmp;
    for (let i = 0; i < 2; i++) {
      const c = e.plan.cleats[i];
      a.set(c.x, c.y, c.z);
      e.vis.body.localToWorld(a);
      const sag = moored ? 0.18 : 0.9 + 0.25 * Math.sin(t * 2.1 + i);
      const pts = ropeCurve({ x: a.x, y: a.y, z: a.z }, e.plan.posts[i], sag);
      const attr = e.ropes[i].geometry.getAttribute('position') as THREE.BufferAttribute;
      pts.forEach((p, k) => attr.setXYZ(k, p.x, p.y, p.z));
      attr.needsUpdate = true;
    }
    // Gangplank between the deck and the planking (only once the ship has arrived; it is run out as she ties up).
    const g = e.plan.gangShip;
    a.set(g.x, g.y, g.z);
    e.vis.body.localToWorld(a);
    const pier = e.plan.gangPier;
    e.plank.visible = moored;
    if (moored) {
      const dx = pier.x - a.x, dy = pier.y - a.y, dz = pier.z - a.z, len = Math.hypot(dx, dy, dz) || 1;
      e.plank.position.set((a.x + pier.x) / 2, (a.y + pier.y) / 2, (a.z + pier.z) / 2);
      e.plank.scale.set(0.9, 0.08, len);
      e.plank.lookAt(pier.x, pier.y, pier.z);
    }
    const mat = e.glow.material as THREE.SpriteMaterial;
    mat.opacity = night * 0.9 * (0.9 + 0.1 * Math.sin(t * 7 + e.plan.lantern.z));
    e.glow.visible = night > 0.02;
    (e.lantern.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.65 * night;
  }

  private drop(id: string): void {
    const e = this.entries.get(id);
    if (!e) return;
    for (const o of e.onBody) {
      o.removeFromParent();
      if (o instanceof THREE.Sprite) o.material.dispose();
      else if (o instanceof THREE.Mesh && o === e.lantern) (o.material as THREE.Material).dispose();
    }
    for (const r of e.ropes) r.geometry.dispose();
    e.group.removeFromParent();
    this.entries.delete(id);
  }

  dispose(): void { for (const id of [...this.entries.keys()]) this.drop(id); }
}

// v4 Phase C (docs/v4-onboard-design.md §3.5–3.6, lane C3): low-poly deck props and patch-point markers.
//  - Ammo crate (all tiers), cargo hatch + food store (coastal_cutter and up): placed by shared deckPropsFor(class),
//    feet on the walkable surface (DeckLayout.surfaceAt), so the walker's prop circles and the meshes agree.
//  - Patch-point markers: one pulsing ring + bobbing arrow per hole at shared patchPoint(layout, hole), only while you
//    are in on-board view on this ship (they show where "F: Patch hole" is offered).
// Cheap by construction: the props of a class are merged once into 3 geometries (wood / dark wood / iron) shared by
// every ship of that class, so a ship costs 3 draw calls plus one ring and one arrow per hole while on board.
//
// ───────── Wiring (lane C2, entities.ts) ─────────
//   import { DeckProps } from './deck-props';
//   interface ShipEntity { …; props: DeckProps | null }
//   // where the visual is created (player ships; NPC ships may skip it):
//   e.props = new DeckProps(s.shipClass, vis.deck);           // vis.deck = the body-synced deck group (crew figures)
//   // every frame in animateShip(), after vis.setFade(eased):
//   e.props?.setFade(eased);                                  // vis.deck is outside the body's MaterialFader
//   e.props?.update(s, isOwnShip && onboard.view === 'onboard');
//   // removeShip(), before e.vis.dispose():
//   e.props?.dispose();
// A changed ship class (upgrade between voyages) needs a new DeckProps: dispose the old one and construct again.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { deckLayoutFor, deckPropsFor, patchPoint, type DeckSpot, type Hole, type ShipClassId, type ShipPublic } from '@ahoy/shared';
import { MaterialFader } from './fade';
import { PALETTE } from './palette';

// ───────── Shared geometry (per class) and materials ─────────

interface PropGeo { wood: THREE.BufferGeometry | null; dark: THREE.BufferGeometry | null; iron: THREE.BufferGeometry | null }

const geoCache = new Map<ShipClassId, PropGeo>();
let mats: { wood: THREE.Material; dark: THREE.Material; iron: THREE.Material } | null = null;

function materials() {
  if (!mats) {
    const lambert = (color: THREE.ColorRepresentation) => new THREE.MeshLambertMaterial({ color, flatShading: true });
    mats = { wood: lambert(PALETTE.woodLight), dark: lambert('#24160b'), iron: lambert(PALETTE.metal) };
  }
  return mats;
}

/** Part geometry in prop-local space (origin on the deck under the prop, +Z = prop forward). */
function part(g: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.BufferGeometry {
  if (rx) g.rotateX(rx);
  if (ry) g.rotateY(ry);
  if (rz) g.rotateZ(rz);
  g.translate(x, y, z);
  const out = g.index ? g.toNonIndexed() : g;
  if (out !== g) g.dispose();
  // mergeGeometries needs identical attribute sets: keep position + normal only.
  for (const name of Object.keys(out.attributes)) if (name !== 'position' && name !== 'normal') out.deleteAttribute(name);
  return out;
}

type Parts = { wood: THREE.BufferGeometry[]; dark: THREE.BufferGeometry[]; iron: THREE.BufferGeometry[] };

/** Ammo crate: a lidded box with a little pyramid of cannonballs on top (~0.7 × 0.5 m, fits r = 0.35). */
function ammoCrate(p: Parts): void {
  p.wood.push(part(new THREE.BoxGeometry(0.66, 0.36, 0.5), 0, 0.18, 0));
  p.dark.push(part(new THREE.BoxGeometry(0.7, 0.05, 0.54), 0, 0.385, 0)); // lid rim
  p.dark.push(part(new THREE.BoxGeometry(0.05, 0.3, 0.52), -0.2, 0.18, 0), part(new THREE.BoxGeometry(0.05, 0.3, 0.52), 0.2, 0.18, 0)); // battens
  const r = 0.1, top = 0.41 + r;
  for (const [x, z] of [[-0.11, -0.07], [0.11, -0.07], [0, 0.11]] as const) p.iron.push(part(new THREE.IcosahedronGeometry(r, 0), x, top, z));
  p.iron.push(part(new THREE.IcosahedronGeometry(r, 0), 0, top + r * 1.45, -0.01));
}

/** Cargo hatch: a raised coaming around a dark opening with a grating over it (0.9 wide × 1.2 long). */
function cargoHatch(p: Parts): void {
  const w = 0.9, l = 1.2, ht = 0.14, t = 0.09;
  p.wood.push(
    part(new THREE.BoxGeometry(w, ht, t), 0, ht / 2, l / 2 - t / 2),
    part(new THREE.BoxGeometry(w, ht, t), 0, ht / 2, -l / 2 + t / 2),
    part(new THREE.BoxGeometry(t, ht, l - 2 * t), w / 2 - t / 2, ht / 2, 0),
    part(new THREE.BoxGeometry(t, ht, l - 2 * t), -w / 2 + t / 2, ht / 2, 0),
  );
  p.dark.push(part(new THREE.BoxGeometry(w - 2 * t, 0.02, l - 2 * t), 0, 0.03, 0));
  const slats = 6, inner = l - 2 * t;
  for (let i = 0; i < slats; i++) {
    const z = -inner / 2 + (inner * (i + 0.5)) / slats;
    p.wood.push(part(new THREE.BoxGeometry(w - 2 * t, 0.04, 0.07), 0, ht - 0.03, z));
  }
  p.wood.push(part(new THREE.BoxGeometry(0.06, 0.04, inner), 0, ht - 0.05, 0));
}

/** Food store: two standing barrels and one lying across them, iron hoops (fits r = 0.4). */
function foodStore(p: Parts): void {
  const R = 0.19, H = 0.5;
  const barrel = (x: number, y: number, z: number, lying: boolean) => {
    const rz = lying ? Math.PI / 2 : 0;
    p.wood.push(part(new THREE.CylinderGeometry(R, R * 0.9, H, 8), x, y, z, 0, 0, rz));
    for (const k of [-0.3, 0.3]) {
      const o = k * H;
      p.iron.push(part(new THREE.CylinderGeometry(R * 1.04, R * 1.04, 0.04, 8, 1, true), lying ? x + o : x, lying ? y : y + o, z, 0, 0, rz));
    }
    p.dark.push(part(new THREE.CircleGeometry(R * 0.85, 8), lying ? x + H / 2 + 0.002 : x, lying ? y : y + H / 2 + 0.002, z, lying ? 0 : -Math.PI / 2, lying ? Math.PI / 2 : 0));
  };
  barrel(-0.2, H / 2, 0, false);
  barrel(0.2, H / 2, 0.04, false);
  barrel(0, H + R, 0.02, true);
}

function placeAll(list: THREE.BufferGeometry[], at: DeckSpot): THREE.BufferGeometry[] {
  for (const g of list) { if (at.yaw) g.rotateY(at.yaw); g.translate(at.x, at.y, at.z); }
  return list;
}

function mergeOrNull(list: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (!list.length) return null;
  const g = mergeGeometries(list);
  for (const x of list) x.dispose();
  if (g) g.computeBoundingSphere();
  return g;
}

/** Merged prop geometry of a class, in ship-body-local space. Built once per class, never disposed (shared). */
export function propGeometry(shipClass: ShipClassId): PropGeo {
  const hit = geoCache.get(shipClass);
  if (hit) return hit;
  const props = deckPropsFor(shipClass);
  const all: Parts = { wood: [], dark: [], iron: [] };
  const add = (build: (p: Parts) => void, at: DeckSpot | null) => {
    if (!at) return;
    const p: Parts = { wood: [], dark: [], iron: [] };
    build(p);
    all.wood.push(...placeAll(p.wood, at));
    all.dark.push(...placeAll(p.dark, at));
    all.iron.push(...placeAll(p.iron, at));
  };
  add(ammoCrate, props.ammoCrate);
  add(cargoHatch, props.cargoHatch);
  add(foodStore, props.foodStore);
  const out = { wood: mergeOrNull(all.wood), dark: mergeOrNull(all.dark), iron: mergeOrNull(all.iron) };
  geoCache.set(shipClass, out);
  return out;
}

// Patch-point marker geometry (shared by every ship).
let ringGeo: THREE.BufferGeometry | null = null;
let arrowGeo: THREE.BufferGeometry | null = null;
const MARKER_COLOR = '#ffa04d';

function markerGeometry() {
  if (!ringGeo) ringGeo = new THREE.RingGeometry(0.26, 0.38, 16).rotateX(-Math.PI / 2);
  if (!arrowGeo) arrowGeo = new THREE.ConeGeometry(0.13, 0.3, 4).rotateX(Math.PI); // point down
  return { ring: ringGeo, arrow: arrowGeo };
}

interface Marker { key: string; ring: THREE.Mesh; arrow: THREE.Mesh; y: number; phase: number }

// ───────── DeckProps ─────────

export class DeckProps {
  /** Props + markers; parented to the ship's deck group (ship-body-local coordinates). */
  readonly group = new THREE.Group();
  private markerGroup = new THREE.Group();
  private markers = new Map<number, Marker>();
  private markerMat: THREE.MeshBasicMaterial;
  private fader: MaterialFader;
  private fade = 1;
  private holesKey = '';
  private disposed = false;

  constructor(readonly shipClass: ShipClassId, private parent: THREE.Object3D) {
    this.group.name = 'deck-props';
    const g = propGeometry(shipClass);
    const m = materials();
    for (const [geo, mat] of [[g.wood, m.wood], [g.dark, m.dark], [g.iron, m.iron]] as const) {
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.matrixAutoUpdate = false; // static, ship-local
      mesh.updateMatrix();
      this.group.add(mesh);
    }
    this.markerMat = new THREE.MeshBasicMaterial({
      color: MARKER_COLOR, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide, fog: false,
    });
    this.markerGroup.name = 'patch-markers';
    this.markerGroup.visible = false;
    this.group.add(this.markerGroup);
    this.fader = new MaterialFader(this.group);
    parent.add(this.group);
  }

  /**
   * Per frame (or per snapshot). `onboard` = you are in on-board view aboard THIS ship: patch markers are shown then.
   * Markers follow the public hole list (ShipPublic.holes) and pulse.
   */
  update(ship: ShipPublic, onboard: boolean): void {
    if (this.disposed) return;
    const show = onboard && !ship.sinking && ship.holes.length > 0;
    this.markerGroup.visible = show;
    if (!show) return;
    this.syncMarkers(ship.holes);
    const t = performance.now() / 1000;
    this.markerMat.opacity = (0.45 + 0.35 * (0.5 + 0.5 * Math.sin(t * 4))) * this.fade;
    for (const mk of this.markers.values()) {
      mk.arrow.position.y = mk.y + 1.55 + 0.12 * Math.sin(t * 3 + mk.phase);
      mk.arrow.rotation.y = t * 1.5 + mk.phase;
      const s = 1 + 0.12 * Math.sin(t * 4 + mk.phase);
      mk.ring.scale.set(s, 1, s);
    }
  }

  /** Interest-range fade (vis.deck is outside the ship body's MaterialFader). Markers fade themselves. */
  setFade(alpha: number): void {
    this.fade = Math.max(0, Math.min(1, alpha));
    this.fader.set(this.fade);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.fader.dispose();
    this.parent.remove(this.group);
    this.markers.clear();
    this.markerMat.dispose();
    // Prop geometry and materials are shared per class: never disposed here.
  }

  private syncMarkers(holes: readonly Hole[]): void {
    let key = '';
    for (const hl of holes) key += `${hl.id}:${hl.side}:${hl.along.toFixed(3)}|`;
    if (key === this.holesKey) return;
    this.holesKey = key;
    const layout = deckLayoutFor(this.shipClass);
    const geo = markerGeometry();
    const live = new Set<number>();
    for (const hl of holes) {
      live.add(hl.id);
      const pp = patchPoint(layout, hl);
      let mk = this.markers.get(hl.id);
      const mkKey = `${hl.side}:${hl.along.toFixed(3)}`;
      if (!mk) {
        const ring = new THREE.Mesh(geo.ring, this.markerMat);
        const arrow = new THREE.Mesh(geo.arrow, this.markerMat);
        ring.userData.selfFade = true;
        arrow.userData.selfFade = true;
        ring.renderOrder = 2;
        this.markerGroup.add(ring, arrow);
        mk = { key: '', ring, arrow, y: 0, phase: (hl.id * 1.7) % (Math.PI * 2) };
        this.markers.set(hl.id, mk);
      }
      if (mk.key !== mkKey) {
        mk.key = mkKey;
        mk.y = pp.y;
        mk.ring.position.set(pp.x, pp.y + 0.03, pp.z);
        mk.arrow.position.set(pp.x, pp.y + 1.55, pp.z);
      }
    }
    for (const [id, mk] of this.markers) {
      if (live.has(id)) continue;
      this.markerGroup.remove(mk.ring, mk.arrow);
      this.markers.delete(id);
    }
  }
}

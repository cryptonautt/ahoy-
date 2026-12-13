// Sea life renderer: draws the deterministic creatures from shared creaturesNear() as small animated low-poly meshes
// (reef fish and angelfish as schools, jellyfish, turtle, manta ray, octopus, dolphin, reef shark). Meshes are pooled
// by creature id, geometry and materials are shared per species, and the number drawn is capped per quality.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SPECIES, type Creature, type SpeciesId } from '@ahoy/shared';
import type { Quality } from '../state/store';

/** Most creatures drawn at once. */
export const CREATURE_CAP: Record<Quality, number> = { low: 64, medium: 64, high: 64 }; // Same on every quality level: graphics quality only changes how things are drawn, never what is in the world (fairness).
const SCHOOL = { reef_fish: 7, angelfish: 5 } as const;

function hashId(id: string): number { let h = 2166136261; for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; }

interface Built { root: THREE.Group; animate(t: number, seed: number): void }

const geoCache = new Map<string, THREE.BufferGeometry>();
function geo(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let g = geoCache.get(key);
  if (!g) { g = make(); geoCache.set(key, g); }
  return g;
}
const matCache = new Map<string, THREE.Material>();
function lambert(color: string, extra: Partial<THREE.MeshLambertMaterialParameters> = {}): THREE.Material {
  const key = color + JSON.stringify(extra);
  let m = matCache.get(key);
  if (!m) { m = new THREE.MeshLambertMaterial({ color, flatShading: true, ...extra }); matCache.set(key, m); }
  return m;
}

function fishGeometry(tall: number): THREE.BufferGeometry {
  const body = new THREE.OctahedronGeometry(0.5, 0).scale(0.34, 0.55 * tall, 1.3);
  const tail = new THREE.ConeGeometry(0.28 * tall, 0.5, 4).rotateX(-Math.PI / 2).scale(0.15, 1, 1).translate(0, 0, -0.78);
  return mergeGeometries([body, tail.toNonIndexed()])!;
}

function buildSchool(sp: SpeciesId, n: number, tall: number): Built {
  const root = new THREE.Group();
  const g = geo(`fish${tall}`, () => fishGeometry(tall)), m = lambert(SPECIES[sp].color);
  const fish: THREE.Mesh[] = [];
  for (let i = 0; i < n; i++) {
    const f = new THREE.Mesh(g, m);
    f.scale.setScalar(0.35);
    root.add(f); fish.push(f);
  }
  return {
    root,
    animate(t, seed) {
      fish.forEach((f, i) => {
        const a = t * (0.9 + 0.1 * i) + seed * 20 + i * 1.7;
        f.position.set(Math.sin(a) * (0.9 + 0.12 * i), Math.sin(a * 1.3 + i) * 0.35, Math.cos(a) * (0.9 + 0.12 * i) - i * 0.15);
        f.rotation.y = a + Math.PI / 2 + Math.sin(t * 9 + i) * 0.12;
      });
    },
  };
}

function buildJelly(): Built {
  const root = new THREE.Group();
  const bell = new THREE.Mesh(geo('jbell', () => new THREE.SphereGeometry(0.5, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2)),
    new THREE.MeshBasicMaterial({ color: SPECIES.jellyfish.color, transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: false }));
  root.add(bell);
  const tg = geo('jtent', () => new THREE.CylinderGeometry(0.015, 0.008, 0.9, 4).translate(0, -0.45, 0));
  const tm = new THREE.MeshBasicMaterial({ color: '#e8c8ff', transparent: true, opacity: 0.55 });
  const tents: THREE.Mesh[] = [];
  for (let i = 0; i < 6; i++) {
    const t = new THREE.Mesh(tg, tm);
    const a = (i / 6) * Math.PI * 2;
    t.position.set(Math.cos(a) * 0.28, 0, Math.sin(a) * 0.28);
    root.add(t); tents.push(t);
  }
  return {
    root,
    animate(t, seed) {
      const p = Math.sin(t * 2.2 + seed * 9);
      bell.scale.set(1 - p * 0.08, 1 + p * 0.18, 1 - p * 0.08);
      tents.forEach((x, i) => { x.rotation.z = Math.sin(t * 1.6 + i + seed * 5) * 0.18; x.rotation.x = Math.cos(t * 1.4 + i) * 0.18; });
      root.position.y += 0; // position is set by the caller
    },
  };
}

function buildTurtle(): Built {
  const root = new THREE.Group();
  const col = SPECIES.turtle.color;
  root.add(new THREE.Mesh(geo('tshell', () => new THREE.SphereGeometry(0.5, 8, 6).scale(1, 0.45, 1.25)), lambert(col)));
  const head = new THREE.Mesh(geo('thead', () => new THREE.SphereGeometry(0.14, 6, 5)), lambert('#7bc08a'));
  head.position.set(0, 0.02, 0.68);
  root.add(head);
  const fg = geo('tflip', () => new THREE.BoxGeometry(0.55, 0.05, 0.2).translate(0.3, 0, 0));
  const flips: THREE.Mesh[] = [];
  for (const [x, z, s] of [[0.4, 0.3, 1], [-0.4, 0.3, -1], [0.38, -0.35, 1], [-0.38, -0.35, -1]] as const) {
    const f = new THREE.Mesh(fg, lambert('#7bc08a'));
    f.position.set(x * 0.7, -0.05, z); f.scale.x = s;
    root.add(f); flips.push(f);
  }
  root.scale.setScalar(1.15);
  return { root, animate(t, seed) { flips.forEach((f, i) => { f.rotation.z = Math.sin(t * 1.6 + i * 0.8 + seed * 6) * 0.45 * (f.scale.x > 0 ? 1 : -1) * -1; }); } };
}

function buildManta(): Built {
  const root = new THREE.Group();
  const wing = geo('manta', () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([
      0, 0, 0.7, -1.7, 0, -0.15, 0, 0.08, -0.1,
      0, 0, 0.7, 0, 0.08, -0.1, 1.7, 0, -0.15,
      0, 0.08, -0.1, -1.7, 0, -0.15, 0, 0, -0.6,
      0, 0.08, -0.1, 0, 0, -0.6, 1.7, 0, -0.15,
    ], 3));
    g.computeVertexNormals();
    return g;
  });
  const body = new THREE.Mesh(wing, lambert(SPECIES.manta_ray.color, { side: THREE.DoubleSide }));
  root.add(body);
  const tail = new THREE.Mesh(geo('mtail', () => new THREE.ConeGeometry(0.03, 1.3, 4).rotateX(-Math.PI / 2).translate(0, 0, -1.2)), lambert('#2d333b'));
  root.add(tail);
  root.scale.setScalar(1.25);
  return { root, animate(t, seed) { body.rotation.z = Math.sin(t * 1.3 + seed * 7) * 0.13; root.rotation.z = Math.sin(t * 0.6 + seed * 3) * 0.06; } };
}

function buildOctopus(): Built {
  const root = new THREE.Group();
  const col = SPECIES.octopus.color;
  root.add(new THREE.Mesh(geo('ohead', () => new THREE.SphereGeometry(0.28, 8, 6).scale(1, 1.15, 1).translate(0, 0.28, 0)), lambert(col)));
  const tg = geo('otent', () => new THREE.CylinderGeometry(0.03, 0.07, 0.5, 5).translate(0, -0.25, 0).rotateZ(Math.PI / 2.4).translate(0.12, 0.08, 0));
  const tents: THREE.Mesh[] = [];
  for (let i = 0; i < 8; i++) {
    const t = new THREE.Mesh(tg, lambert(col));
    t.rotation.y = (i / 8) * Math.PI * 2;
    root.add(t); tents.push(t);
  }
  return { root, animate(t, seed) { tents.forEach((x, i) => { x.rotation.z = Math.sin(t * 1.8 + i * 0.9 + seed * 5) * 0.2; }); } };
}

function buildDolphin(): Built {
  const root = new THREE.Group();
  const col = SPECIES.dolphin.color;
  const body = new THREE.Mesh(geo('dbody', () => new THREE.CapsuleGeometry(0.28, 1.3, 4, 8).rotateX(Math.PI / 2)), lambert(col));
  const beak = new THREE.Mesh(geo('dbeak', () => new THREE.ConeGeometry(0.09, 0.4, 6).rotateX(Math.PI / 2).translate(0, -0.03, 0.98)), lambert(col));
  const fin = new THREE.Mesh(geo('dfin', () => new THREE.ConeGeometry(0.12, 0.38, 4).translate(0, 0.45, -0.05).rotateX(-0.4)), lambert('#7f93a6'));
  const tail = new THREE.Group();
  tail.position.set(0, 0, -0.95);
  tail.add(new THREE.Mesh(geo('dfluke', () => new THREE.BoxGeometry(0.75, 0.04, 0.22).translate(0, 0, -0.1)), lambert('#7f93a6')));
  root.add(body, beak, fin, tail);
  root.scale.setScalar(1.3);
  return { root, animate(t, seed) { const a = Math.sin(t * 3 + seed * 6); tail.rotation.x = a * 0.5; root.rotation.x = a * 0.07; } };
}

function buildShark(): Built {
  const root = new THREE.Group();
  const col = SPECIES.reef_shark.color;
  const body = new THREE.Mesh(geo('sbody', () => new THREE.CapsuleGeometry(0.22, 1.6, 4, 8).rotateX(Math.PI / 2).scale(1, 1, 1)), lambert(col));
  const snout = new THREE.Mesh(geo('ssnout', () => new THREE.ConeGeometry(0.2, 0.55, 6).rotateX(Math.PI / 2).translate(0, -0.02, 1.15)), lambert(col));
  const dorsal = new THREE.Mesh(geo('sdorsal', () => new THREE.ConeGeometry(0.16, 0.5, 4).translate(0, 0.4, 0.05).rotateX(-0.35)), lambert('#5f6b77'));
  const pect = geo('spect', () => new THREE.BoxGeometry(0.55, 0.03, 0.28).translate(0.28, -0.12, 0.35));
  const pl = new THREE.Mesh(pect, lambert('#5f6b77')), pr = new THREE.Mesh(pect, lambert('#5f6b77'));
  pr.scale.x = -1;
  const tail = new THREE.Group();
  tail.position.set(0, 0, -1.1);
  tail.add(new THREE.Mesh(geo('stail', () => new THREE.ConeGeometry(0.2, 0.7, 4).rotateX(-Math.PI / 2 - 0.5).translate(0, 0.2, -0.3)), lambert('#5f6b77')));
  root.add(body, snout, dorsal, pl, pr, tail);
  return { root, animate(t, seed) { const a = Math.sin(t * 2.2 + seed * 8); tail.rotation.y = a * 0.4; root.rotation.y += 0; } };
}

function build(sp: SpeciesId): Built {
  switch (sp) {
    case 'reef_fish': return buildSchool(sp, SCHOOL.reef_fish, 1);
    case 'angelfish': return buildSchool(sp, SCHOOL.angelfish, 1.9);
    case 'jellyfish': return buildJelly();
    case 'turtle': return buildTurtle();
    case 'manta_ray': return buildManta();
    case 'octopus': return buildOctopus();
    case 'dolphin': return buildDolphin();
    case 'reef_shark': return buildShark();
  }
}

interface View { built: Built; seed: number; seen: number }

export class SeaLife {
  readonly group = new THREE.Group();
  private views = new Map<string, View>();
  private frame = 0;
  cap = CREATURE_CAP.medium;

  constructor(scene: THREE.Scene) { this.group.visible = false; scene.add(this.group); }

  setQuality(q: Quality): void { this.cap = CREATURE_CAP[q]; }

  /** Show `list` (already filtered to the creatures worth drawing) at time `t` (seconds). `from` sorts by distance. */
  update(list: Creature[], t: number, from: { x: number; z: number }, surfaceY?: (x: number, z: number) => number): void {
    this.frame++;
    const sorted = list.length > this.cap
      ? [...list].sort((a, b) => Math.hypot(a.x - from.x, a.z - from.z) - Math.hypot(b.x - from.x, b.z - from.z)).slice(0, this.cap)
      : list;
    for (const c of sorted) {
      let v = this.views.get(c.id);
      if (!v) {
        v = { built: build(c.species), seed: hashId(c.id), seen: 0 };
        v.built.root.traverse(o => { o.userData.skipAutoShadow = true; });
        this.group.add(v.built.root);
        this.views.set(c.id, v);
      }
      v.seen = this.frame;
      v.built.root.position.set(c.x, surfaceY ? surfaceY(c.x, c.z) - c.depth : -c.depth, c.z);
      v.built.root.rotation.y = c.heading;
      v.built.animate(t, v.seed);
    }
    for (const [id, v] of this.views) {
      if (v.seen === this.frame) continue;
      v.built.root.removeFromParent();
      this.views.delete(id);
    }
  }

  setVisible(on: boolean): void { this.group.visible = on; }

  clear(): void {
    for (const v of this.views.values()) v.built.root.removeFromParent();
    this.views.clear();
  }

  get count(): number { return this.views.size; }
}

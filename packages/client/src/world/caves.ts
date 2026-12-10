// Island caves, client side (Development Update 01; rules and geometry live in shared/src/caves.ts).
//
//  * OUTSIDE: every cave entrance is a rock formation with a real recess (side walls, roof slab, black back wall), drawn from
//    the same parts the server collides with. All entrances merge into ONE mesh.
//  * INSIDE: the interior (a detached space, see shared caves.ts) is built from the shared depth / floor / roof functions the
//    server walks on: one rock shell, stalactites and stalagmites, pools, lanterns, chests, the sword, bats and crabs.
//    Built lazily the first time you go in, and shown only while you are in it: the rest of the world is hidden and the
//    lighting (fog, a torch that follows you, a daylight glow at the mouth) is set for a cave that stays readable.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  allCaves, caveAt, caveDepth, caveFloorY, caveRoofY, creaturePose, hash, noise2,
  type CaveContainer, type CaveCreature, type CaveDef,
} from '@ahoy/shared';
import { partGeometry } from './poi-props';
import { getQuestWorld } from './quest-world';

const STEP = 0.7;
const TORCH_COLOR = 0xffc98a;

function glowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!, grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.35, 'rgba(255,255,255,0.45)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

interface Interior {
  cave: CaveDef; group: THREE.Group;
  chests: { c: CaveContainer; root: THREE.Object3D; lid?: THREE.Object3D; glint?: THREE.Sprite; sword?: boolean }[];
  creatures: { c: CaveCreature; root: THREE.Group; wings?: THREE.Object3D[]; flee: THREE.Vector2; legs?: THREE.Object3D[] }[];
  water: THREE.Mesh | null; lanterns: THREE.Vector3[]; glows: THREE.Sprite[];
}

export interface CaveFrame { t: number; dt: number; camera: THREE.PerspectiveCamera; own: { x: number; y: number; z: number } | null }

export class CaveLayer {
  /** Outside part: all entrances. */
  readonly outer = new THREE.Group();
  /** Inside part: the interiors (each built on first visit). */
  readonly inner = new THREE.Group();
  /** The cave the local player is in, or null. */
  current: CaveDef | null = null;
  private interiors = new Map<string, Interior>();
  private tex = glowTexture();
  private ambient = new THREE.AmbientLight(0x56586a, 0.55);
  private torch = new THREE.PointLight(TORCH_COLOR, 11, 18, 1.7);
  private mouth = new THREE.PointLight(0xd8ecff, 12, 18, 1.8);
  private lantern = [new THREE.PointLight(0xffa24a, 7, 11, 1.8), new THREE.PointLight(0xffa24a, 7, 11, 1.8)];
  private hidden = new Map<THREE.Object3D, boolean>();
  private fade = document.createElement('div');
  private fadeStart = -1e9;
  private savedEnv = 0.45;
  private wasIn = false;

  constructor(private scene: THREE.Scene) {
    this.outer.name = 'caves-outer'; this.inner.name = 'caves-inner'; this.inner.visible = false;
    this.buildEntrances();
    for (const l of [this.ambient, this.torch, this.mouth, ...this.lantern]) { l.visible = false; this.inner.add(l); }
    scene.add(this.outer, this.inner);
    Object.assign(this.fade.style, { position: 'fixed', inset: '0', background: '#000', opacity: '0', pointerEvents: 'none', zIndex: '5', transition: 'none' } satisfies Partial<CSSStyleDeclaration>);
    document.body.appendChild(this.fade);
  }

  /** Cross-fade when the server says you went in or out. */
  flash(): void { this.fadeStart = performance.now(); this.fade.style.opacity = '1'; }

  // ───────── Entrances (on the islands) ─────────

  private buildEntrances(): void {
    const geos: THREE.BufferGeometry[] = [];
    for (const c of allCaves()) for (const p of c.parts) geos.push(partGeometry(p, { x: 0, z: 0 }));
    if (!geos.length) return;
    const geo = mergeGeometries(geos)!;
    geos.forEach(g => g.dispose());
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    mesh.frustumCulled = false; mesh.castShadow = true; mesh.receiveShadow = true; mesh.userData.skipAutoShadow = true;
    mesh.name = 'cave-entrances';
    this.outer.add(mesh);
  }

  // ───────── Interiors ─────────

  private interior(c: CaveDef): Interior {
    let it = this.interiors.get(c.id);
    if (it) return it;
    const group = new THREE.Group(); group.name = `cave:${c.id}`; group.visible = false;
    it = { cave: c, group, chests: [], creatures: [], water: null, lanterns: [], glows: [] };
    this.buildShell(it);
    this.buildFormations(it);
    this.buildDecor(it);
    this.buildContainers(it);
    this.buildCreatures(it);
    this.inner.add(group);
    this.interiors.set(c.id, it);
    return it;
  }

  private buildShell(it: Interior): void {
    const c = it.cave, { x0, z0, x1, z1 } = c.bounds;
    const nx = Math.ceil((x1 - x0) / STEP) + 1, nz = Math.ceil((z1 - z0) / STEP) + 1, N = nx * nz;
    const pos = new Float32Array(N * 2 * 3), col = new Float32Array(N * 2 * 3), dep = new Float32Array(N);
    const mouth = c.nodes[0]!, tmp = new THREE.Color(), rock = new THREE.Color(), warm = new THREE.Color('#bfae88');
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const x = x0 + i * STEP, z = z0 + j * STEP, k = j * nx + i;
      const { d } = caveDepth(c, x, z);
      dep[k] = d;
      const fy = caveFloorY(c, x, z), ry = caveRoofY(c, x, z);
      pos.set([x, fy, z], k * 3); pos.set([x, ry, z], (N + k) * 3);
      const n = noise2(x * 0.7, z * 0.7, c.seed), lit = Math.exp(-Math.hypot(x - mouth.x, z - mouth.z) / 7);
      // floor: sandy grey, darker and wetter near the pool; roof/walls: cooler, darker rock
      const wet = c.pool ? Math.max(0, 1 - Math.hypot(x - c.pool.x, z - c.pool.z) / (c.pool.r + 2.4)) : 0;
      rock.set('#6a6a68').offsetHSL(0, 0, (n - 0.5) * 0.09 - wet * 0.1);
      tmp.copy(rock).lerp(warm, lit * 0.3); col.set([tmp.r, tmp.g, tmp.b], k * 3);
      rock.set('#4a4b4e').offsetHSL(0.01, 0, (n - 0.5) * 0.11);
      tmp.copy(rock).lerp(warm, lit * 0.2); col.set([tmp.r, tmp.g, tmp.b], (N + k) * 3);
    }
    const idx: number[] = [];
    for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + 1, cc = a + nx, d = cc + 1;
      if (Math.max(dep[a]!, dep[b]!, dep[cc]!, dep[d]!) < -1.9) continue;
      idx.push(a, cc, b, b, cc, d);                       // floor, facing up
      idx.push(N + a, N + b, N + cc, N + b, N + d, N + cc); // roof, facing down
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(idx); geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
    mesh.frustumCulled = false; mesh.userData.skipAutoShadow = true;
    it.group.add(mesh);
    // Pool: a glassy teal sheet just under the lip of its basin.
    if (c.pool) {
      const w = new THREE.Mesh(new THREE.CircleGeometry(c.pool.r * 1.08, 28), new THREE.MeshPhongMaterial({ color: 0x2f8a96, transparent: true, opacity: 0.72, shininess: 90, specular: 0x9fe3ee, emissive: 0x0a2a30 }));
      w.rotation.x = -Math.PI / 2; w.position.set(c.pool.x, c.pool.waterY, c.pool.z); w.userData.skipAutoShadow = true;
      it.group.add(w); it.water = w;
    }
    // Daylight at the mouth: a hazy glow where the passage meets the outside.
    const g = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex, color: 0xfff1d0, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    g.scale.set(5.5, 5.5, 1); g.position.set(mouth.x, caveFloorY(c, mouth.x, mouth.z) + 1.4, mouth.z - 0.3);
    it.group.add(g); it.glows.push(g);
  }

  /** Stalactites, stalagmites and loose rocks, scattered by the shared depth field so they never block the way. */
  private buildFormations(it: Interior): void {
    const c = it.cave, { x0, z0, x1, z1 } = c.bounds;
    const spots = { tite: [] as [number, number, number][], mite: [] as [number, number, number][], rock: [] as [number, number, number][] };
    const area = (x1 - x0) * (z1 - z0);
    const tries = Math.min(2400, Math.round(area * 0.55));
    for (let k = 0; k < tries; k++) {
      const x = x0 + hash(k, 1, c.seed) * (x1 - x0), z = z0 + hash(k, 2, c.seed) * (z1 - z0);
      const { d } = caveDepth(c, x, z);
      if (d < 0.4) continue;
      const near = Math.hypot(x - c.nodes[0]!.x, z - c.nodes[0]!.z) < 5 || Math.hypot(x - c.spawn.x, z - c.spawn.z) < 2.4;
      const roll = hash(k, 3, c.seed);
      if (roll < 0.42) spots.tite.push([x, z, hash(k, 4, c.seed)]);
      else if (roll < 0.62 && d > 1.15 && d < 3.6 && !near) spots.mite.push([x, z, hash(k, 5, c.seed)]);   // along the sides, clear of the path's centre
      else if (roll < 0.9 && !near) spots.rock.push([x, z, hash(k, 6, c.seed)]);
    }
    const mkCone = (list: [number, number, number][], up: boolean, color: number, hMin: number, hMax: number): void => {
      if (!list.length) return;
      const geo = new THREE.ConeGeometry(0.28, 1, 7); geo.translate(0, 0.5, 0);
      const mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color }), list.length);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
      list.forEach(([x, z, r], i) => {
        const h = hMin + r * (hMax - hMin), w = 0.7 + r * 0.9;
        const y = up ? caveFloorY(c, x, z) - 0.05 : caveRoofY(c, x, z) + 0.08;
        q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), up ? 0 : Math.PI);
        p.set(x, y, z); s.set(w, h, w); m.compose(p, q, s); mesh.setMatrixAt(i, m);
      });
      mesh.frustumCulled = false; mesh.userData.skipAutoShadow = true;
      it.group.add(mesh);
    };
    mkCone(spots.tite, false, 0x5a5855, 0.4, 1.5);
    mkCone(spots.mite, true, 0x6a6762, 0.3, 1.0);
    if (spots.rock.length) {
      const mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.5, 0), new THREE.MeshLambertMaterial({ color: 0x77705f, flatShading: true }), spots.rock.length);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3();
      spots.rock.forEach(([x, z, r], i) => {
        const sz = 0.18 + r * 0.55;
        e.set(r * 5, r * 9, r * 3); q.setFromEuler(e); s.set(sz, sz * 0.6, sz * 1.1); p.set(x, caveFloorY(c, x, z) + sz * 0.2, z);
        m.compose(p, q, s); mesh.setMatrixAt(i, m);
      });
      mesh.frustumCulled = false; mesh.userData.skipAutoShadow = true;
      it.group.add(mesh);
    }
  }

  private buildDecor(it: Interior): void {
    const c = it.cave;
    const lit = (x: number, y: number, z: number): void => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex, color: 0xffb35a, transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending }));
      s.scale.set(2.1, 2.1, 1); s.position.set(x, y, z); it.group.add(s); it.glows.push(s);
    };
    for (const d of c.decor) {
      const y = caveFloorY(c, d.x, d.z), g = new THREE.Group();
      g.position.set(d.x, y, d.z); g.rotation.y = d.yaw;
      switch (d.kind) {
        case 'lantern': {
          const body = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.3, 6), new THREE.MeshLambertMaterial({ color: 0x2c2a26, emissive: 0xffa040, emissiveIntensity: 0.9 }));
          body.position.y = 0.25; g.add(body);
          const cap = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.12, 6), new THREE.MeshLambertMaterial({ color: 0x1c1a17 })); cap.position.y = 0.47; g.add(cap);
          lit(d.x, y + 0.35, d.z); it.lanterns.push(new THREE.Vector3(d.x, y + 0.6, d.z));
          break;
        }
        case 'bones': {
          const mat = new THREE.MeshLambertMaterial({ color: 0xd9d2bd });
          for (let i = 0; i < 4; i++) { const b = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.5 + i * 0.1, 5), mat); b.rotation.set(Math.PI / 2, 0, i * 0.8); b.position.set(Math.cos(i * 1.7) * 0.25, 0.05, Math.sin(i * 1.7) * 0.25); g.add(b); }
          break;
        }
        case 'skull': {
          const sk = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), new THREE.MeshLambertMaterial({ color: 0xe0dac6 })); sk.scale.set(1, 0.9, 1.1); sk.position.y = 0.12; g.add(sk);
          break;
        }
        case 'crate': {
          const b = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.6, 0.7), new THREE.MeshLambertMaterial({ color: 0x6d5236 })); b.position.y = 0.3; g.add(b);
          break;
        }
        case 'barrel': {
          const b = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.3, 0.75, 9), new THREE.MeshLambertMaterial({ color: 0x5c4630 })); b.position.y = 0.38; g.add(b);
          const band = new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.025, 4, 12), new THREE.MeshLambertMaterial({ color: 0x2b2824 })); band.rotation.x = Math.PI / 2; band.position.y = 0.5; g.add(band);
          break;
        }
        case 'moss': {
          // Glowing cave moss: pale cyan-green clumps that also light the floor around them.
          for (let i = 0; i < 6; i++) { const m = new THREE.Mesh(new THREE.SphereGeometry(0.18 + i * 0.02, 6, 5), new THREE.MeshLambertMaterial({ color: 0x3f8f6a, emissive: 0x2fd49a, emissiveIntensity: 0.85 })); m.scale.y = 0.45; m.position.set(Math.cos(i * 2.1) * 0.5, 0.06, Math.sin(i * 2.1) * 0.5); g.add(m); }
          const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex, color: 0x38e0a8, transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending }));
          s.scale.set(3, 3, 1); s.position.y = 0.3; g.add(s);
          break;
        }
      }
      it.group.add(g);
    }
  }

  private buildContainers(it: Interior): void {
    const c = it.cave;
    for (const k of c.containers) {
      const root = new THREE.Group(); const y = caveFloorY(c, k.x, k.z);
      root.position.set(k.x, y, k.z); root.rotation.y = hash(k.x | 0, k.z | 0, c.seed) * 6.28;
      let lid: THREE.Object3D | undefined, glint: THREE.Sprite | undefined;
      if (k.tier === 'sword') {
        // A flat slab ringed with stacked stones; the blade wedged upright between them, rust-red and pitted.
        const stone = new THREE.MeshLambertMaterial({ color: 0x6f685c, flatShading: true });
        const slab = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.05, 0.22, 8), stone); slab.position.y = 0.11; root.add(slab);
        for (let i = 0; i < 6; i++) { const a = i * 1.05, r = new THREE.Mesh(new THREE.IcosahedronGeometry(0.2 + (i % 3) * 0.06, 0), stone); r.position.set(Math.cos(a) * 0.75, 0.3 + (i % 2) * 0.12, Math.sin(a) * 0.75); r.rotation.set(i, i * 2, 0); root.add(r); }
        const rust = new THREE.MeshLambertMaterial({ color: 0x8a4a22, flatShading: true }), dark = new THREE.MeshLambertMaterial({ color: 0x4a2a16 });
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.09, 1.0, 0.025), rust); blade.position.y = 0.95; root.add(blade);
        const tip = new THREE.Mesh(new THREE.ConeGeometry(0.0636, 0.16, 4), rust); tip.rotation.y = Math.PI / 4; tip.scale.set(1, 1, 0.3); tip.position.y = 1.53; root.add(tip);
        const guard = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.05, 0.06), dark); guard.position.y = 0.43; root.add(guard);
        const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.22, 6), new THREE.MeshLambertMaterial({ color: 0x2a1c12 })); grip.position.y = 0.3; root.add(grip);
        for (let i = 0; i < 4; i++) { const pit = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.05, 0.03), dark); pit.position.set((i % 2 - 0.5) * 0.06, 0.7 + i * 0.18, 0.015); root.add(pit); }
        root.rotation.y = 0; root.rotation.z = 0.06;
        glint = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex, color: 0xffd9a0, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending }));
        glint.scale.set(2.2, 2.2, 1); glint.position.y = 0.9; root.add(glint);
      } else if (k.kind === 'chest') {
        const wood = new THREE.MeshLambertMaterial({ color: 0x6b4a2b }), iron = new THREE.MeshLambertMaterial({ color: 0x2e2b27 }), gold = new THREE.MeshLambertMaterial({ color: 0xc89b2a, emissive: 0x4a3606 });
        const base = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.45, 0.62), wood); base.position.y = 0.23; root.add(base);
        const lidPivot = new THREE.Group(); lidPivot.position.set(0, 0.46, -0.3);
        const lidMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.31, 1.0, 10, 1, false, 0, Math.PI), wood); lidMesh.rotation.z = Math.PI / 2; lidMesh.rotation.y = Math.PI / 2; lidMesh.position.set(0, 0, 0.3);
        lidMesh.rotation.set(0, 0, Math.PI / 2); lidMesh.scale.set(1, 1, 1);
        lidPivot.add(lidMesh); root.add(lidPivot); lid = lidPivot;
        for (const x of [-0.32, 0.32]) { const band = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.5, 0.66), iron); band.position.set(x, 0.24, 0); root.add(band); }
        const lock = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.14, 0.05), gold); lock.position.set(0, 0.42, 0.33); root.add(lock);
        const coins = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.38, 0.1, 8), gold); coins.position.set(0, 0.42, 0); coins.visible = false; coins.name = 'coins'; root.add(coins);
        glint = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex, color: 0xffd36a, transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending }));
        glint.scale.set(1.6, 1.6, 1); glint.position.y = 0.55; root.add(glint);
      } else if (k.kind === 'barrel') {
        const b = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.32, 0.8, 10), new THREE.MeshLambertMaterial({ color: 0x5c4630 })); b.position.y = 0.4; root.add(b);
        for (const yy of [0.2, 0.62]) { const band = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.025, 4, 12), new THREE.MeshLambertMaterial({ color: 0x2b2824 })); band.rotation.x = Math.PI / 2; band.position.y = yy; root.add(band); }
      } else {
        const b = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.6, 0.7), new THREE.MeshLambertMaterial({ color: 0x765a3a })); b.position.y = 0.3; root.add(b);
        const slat = new THREE.Mesh(new THREE.BoxGeometry(0.87, 0.06, 0.72), new THREE.MeshLambertMaterial({ color: 0x4b3924 })); slat.position.y = 0.3; root.add(slat);
        root.rotation.y += 0.4;
      }
      it.group.add(root);
      it.chests.push({ c: k, root, lid, glint, sword: k.tier === 'sword' });
    }
  }

  private buildCreatures(it: Interior): void {
    for (const cr of it.cave.creatures) {
      const root = new THREE.Group();
      if (cr.kind === 'bat') {
        const dark = new THREE.MeshLambertMaterial({ color: 0x2a2227, side: THREE.DoubleSide });
        const body = new THREE.Mesh(new THREE.SphereGeometry(0.09, 6, 5), dark); body.scale.set(1, 0.9, 1.5); root.add(body);
        const wings: THREE.Object3D[] = [];
        for (const s of [-1, 1]) {
          const pivot = new THREE.Group(); pivot.position.set(s * 0.05, 0.02, 0);
          const w = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.2), dark); w.rotation.x = -Math.PI / 2; w.position.x = s * 0.17; pivot.add(w);
          root.add(pivot); wings.push(pivot);
        }
        const ears = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.08, 4), dark); ears.position.set(0, 0.08, 0.1); root.add(ears);
        it.creatures.push({ c: cr, root, wings, flee: new THREE.Vector2() });
      } else {
        const shell = new THREE.MeshLambertMaterial({ color: 0xc4532c }), legMat = new THREE.MeshLambertMaterial({ color: 0x9c3e22 });
        const body = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), shell); body.scale.set(1.15, 0.5, 0.85); body.position.y = 0.12; root.add(body);
        for (const s of [-1, 1]) { const claw = new THREE.Mesh(new THREE.SphereGeometry(0.09, 6, 5), shell); claw.scale.set(1, 0.7, 1.3); claw.position.set(s * 0.26, 0.14, 0.2); root.add(claw); }
        for (const s of [-1, 1]) { const eye = new THREE.Mesh(new THREE.SphereGeometry(0.025, 4, 4), new THREE.MeshBasicMaterial({ color: 0x111111 })); eye.position.set(s * 0.07, 0.24, 0.14); root.add(eye); }
        const legs: THREE.Object3D[] = [];
        for (const s of [-1, 1]) for (let i = 0; i < 3; i++) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.02, 0.02), legMat); l.position.set(s * 0.26, 0.05, -0.08 + i * 0.08); l.rotation.z = s * 0.4; root.add(l); legs.push(l); }
        it.creatures.push({ c: cr, root, flee: new THREE.Vector2(), legs });
      }
      it.group.add(root);
    }
  }

  // ───────── Per frame ─────────

  /** Keep the camera inside the open space of the cave (never inside the rock, where the island would show through). */
  clampCamera(camera: THREE.Camera, own: { x: number; y: number; z: number }): void {
    const c = this.current; if (!c) return;
    const p = camera.position;
    if (caveDepth(c, p.x, p.z).d < 1.2) {
      // Pull the camera back toward the player along the line until it is inside.
      let lo = 0, hi = 1;
      for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; const x = own.x + (p.x - own.x) * m, z = own.z + (p.z - own.z) * m; if (caveDepth(c, x, z).d >= 1.2) lo = m; else hi = m; }
      p.x = own.x + (p.x - own.x) * lo; p.z = own.z + (p.z - own.z) * lo;
    }
    const roof = caveRoofY(c, p.x, p.z) - 0.6, floor = caveFloorY(c, p.x, p.z) + 0.35;
    p.y = Math.max(floor, Math.min(roof, p.y));
  }

  /** Called every frame after the atmosphere update and before the render. Returns true while you are inside a cave. */
  update(f: CaveFrame): boolean {
    const c = f.own ? caveAt(f.own.x, f.own.z) : null;
    this.current = c;
    { const k = Math.max(0, 1 - (performance.now() - this.fadeStart) / 650); this.fade.style.opacity = k > 0 ? String(k * k) : '0'; }   // real time: independent of the frame rate
    if (!c) { if (this.wasIn) this.leave(); return false; }
    if (!this.wasIn) { this.wasIn = true; this.savedEnv = this.scene.environmentIntensity; }
    const it = this.interior(c);
    for (const i of this.interiors.values()) i.group.visible = i === it;
    this.inner.visible = true;
    this.hideWorld();
    this.light(f, it);
    this.animate(f, it);
    return true;
  }

  private hideWorld(): void {
    for (const o of this.scene.children) {
      if (o === this.inner || (o as THREE.Light).isLight || o.userData.keepInCave || /enem|entit|swimmer|character|combat|player|crew|cave-keep/i.test(o.name)) continue;
      if (!this.hidden.has(o)) this.hidden.set(o, o.visible);
      o.visible = false;
    }
  }
  private leave(): void {
    this.wasIn = false;
    for (const [o, v] of this.hidden) o.visible = v;
    this.hidden.clear();
    this.inner.visible = false;
    for (const l of [this.ambient, this.torch, this.mouth, ...this.lantern]) l.visible = false;
    this.scene.environmentIntensity = this.savedEnv;
    for (const i of this.interiors.values()) i.group.visible = false;
  }

  private light(f: CaveFrame, it: Interior): void {
    const sc = this.scene, c = it.cave;
    for (const o of sc.children) if ((o as THREE.Light).isLight && !this.inner.children.includes(o)) o.visible = false;   // the sun means nothing down here
    if (sc.fog) { const fog = sc.fog as THREE.Fog; fog.color.set(0x14110f); fog.near = 6; fog.far = 46; }
    if (sc.background instanceof THREE.Color) sc.background.set(0x0b0a09); else sc.background = new THREE.Color(0x0b0a09);
    sc.environmentIntensity = 0.12;
    this.ambient.visible = this.torch.visible = this.mouth.visible = true;
    const own = f.own!;
    this.torch.position.set(own.x, own.y + 1.9, own.z);
    const m = c.nodes[0]!;
    this.mouth.position.set(m.x, caveFloorY(c, m.x, m.z) + 1.6, m.z + 1.2);
    // The two nearest lanterns light themselves.
    const near = [...it.lanterns].sort((a, b) => Math.hypot(a.x - own.x, a.z - own.z) - Math.hypot(b.x - own.x, b.z - own.z));
    this.lantern.forEach((l, i) => { const p = near[i]; l.visible = !!p; if (p) l.position.copy(p); });
    this.torch.intensity = 11 * (1 + Math.sin(f.t * 7.3) * 0.03 + Math.sin(f.t * 3.1) * 0.03);
  }

  private animate(f: CaveFrame, it: Interior): void {
    const own = f.own!, claimed = getQuestWorld()?.progress.claimedRewards ?? [];
    if (it.water) { (it.water.material as THREE.MeshPhongMaterial).opacity = 0.7 + Math.sin(f.t * 1.3) * 0.04; it.water.position.y = it.cave.pool!.waterY + Math.sin(f.t * 0.9) * 0.012; }
    it.glows.forEach((g, i) => { (g.material as THREE.SpriteMaterial).opacity = (i === 0 ? 0.8 : 0.7) + Math.sin(f.t * 5 + i * 2) * 0.05; });
    for (const ch of it.chests) {
      const open = claimed.includes(`container:${ch.c.id}`);
      if (ch.sword) ch.root.visible = !open;
      if (ch.lid) ch.lid.rotation.x = open ? -1.9 : 0;
      const coins = ch.root.getObjectByName('coins'); if (coins) coins.visible = open && false;
      if (ch.glint) ch.glint.visible = !open;
    }
    for (const cr of it.creatures) {
      const p = creaturePose(cr.c, f.t), y0 = caveFloorY(it.cave, p.x, p.z);
      const dx = p.x - own.x, dz = p.z - own.z, d = Math.hypot(dx, dz) || 1;
      const scare = cr.c.kind === 'bat' ? 7 : 3.4;
      const target = d < scare ? (scare - d) * (cr.c.kind === 'bat' ? 0.9 : 0.55) : 0;
      cr.flee.x += ((dx / d) * target - cr.flee.x) * Math.min(1, f.dt * 4); cr.flee.y += ((dz / d) * target - cr.flee.y) * Math.min(1, f.dt * 4);
      let x = p.x + cr.flee.x, z = p.z + cr.flee.y;
      const q = caveDepth(it.cave, x, z).d < 0.6 ? { x: p.x, z: p.z } : { x, z };
      x = q.x; z = q.z;
      const scared = target > 0.4;
      if (cr.c.kind === 'bat') {
        const lift = p.lift + (scared ? 0.5 : 0), fy = caveFloorY(it.cave, x, z), ry = caveRoofY(it.cave, x, z);
        cr.root.position.set(x, Math.min(ry - 0.35, fy + lift), z);
        cr.root.rotation.y = p.heading;
        const flap = Math.sin(f.t * (scared ? 26 : 16) + cr.c.phase * 9) * 0.9;
        cr.wings![0]!.rotation.z = flap; cr.wings![1]!.rotation.z = -flap;
      } else {
        cr.root.position.set(x, caveFloorY(it.cave, x, z) + (caveFloorY(it.cave, x, z) < y0 ? 0 : 0), z);
        cr.root.rotation.y = scared ? Math.atan2(dx, dz) : p.heading;
        const moving = p.moving || scared;
        cr.legs!.forEach((l, i) => { l.rotation.y = moving ? Math.sin(f.t * 22 + i) * 0.5 : 0; });
      }
    }
  }
}

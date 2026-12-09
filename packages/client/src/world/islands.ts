// Islands: every ISLAND in the shared world definition (shared/src/islands.ts) as a vertex-coloured heightfield
// built from the SAME groundY() the server uses for shores, collision and diving, so the beach you see is the beach
// the rules judge. Also: a turquoise shallows ring, an animated shoreline foam ring, instanced rocks, the forest
// (world/forest.ts) and the village, hamlets, paths and villagers (world/settlements.ts).
// Optional upgrade: if /models/islands/<id>.<quality>.glb (or <id>.glb) exists (tools/blender/make_island.py) it replaces
// the procedural terrain and boulders for that island; a missing file is ignored silently. The model's terrain has the
// same grid and heights; the forest and the village are still drawn by the game on top of it.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ISLANDS, groundY, noise2, shoreRadius, type IslandDef } from '@ahoy/shared';
import type { Quality } from '../state/store';
import { buildForest, type ForestView } from './forest';
import { buildSettlementView, type SettlementView } from './settlements';
import { buildPoiView, type PoiView } from './poi-props';
import { IslandWeatherFx } from './islandweather';
import { currentSky, currentFlash, lampLevel } from './islandlife';
import { LightPool, NightLife, type PooledSpot } from './nightlife';
import { windVector } from './islandlife';
import { envModelsEnabled } from './env-models';

/** Grid spacing (m) of the terrain mesh per quality. */
/** Terrain grid spacing (m). Same on every level (fairness): a coarser grid smoothed away cliffs, coves and paths. */
export const TERRAIN_STEP: Record<Quality, number> = { low: 3, medium: 3, high: 3 };
/** The terrain grid reaches this many mean radii from the centre (the shelf fades into the sea beyond). */
export const REACH = 1.75;
/** Seabed below this is clamped (the opaque ocean hides it anyway) and triangles wholly beneath it are dropped. */
const FLOOR = -3.5;

const SAND_WET = new THREE.Color('#b9a57b');
const SAND = new THREE.Color('#e6d3a1');
const GRASS_LOW = new THREE.Color('#6f9a45');
const GRASS_HIGH = new THREE.Color('#4a7a38');
const ROCK = new THREE.Color('#847b70');
const ROCK_DARK = new THREE.Color('#5d564e');
const SEABED = new THREE.Color('#9fb88f');

/**
 * Colour of a terrain point from its height above the sea (m), the island's peak and the surface slope (0 = flat,
 * 1 = vertical). Pure, so it can be unit-tested. Writes into `out` and returns it.
 */
export function terrainColor(y: number, peak: number, slope: number, noise: number, out = new THREE.Color()): THREE.Color {
  if (y < 0) return out.copy(SEABED).lerp(SAND_WET, THREE.MathUtils.clamp(1 + y / 2.5, 0, 1));
  if (slope > 0.62 || y > peak * 0.78) return out.copy(ROCK).lerp(ROCK_DARK, THREE.MathUtils.clamp(noise * 1.2, 0, 1) * 0.6);
  if (y < 0.55) return out.copy(SAND_WET).lerp(SAND, THREE.MathUtils.clamp(y / 0.55, 0, 1));
  if (y < 1.7) return out.copy(SAND).lerp(GRASS_LOW, THREE.MathUtils.clamp((y - 1.0) / 0.7, 0, 1));
  const t = THREE.MathUtils.clamp(y / (peak * 0.7), 0, 1);
  return out.copy(GRASS_LOW).lerp(GRASS_HIGH, t).lerp(ROCK, THREE.MathUtils.clamp((slope - 0.35) * 2, 0, 0.7)).multiplyScalar(0.9 + noise * 0.2);
}

/** Heightfield geometry around an island, in island-local coordinates (origin = island centre). */
export function buildTerrain(def: IslandDef, step: number): THREE.BufferGeometry {
  const half = def.radius * 1.22 * REACH;
  const n = Math.max(8, Math.ceil((half * 2) / step));
  const size = (half * 2) / n;
  const verts = (n + 1) * (n + 1);
  const pos = new Float32Array(verts * 3);
  const col = new Float32Array(verts * 3);
  const heights = new Float32Array(verts);
  for (let iz = 0; iz <= n; iz++) {
    for (let ix = 0; ix <= n; ix++) {
      const i = iz * (n + 1) + ix;
      const lx = -half + ix * size, lz = -half + iz * size;
      const y = groundY(def.x + lx, def.z + lz);
      heights[i] = y;
      pos[i * 3] = lx; pos[i * 3 + 1] = Math.max(FLOOR, y); pos[i * 3 + 2] = lz;
    }
  }
  const c = new THREE.Color();
  for (let iz = 0; iz <= n; iz++) {
    for (let ix = 0; ix <= n; ix++) {
      const i = iz * (n + 1) + ix;
      const l = heights[iz * (n + 1) + Math.max(0, ix - 1)], r = heights[iz * (n + 1) + Math.min(n, ix + 1)];
      const u = heights[Math.max(0, iz - 1) * (n + 1) + ix], d = heights[Math.min(n, iz + 1) * (n + 1) + ix];
      const slope = Math.min(1, Math.hypot(r - l, d - u) / (2 * size) / 1.4);
      terrainColor(heights[i], def.peak, slope, noise2((def.x + pos[i * 3]) / 9, (def.z + pos[i * 3 + 2]) / 9, def.seed + 31), c);
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
  }
  const idx: number[] = [];
  for (let iz = 0; iz < n; iz++) {
    for (let ix = 0; ix < n; ix++) {
      const a = iz * (n + 1) + ix, b = a + 1, cc = a + n + 1, dd = cc + 1;
      if (heights[a] < FLOOR && heights[b] < FLOOR && heights[cc] < FLOOR && heights[dd] < FLOOR) continue;
      if ((ix + iz) & 1) idx.push(a, cc, b, b, cc, dd); else idx.push(a, cc, dd, a, dd, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** A translucent annulus around the shoreline with per-vertex alpha: turquoise shallows, or white foam. */
function buildRing(def: IslandDef, rel: number[], alpha: number[], rgb: THREE.Color, y: number, segs = 96): THREE.Mesh {
  const rings = rel.length;
  const pos = new Float32Array(rings * segs * 3), col = new Float32Array(rings * segs * 4);
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2, rad = shoreRadius(def, a) * rel[r];
      const i = r * segs + s;
      pos[i * 3] = Math.cos(a) * rad; pos[i * 3 + 1] = y; pos[i * 3 + 2] = Math.sin(a) * rad;
      col[i * 4] = rgb.r; col[i * 4 + 1] = rgb.g; col[i * 4 + 2] = rgb.b; col[i * 4 + 3] = alpha[r];
    }
  }
  const idx: number[] = [];
  for (let r = 0; r < rings - 1; r++) for (let s = 0; s < segs; s++) {
    const a = r * segs + s, b = r * segs + (s + 1) % segs, c = (r + 1) * segs + s, d = (r + 1) * segs + (s + 1) % segs;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 4));
  g.setIndex(idx);
  g.computeBoundingSphere();
  // Drawn in the OPAQUE pass (custom alpha blend, no depth write) between the ocean (-1) and the ships (0). As a normal
  // transparent mesh these flat rings were drawn after every ship, so whenever a hull rode a wave trough below the ring
  // plane (ocean swell is ±1.7 m, ring y 0.22-0.3) the turquoise/foam tint painted over the deck and hull. Drawn before
  // the ships, a hull always overwrites the ring wherever it is in front of it, and the ring still blends over the sea.
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
    vertexColors: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  }));
  m.renderOrder = -0.5;
  m.userData.skipAutoShadow = true;
  return m;
}

interface IslandView {
  def: IslandDef;
  group: THREE.Group;
  terrain: THREE.Mesh;
  extras: THREE.Object3D[];
  forest: ForestView;
  settle: SettlementView;
  foam: THREE.Mesh;
  shallows: THREE.Mesh;
  quality: Quality;
  /** Wind, wetness, rain splashes, mist, flags (world/islandweather.ts) and the village's night lamps (world/nightlife.ts). */
  fx: IslandWeatherFx;
  night: NightLife;
  pois: PoiView;
  terrainMat: THREE.MeshStandardMaterial;
  /** The Blender island model, once loaded (its geometries are owned by this view). */
  model?: THREE.Object3D;
  /** Material of the model's rocks and decoration (registered for wetness with the terrain). */
  decorMat: THREE.MeshStandardMaterial;
}

/** File names tried for an island's model, best first. */
export function islandModelUrls(id: string, quality: Quality): string[] {
  return [`/models/islands/${id}.${quality}.glb`, `/models/islands/${id}.glb`];
}

/** How far (m) a model's terrain may sit from groundY() before the model is refused as stale. */
export const MODEL_GROUND_TOLERANCE = 0.05;

/**
 * Whether a loaded island model's `Terrain` lies on the game's ground (groundY(), clamped at FLOOR). Trees, buildings,
 * animals and collision all use groundY(), so a model exported before the island shape changed would leave them floating
 * or buried: such a model is refused and the procedural terrain stays.
 */
export function islandModelFits(def: IslandDef, scene: THREE.Object3D): boolean {
  let terrain: THREE.Mesh | undefined;
  scene.traverse(o => { if (!terrain && o instanceof THREE.Mesh && o.name === 'Terrain') terrain = o; });
  if (!terrain) return false;
  scene.updateMatrixWorld(true);
  const pos = terrain.geometry.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 7) {
    v.fromBufferAttribute(pos, i).applyMatrix4(terrain.matrixWorld);
    if (Math.abs(v.y - Math.max(FLOOR, groundY(def.x + v.x, def.z + v.z))) > MODEL_GROUND_TOLERANCE) return false;
  }
  return true;
}

/** Put a loaded island model in place of the procedural terrain and boulders of a view. */
export function applyIslandModel(v: Pick<IslandView, 'terrain' | 'extras' | 'group' | 'terrainMat' | 'decorMat'> & { model?: THREE.Object3D }, scene: THREE.Object3D): void {
  scene.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    o.userData.skipAutoShadow = true; o.receiveShadow = true;
    const old = o.material as THREE.Material | THREE.Material[];
    o.material = o.name === 'Terrain' ? v.terrainMat : v.decorMat;
    for (const m of Array.isArray(old) ? old : [old]) m.dispose();
  });
  scene.name = 'island-model';
  v.terrain.visible = false;
  for (const e of v.extras) e.visible = false;
  v.group.add(scene);
  v.model = scene;
}

export class IslandLayer {
  private views = new Map<string, IslandView>();
  private quality: Quality = 'medium';
  private built = false;
  private rock = new THREE.DodecahedronGeometry(1, 0);
  private lights: LightPool | null = null;
  private matRock = new THREE.MeshStandardMaterial({ color: '#7d756b', roughness: 1, flatShading: true });
  /** Bumped on every rebuild so a model that finishes loading for an old set of views is dropped. */
  private generation = 0;
  private lastT = 0;

  constructor(private scene: THREE.Scene) {}

  /** The shared pool of real lamp lights (a few, moved to the lamps nearest the camera). */
  get lightPool(): LightPool | null { return this.lights; }
  /** The island views, for tests and stats. */
  get viewsById(): ReadonlyMap<string, IslandView> { return this.views; }

  setQuality(q: Quality): void {
    if (q === this.quality && this.built) return;
    this.quality = q;
    this.rebuild();
  }

  /** (Re)create every island at the current quality. */
  private rebuild(): void {
    for (const v of this.views.values()) this.disposeView(v);
    this.views.clear();
    this.lights?.dispose();
    this.lights = new LightPool(this.scene, this.quality);
    for (const def of ISLANDS) this.views.set(def.id, this.build(def));
    this.built = true;
    this.generation++;
    for (const def of ISLANDS) void this.tryGlb(def, this.generation);
  }

  private disposeView(v: IslandView): void {
    v.group.removeFromParent();
    v.terrain.geometry.dispose();
    v.shallows.geometry.dispose(); (v.shallows.material as THREE.Material).dispose();
    v.foam.geometry.dispose(); (v.foam.material as THREE.Material).dispose();
    for (const e of v.extras) if (e instanceof THREE.InstancedMesh) e.dispose();
    v.forest.dispose();
    v.settle.dispose();
    v.fx.dispose();
    v.night.dispose();
    v.pois.dispose();
    v.terrainMat.dispose();
    v.decorMat.dispose();
    v.model?.traverse(o => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
  }

  private build(def: IslandDef): IslandView {
    const group = new THREE.Group();
    group.position.set(def.x, 0, def.z);
    group.name = `island:${def.id}`;

    const terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
    const terrain = new THREE.Mesh(buildTerrain(def, TERRAIN_STEP[this.quality]), terrainMat);
    terrain.receiveShadow = true;
    terrain.userData.skipAutoShadow = true;
    group.add(terrain);

    const shallows = buildRing(def, [0.9, 1.05, 1.4, 1.8, 2.3], [0.55, 0.5, 0.32, 0.14, 0], new THREE.Color('#3fe0cc'), 0.22);
    const foam = buildRing(def, [0.96, 1.02, 1.1], [0, 0.85, 0], new THREE.Color('#ffffff'), 0.3);
    group.add(shallows, foam);

    const extras: THREE.Object3D[] = [];
    const rocks = this.rockInstances(def);
    if (rocks) { group.add(rocks); extras.push(rocks); }

    // Forest, village, hamlets, paths and villagers sit on top of the terrain (they keep drawing over a GLB island: the
    // Blender terrain follows the same shared height function).
    const fx = new IslandWeatherFx(def, this.quality);
    const forest = buildForest(def, this.quality, fx.wind);
    const settle = buildSettlementView(def, this.quality);
    const night = new NightLife(def, this.quality);
    const decorMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, flatShading: true, side: THREE.DoubleSide });
    fx.addWet(terrainMat);
    fx.addWet(decorMat);
    for (const m of forest.materials) fx.addWet(m);
    for (const m of settle.wetMaterials) fx.addWet(m);
    const pois = buildPoiView(def);
    group.add(forest.group, settle.group, pois.group, night.group, fx.group);

    this.scene.add(group);
    return { def, group, terrain, extras, forest, settle, foam, shallows, quality: this.quality, fx, night, pois, terrainMat, decorMat };
  }

  /** Boulders on the beach and the rocky summit, deterministic from the island seed. */
  private rockInstances(def: IslandDef): THREE.InstancedMesh | null {
    const spots: { x: number; z: number; s: number }[] = [];
    for (let i = 0; i < 70 && spots.length < 16; i++) {
      const a = noise2(i * 3.7, 1.3, def.seed) * Math.PI * 2 * 3 % (Math.PI * 2);
      const r = 0.55 + noise2(i * 1.9, 7.7, def.seed) * 0.5;
      const x = def.x + Math.cos(a) * shoreRadius(def, a) * r, z = def.z + Math.sin(a) * shoreRadius(def, a) * r;
      const g = groundY(x, z);
      if (g < 0.1 || g > def.peak * 0.95) continue;
      spots.push({ x, z, s: 0.6 + noise2(i, 4.1, def.seed) * 1.8 });
    }
    if (!spots.length) return null;
    const mesh = new THREE.InstancedMesh(this.rock, this.matRock, spots.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    spots.forEach((sp, i) => {
      e.set(sp.x * 0.37, sp.z * 0.61, 0);
      q.setFromEuler(e);
      m.compose(new THREE.Vector3(sp.x - def.x, groundY(sp.x, sp.z) + sp.s * 0.2, sp.z - def.z), q, new THREE.Vector3(sp.s, sp.s * 0.7, sp.s));
      mesh.setMatrixAt(i, m);
    });
    mesh.frustumCulled = false;
    mesh.userData.skipAutoShadow = true;
    return mesh;
  }

  /**
   * Swap in a Blender-made model if one is published (the file for this quality first, then the plain <id>.glb).
   * Vite's dev server answers unknown paths with index.html (HTTP 200), so the file's magic number is checked ("glTF")
   * before parsing; anything else is silently ignored. The model's meshes take the island's own materials, so they get
   * wet in the rain and flash with lightning like the procedural terrain.
   */
  private async tryGlb(def: IslandDef, generation: number): Promise<void> {
    if (typeof fetch === 'undefined' || !envModelsEnabled()) return;
    for (const url of islandModelUrls(def.id, this.quality)) {
      try {
        const res = await fetch(url);
        if (!res.ok) continue;
        const buf = await res.arrayBuffer();
        if (buf.byteLength < 12 || new TextDecoder().decode(buf.slice(0, 4)) !== 'glTF') continue;
        const gltf = await new GLTFLoader().parseAsync(buf, '');
        const v = this.views.get(def.id);
        if (!v || generation !== this.generation || v.model) return;
        if (!islandModelFits(def, gltf.scene)) {
          console.warn(`[models] ${url} does not match the island's ground (stale export); using the built-in terrain.`);
          return;
        }
        applyIslandModel(v, gltf.scene);
        return;
      } catch { /* optional asset: keep the procedural island */ }
    }
  }

  /** Animate the foam, the weather and the night life; `focus` is the camera focus (islands far beyond the fog are skipped). */
  update(t: number, focus: THREE.Vector3): void {
    const dt = this.lastT ? Math.min(0.1, Math.max(0, t - this.lastT)) : 0;
    this.lastT = t;
    const sky = currentSky(), flash = currentFlash();
    const spots: PooledSpot[] = [];
    for (const v of this.views.values()) {
      const near = Math.hypot(v.def.x - focus.x, v.def.z - focus.z) < 2600;
      v.group.visible = near;
      if (!near) continue;
      const mat = v.foam.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.55 + 0.35 * Math.sin(t * 1.3 + v.def.seed);
      const k = 1 + 0.012 * Math.sin(t * 0.9 + v.def.seed);
      v.foam.scale.set(k, 1, k);
      const close = Math.hypot(v.def.x - focus.x, v.def.z - focus.z) < v.def.radius * 3.2;
      const w = v.fx.update(t, dt, focus, sky, flash, close);
      const wv = windVector(w.windDirection);
      v.settle.update(t, dt, focus, sky.daylight, { sky, wind: { x: wv.x, z: wv.z, strength: w.wind } });
      v.night.update(t, dt, close, sky.daylight, w.rain, w.wind);
      if (close && v.night.lampGlow > 0.02) spots.push(...v.night.lightSpots());
    }
    this.lights?.update(spots, focus.x, focus.z, lampLevel(sky.daylight), t);
  }

  dispose(): void {
    for (const v of this.views.values()) this.disposeView(v);
    this.views.clear();
    this.lights?.dispose(); this.lights = null;
  }
}

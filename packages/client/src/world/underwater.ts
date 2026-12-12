// Underwater look. While the local swimmer is diving the world switches to: blue-green fog and background, the ocean
// hidden and replaced by a shimmering surface seen from below, a seabed patch that follows the diver (built from the
// shared groundY, so it is the ground the rules use), deterministic rocks / coral / seagrass / kelp, drifting bubbles,
// light shafts, glowing seabed chests and the sea life (world/sealife.ts). Nothing here changes game state.
// Cost control: the seabed and the plants are rebuilt only when the diver crosses an 8 m cell; instances are capped
// per quality; creatures are capped in sealife.ts.
import * as THREE from 'three';
import { SEABED_CHESTS, creaturesNear, groundY, seabedDepth, surfaceCreatures } from '@ahoy/shared';
import type { Quality } from '../state/store';
import { SeaLife } from './sealife';
import { waveHeight } from './waves';
import { acquireDetailTexture, releaseDetailTexture } from './ocean-textures';

/** Creatures drawn at the surface (seen from above the water) per quality. */
export const SHALLOWS_CAP: Record<Quality, number> = { low: 22, medium: 22, high: 22 }; // Same on every quality level: graphics quality only changes how things are drawn, never what is in the world (fairness).
/** The surface creatures are shown within this distance (m) of the viewer. */
export const SHALLOWS_RADIUS = 50;
import { terrainColor } from './islands';

const SHALLOW_FOG = new THREE.Color('#2aa6b0');
const DEEP_FOG = new THREE.Color('#06303f');
/** Seabed patch: half-size and cell (m). The fog hides the edge. */
const PATCH_HALF = 96;
const PATCH_CELL = 4;
const SNAP = 8;

interface QualityCfg { rocks: number; coral: number; grass: number; kelp: number; shafts: number; bubbles: number; snow?: number }
const CFG: Record<Quality, QualityCfg> = {
  low: { rocks: 30, coral: 40, grass: 80, kelp: 12, shafts: 3, bubbles: 30, snow: 60 },
  medium: { rocks: 60, coral: 90, grass: 180, kelp: 26, shafts: 5, bubbles: 56, snow: 120 },
  high: { rocks: 90, coral: 150, grass: 300, kelp: 44, shafts: 7, bubbles: 90, snow: 220 },
};

/** Small integer hash → [0, 1). */
export function hash01(x: number, z: number, s: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263) ^ Math.imul(s | 0, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Fog colour and range for a diver at `depth` metres (deeper = darker and shorter sight). Pure. */
export function underwaterFog(depth: number, out = new THREE.Color()): { color: THREE.Color; near: number; far: number } {
  const k = THREE.MathUtils.clamp(depth / 28, 0, 1);
  return { color: out.copy(SHALLOW_FOG).lerp(DEEP_FOG, k), near: 1, far: THREE.MathUtils.lerp(96, 46, k) };
}

type Decor = { kind: 'rock' | 'coral' | 'grass' | 'kelp'; x: number; y: number; z: number; s: number; r: number; c: number };

/** Plants and rocks for the 10 m cells around (cx, cz): deterministic, so they never pop or move. Pure. */
export function decorFor(cx: number, cz: number, half: number, cfg: QualityCfg): Decor[] {
  const out: Decor[] = [];
  const counts = { rock: 0, coral: 0, grass: 0, kelp: 0 };
  const cell = 10;
  const x0 = Math.floor((cx - half) / cell), x1 = Math.floor((cx + half) / cell);
  const z0 = Math.floor((cz - half) / cell), z1 = Math.floor((cz + half) / cell);
  for (let ix = x0; ix <= x1; ix++) {
    for (let iz = z0; iz <= z1; iz++) {
      const px = (ix + hash01(ix, iz, 11)) * cell, pz = (iz + hash01(ix, iz, 12)) * cell;
      const depth = seabedDepth(px, pz);
      if (depth < 1.2) continue;
      const y = -depth;
      const roll = hash01(ix, iz, 13);
      const tint = hash01(ix, iz, 14);
      if (roll < 0.1 && counts.rock < cfg.rocks) { counts.rock++; out.push({ kind: 'rock', x: px, y, z: pz, s: 0.7 + hash01(ix, iz, 15) * 2.4, r: hash01(ix, iz, 16) * 6.28, c: tint }); }
      else if (roll < 0.3 && depth < 14 && counts.coral < cfg.coral) { counts.coral++; out.push({ kind: 'coral', x: px, y, z: pz, s: 0.8 + hash01(ix, iz, 17) * 1.6, r: hash01(ix, iz, 16) * 6.28, c: tint }); }
      else if (roll < 0.65 && depth < 20) {
        for (let k = 0; k < 3 && counts.grass < cfg.grass; k++) {
          // Each blade sits at its own jittered spot, so it needs its own depth (the cell point may be deeper than the shore).
          const gx = px + (hash01(ix, iz, 20 + k) - 0.5) * 6, gz = pz + (hash01(ix, iz, 30 + k) - 0.5) * 6;
          const gd = seabedDepth(gx, gz);
          if (gd < 1.2) continue;
          counts.grass++;
          out.push({ kind: 'grass', x: gx, y: -gd, z: gz, s: 0.7 + hash01(ix, iz, 40 + k) * 0.9, r: hash01(ix, iz, 50 + k) * 6.28, c: tint });
        }
      } else if (roll < 0.76 && depth > 6 && depth < 28 && counts.kelp < cfg.kelp) { counts.kelp++; out.push({ kind: 'kelp', x: px, y, z: pz, s: 0.6 + hash01(ix, iz, 18) * 0.8, r: hash01(ix, iz, 16) * 6.28, c: tint }); }
    }
  }
  return out;
}

const SURFACE_VERT = /* glsl */ `varying vec3 vWorld; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const SURFACE_FRAG = /* glsl */ `
uniform float uTime; uniform vec3 uCam; uniform vec3 uBright; uniform vec3 uFog; uniform sampler2D uDetail;
varying vec3 vWorld;
void main(){
  vec3 rel = vWorld - uCam;
  float d = length(rel.xz);
  vec3 vd = normalize(rel);
  // Rippling surface slope from the shared detail map (two scales, opposite scroll).
  vec2 s1 = texture2D(uDetail, vWorld.xz * 0.045 + uTime * vec2(0.012, 0.007)).xy * 2.0 - 1.0;
  vec2 s2 = texture2D(uDetail, vWorld.xz * 0.16 - uTime * vec2(0.02, -0.015)).xy * 2.0 - 1.0;
  vec2 sl = (s1 * 0.6 + s2 * 0.35) * (1.0 - smoothstep(20.0, 140.0, d) * 0.7);
  vec3 n = normalize(vec3(sl.x, 1.0, sl.y));
  // Snell: air is seen only inside a ~48.6 deg cone (sin(out) = 1.333 * sin(in) < 1); beyond it the surface mirrors the sea.
  float cosI = clamp(dot(vd, n), 0.0, 1.0);
  float sinO = 1.3333 * sqrt(1.0 - cosI * cosI);
  float win = 1.0 - smoothstep(0.9, 1.04, sinO);
  float rim = smoothstep(0.7, 0.98, sinO) * win;
  float glint = pow(max(1.0 - sinO * 0.4, 0.0), 2.0);
  vec3 sky = uBright * (0.85 + 0.35 * glint + 0.25 * (s1.x + s2.y)) + vec3(0.25, 0.3, 0.2) * rim * 0.4;
  vec3 mirror = uFog * (0.55 + 0.25 * (s2.x + s1.y));
  vec3 c = mix(mirror, sky, win);
  c = mix(c, uFog, smoothstep(6.0, 140.0, d));
  gl_FragColor = vec4(c, 1.0);
}`;
const SHAFT_FRAG = /* glsl */ `
uniform float uOpacity; uniform float uTime; uniform float uSeed; varying vec2 vUv;
void main(){
  float across = 1.0 - abs(vUv.x*2.0-1.0);
  float down = 1.0 - vUv.y;
  // Soft, flickering streaks inside each shaft instead of one flat wedge.
  float streak = 0.65 + 0.35 * sin(vUv.x * 23.0 + uSeed * 5.0 + uTime * 0.7) * sin(vUv.x * 9.0 - uSeed + uTime * 0.4 + vUv.y * 3.0);
  gl_FragColor = vec4(vec3(0.75,1.0,0.95), uOpacity * across*across * down*down * streak);
}`;
const SHAFT_VERT = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;

export interface UnderwaterFrame {
  /** The local swimmer is diving. */
  diving: boolean;
  camera: THREE.Camera;
  /** The diver's (or camera's) world X/Z and depth (m). */
  x: number; z: number; depth: number;
  /** Client time (s) for animation; server-synced time (s) for the creatures. */
  t: number; worldT: number; dt: number;
  quality: Quality;
  /** Not diving, in the sea: draw the wildlife that can be seen from the surface. */
  surface?: boolean;
}

export class Underwater {
  readonly group = new THREE.Group();
  readonly life: SeaLife;
  /** Wildlife seen from above the water (swimming at the surface, wading, or sailing over a reef). */
  readonly shallows: SeaLife;
  private fog = new THREE.Color();
  private active = false;
  private quality: Quality | null = null;
  private seabed: THREE.Mesh;
  private seabedKey = '';
  private surface: THREE.Mesh;
  private surfaceMat: THREE.ShaderMaterial;
  private dome: THREE.Mesh;
  private shafts: THREE.Mesh[] = [];
  private bubbles: THREE.Points;
  private bubblePos: Float32Array;
  private chests = new THREE.Group();
  private glows: THREE.Sprite[] = [];
  private decorKey = '';
  private decor: Decor[] = [];
  private rocks: THREE.InstancedMesh | null = null;
  private corals: THREE.InstancedMesh | null = null;
  private grass: THREE.InstancedMesh | null = null;
  private kelp: THREE.InstancedMesh | null = null;
  private rockGeo = new THREE.DodecahedronGeometry(1, 0);
  private coralGeo: THREE.BufferGeometry;
  private grassGeo = new THREE.ConeGeometry(0.07, 1.1, 3).translate(0, 0.55, 0);
  private kelpGeo = new THREE.CylinderGeometry(0.06, 0.1, 6, 5).translate(0, 3, 0);
  private white = new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true });
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private tmpC = new THREE.Color();
  private detail = acquireDetailTexture();
  private lightU = { uCausMap: { value: this.detail as THREE.Texture }, uCausT: { value: 0 }, uCausAmt: { value: 1 } };
  private snow: THREE.Points;
  private snowPos: Float32Array;
  private snowCount = 120;
  private disposed = false;

  constructor(private scene: THREE.Scene) {
    this.life = new SeaLife(scene);
    this.shallows = new SeaLife(scene);
    this.shallows.setVisible(true);
    this.group.visible = false;
    this.group.name = 'underwater';

    // Enclosing dome: hides the sky and anything beyond the fog.
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(520, 16, 10), new THREE.MeshBasicMaterial({ color: '#2aa6b0', side: THREE.BackSide, fog: false, depthWrite: true }));
    this.dome.renderOrder = -1000;
    this.dome.frustumCulled = false;
    this.group.add(this.dome);

    this.surfaceMat = new THREE.ShaderMaterial({
      vertexShader: SURFACE_VERT, fragmentShader: SURFACE_FRAG,
      uniforms: { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uBright: { value: new THREE.Color('#9be8e0') }, uFog: { value: new THREE.Color() }, uDetail: { value: this.detail } },
    });
    this.surface = new THREE.Mesh(new THREE.CircleGeometry(330, 40).rotateX(Math.PI / 2), this.surfaceMat);
    this.surface.frustumCulled = false;
    this.group.add(this.surface);

    const sg = new THREE.PlaneGeometry(5, 38).translate(0, -19, 0);
    for (let i = 0; i < 7; i++) {
      const mat = new THREE.ShaderMaterial({ vertexShader: SHAFT_VERT, fragmentShader: SHAFT_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { uOpacity: { value: 0.12 }, uTime: { value: 0 }, uSeed: { value: i * 1.37 } } });
      const s = new THREE.Mesh(sg, mat);
      s.frustumCulled = false;
      s.renderOrder = 5;
      this.shafts.push(s); this.group.add(s);
    }

    const n = 90;
    this.bubblePos = new Float32Array(n * 3);
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.BufferAttribute(this.bubblePos, 3));
    this.bubbles = new THREE.Points(bg, new THREE.PointsMaterial({ color: '#dffcff', size: 0.16, transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.bubbles.frustumCulled = false;
    this.group.add(this.bubbles);

    // Marine snow / plankton: drifts with a slow current, wrapped around the diver (no allocation per frame).
    this.snowPos = new Float32Array(220 * 3);
    for (let i = 0; i < 220; i++) { this.snowPos[i * 3] = (hash01(i, 1, 91) - 0.5) * 20; this.snowPos[i * 3 + 1] = (hash01(i, 2, 91) - 0.5) * 12; this.snowPos[i * 3 + 2] = (hash01(i, 3, 91) - 0.5) * 20; }
    const sg2 = new THREE.BufferGeometry();
    sg2.setAttribute('position', new THREE.BufferAttribute(this.snowPos, 3));
    this.snow = new THREE.Points(sg2, new THREE.PointsMaterial({ color: '#d8f2ea', size: 0.07, transparent: true, opacity: 0.5, depthWrite: false, sizeAttenuation: true }));
    this.snow.frustumCulled = false;
    this.group.add(this.snow);

    this.patchLighting(this.white, false);

    const sbGeo = new THREE.BufferGeometry();
    const cells = Math.round((PATCH_HALF * 2) / PATCH_CELL) + 1;
    sbGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(cells * cells * 3), 3));
    sbGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(cells * cells * 3), 3));
    const idx: number[] = [];
    for (let iz = 0; iz < cells - 1; iz++) for (let ix = 0; ix < cells - 1; ix++) {
      const a = iz * cells + ix, b = a + 1, c = a + cells, d = c + 1;
      if ((ix + iz) & 1) idx.push(a, c, b, b, c, d); else idx.push(a, c, d, a, d, b);
    }
    sbGeo.setIndex(idx);
    const sbMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.patchLighting(sbMat, true);
    this.seabed = new THREE.Mesh(sbGeo, sbMat);
    this.seabed.frustumCulled = false;
    this.seabed.userData.skipAutoShadow = true;
    this.group.add(this.seabed);

    // Corals: three cones fused into one clump.
    const cone = (r: number, h: number, x: number, z: number, tilt: number) => new THREE.ConeGeometry(r, h, 5).translate(0, h / 2, 0).rotateZ(tilt).translate(x, 0, z).toNonIndexed();
    this.coralGeo = mergeSimple([cone(0.35, 1.2, 0, 0, 0), cone(0.25, 0.9, 0.5, 0.2, -0.3), cone(0.22, 0.8, -0.4, 0.3, 0.35)]);

    this.buildChests();
    this.chests.traverse(o => { o.userData.skipAutoShadow = true; });
    this.group.add(this.chests);
    scene.add(this.group);
  }

  /**
   * Caustics, depth colour absorption (red goes first) and, on the seabed, sand-ripple normals, injected into a lit
   * material. The uniforms are shared, so one update drives every patched material.
   */
  private patchLighting(mat: THREE.MeshLambertMaterial, sand: boolean): void {
    const U = this.lightU;
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vCW;')
        .replace('#include <project_vertex>', `#include <project_vertex>
  vec4 cwp = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
  cwp = instanceMatrix * cwp;
  #endif
  vCW = (modelMatrix * cwp).xyz;`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vCW; uniform sampler2D uCausMap; uniform float uCausT; uniform float uCausAmt;')
        .replace('#include <color_fragment>', `#include <color_fragment>
  float cdep = max(-vCW.y, 0.0);
  float c1 = texture2D(uCausMap, vCW.xz * 0.11 + uCausT * vec2(0.02, 0.013)).b;
  float c2 = texture2D(uCausMap, vCW.xz * 0.083 - uCausT * vec2(0.016, -0.021) + 0.5).b;
  float caus = pow(clamp(c1 * c2 * 2.6, 0.0, 1.5), 1.3) * exp(-cdep * 0.06) * uCausAmt;
  diffuseColor.rgb *= exp(-cdep * vec3(0.14, 0.045, 0.022)) * (1.0 + caus * 1.6);`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  ${sand ? `{
    vec4 sd = texture2D(uCausMap, vCW.xz * 0.23);
    float rp = sin(dot(vCW.xz, vec2(0.8, 0.6)) * 3.4 + sd.a * 7.0) * 0.5 + sin(dot(vCW.xz, vec2(-0.3, 0.95)) * 6.1 + sd.b * 4.0) * 0.2;
    vec2 sl = (sd.xy * 2.0 - 1.0) * 0.9 + vec2(0.8, 0.6) * rp * 0.35;
    normal = normalize(normal + mat3(viewMatrix) * vec3(sl.x, 0.0, sl.y) * 0.6);
  }` : ''}`);
    };
    mat.customProgramCacheKey = () => (sand ? 'uw-sand' : 'uw-decor');
  }

  private buildChests(): void {
    const box = new THREE.BoxGeometry(1.1, 0.6, 0.7).translate(0, 0.3, 0);
    const lid = new THREE.BoxGeometry(1.14, 0.1, 0.74).translate(0, 0.62, 0);
    const wood = new THREE.MeshLambertMaterial({ color: '#6b4a2b', flatShading: true });
    const gold = new THREE.MeshLambertMaterial({ color: '#d9a82e', emissive: '#6b4a05', flatShading: true });
    const glowTex = glowTexture();
    for (const c of SEABED_CHESTS) {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(box, wood), new THREE.Mesh(lid, gold));
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: '#ffe08a', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
      glow.scale.setScalar(5); glow.position.y = 0.7;
      g.add(glow); this.glows.push(glow);
      g.position.set(c.x, -seabedDepth(c.x, c.z) + 0.05, c.z);
      g.rotation.y = c.x * 0.1;
      g.userData.chest = c;
      this.chests.add(g);
    }
  }

  get isActive(): boolean { return this.active; }

  /** Keep a diver's camera under the surface and above the seabed. Call after the render camera is final. */
  clampCamera(camera: THREE.Camera, diving: boolean): void {
    if (!diving) return;
    const floor = groundY(camera.position.x, camera.position.z) + 0.6;
    camera.position.y = Math.max(Math.min(camera.position.y, -0.45), Math.min(floor, -0.5));
  }

  update(f: UnderwaterFrame): void {
    const cam = f.camera.position;
    const on = f.diving && cam.y < -0.2;
    if (f.quality !== this.quality) { this.quality = f.quality; this.setQuality(f.quality); }
    if (on !== this.active) this.setActive(on);
    this.updateShallows(f, !on);
    if (!on) return;

    // Fog / background: written after the atmosphere update, which rewrites them every frame when we are not active.
    const fg = underwaterFog(f.depth, this.fog);
    const sceneFog = this.scene.fog as THREE.Fog | null;
    if (sceneFog) { sceneFog.color.copy(fg.color); sceneFog.near = fg.near; sceneFog.far = fg.far; }
    if (this.scene.background instanceof THREE.Color) this.scene.background.copy(fg.color);
    (this.dome.material as THREE.MeshBasicMaterial).color.copy(fg.color);

    this.dome.position.copy(cam);
    this.surface.position.set(cam.x, 0, cam.z);
    this.surfaceMat.uniforms.uTime.value = f.t;
    this.lightU.uCausT.value = f.t;
    this.surfaceMat.uniforms.uCam.value.copy(cam);
    (this.surfaceMat.uniforms.uFog.value as THREE.Color).copy(fg.color);

    this.updateSeabed(cam.x, cam.z);
    this.updateDecor(cam.x, cam.z, f.t);
    this.updateShafts(cam, f.t);
    this.updateBubbles(cam, f.dt);
    this.updateSnow(cam, f.dt, f.t);
    this.updateChests(cam, f.t);
    this.life.update(creaturesNear(f.x, f.z, f.worldT, 70), f.worldT, f);
  }

  /** Reef dwellers rising near the surface, seen from a boat, a beach or the water; hidden when diving (the full sea life shows then). */
  private updateShallows(f: UnderwaterFrame, show: boolean): void {
    const cap = SHALLOWS_CAP[f.quality];
    if (!show || !f.surface || cap === 0) { this.shallows.update([], f.worldT, f); return; }
    this.shallows.cap = cap;
    this.shallows.update(surfaceCreatures(f.x, f.z, f.worldT, SHALLOWS_RADIUS), f.worldT, f, (x, z) => waveHeight(x, z, f.t));
  }

  private setQuality(q: Quality): void {
    this.life.setQuality(q);
    const cfg = CFG[q];
    this.shafts.forEach((s, i) => { s.visible = i < cfg.shafts; });
    (this.bubbles.geometry as THREE.BufferGeometry).setDrawRange(0, cfg.bubbles);
    this.snowCount = cfg.snow ?? 120;
    this.snow.geometry.setDrawRange(0, this.snowCount);
    this.decorKey = '';
    const mk = (geo: THREE.BufferGeometry, n: number, old: THREE.InstancedMesh | null): THREE.InstancedMesh => {
      if (old) { old.removeFromParent(); old.dispose(); }
      const mesh = new THREE.InstancedMesh(geo, this.white, Math.max(1, n));
      mesh.count = 0; mesh.frustumCulled = false; mesh.userData.skipAutoShadow = true;
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, n) * 3), 3);
      this.group.add(mesh);
      return mesh;
    };
    this.rocks = mk(this.rockGeo, cfg.rocks, this.rocks);
    this.corals = mk(this.coralGeo, cfg.coral, this.corals);
    this.grass = mk(this.grassGeo, cfg.grass, this.grass);
    this.kelp = mk(this.kelpGeo, cfg.kelp, this.kelp);
  }

  private setActive(on: boolean): void {
    this.active = on;
    this.group.visible = on;
    this.life.setVisible(on);
    const ocean = this.scene.userData.ahoyOcean as { mesh: THREE.Mesh } | undefined;
    if (ocean) ocean.mesh.visible = !on;
    if (!on) this.life.clear();
  }

  private updateSeabed(x: number, z: number): void {
    const ox = Math.round(x / SNAP) * SNAP, oz = Math.round(z / SNAP) * SNAP;
    const key = `${ox},${oz}`;
    if (key === this.seabedKey) return;
    this.seabedKey = key;
    const g = this.seabed.geometry as THREE.BufferGeometry;
    const pos = g.getAttribute('position') as THREE.BufferAttribute, col = g.getAttribute('color') as THREE.BufferAttribute;
    const cells = Math.round((PATCH_HALF * 2) / PATCH_CELL) + 1;
    for (let iz = 0; iz < cells; iz++) {
      for (let ix = 0; ix < cells; ix++) {
        const i = iz * cells + ix;
        const wx = ox - PATCH_HALF + ix * PATCH_CELL, wz = oz - PATCH_HALF + iz * PATCH_CELL;
        const y = groundY(wx, wz);
        pos.setXYZ(i, wx, Math.min(y, 0.2) - 0.04, wz);
        terrainColor(Math.min(y, -0.05), 10, 0.1, hash01(Math.round(wx / 3), Math.round(wz / 3), 5), this.tmpC);
        const deepen = THREE.MathUtils.clamp(-y / 40, 0, 0.55);
        col.setXYZ(i, this.tmpC.r * (1 - deepen), this.tmpC.g * (1 - deepen * 0.7), this.tmpC.b * (1 - deepen * 0.5));
      }
    }
    pos.needsUpdate = true; col.needsUpdate = true;
    g.computeVertexNormals();
    g.computeBoundingSphere();
  }

  private updateDecor(x: number, z: number, t: number): void {
    const ox = Math.round(x / SNAP) * SNAP, oz = Math.round(z / SNAP) * SNAP;
    const key = `${ox},${oz},${this.quality}`;
    if (key !== this.decorKey && this.quality) {
      this.decorKey = key;
      this.decor = decorFor(ox, oz, PATCH_HALF - 8, CFG[this.quality]);
      const kinds = { rock: this.rocks, coral: this.corals, grass: this.grass, kelp: this.kelp } as const;
      for (const m of Object.values(kinds)) if (m) m.count = 0;
      for (const d of this.decor) {
        const mesh = kinds[d.kind];
        if (!mesh || mesh.count >= mesh.instanceMatrix.count) continue;
        const i = mesh.count++;
        this.tmpC.setHSL(d.kind === 'coral' ? [0.0, 0.04, 0.85, 0.92, 0.55][Math.floor(d.c * 5)] : d.kind === 'rock' ? 0.08 : d.kind === 'kelp' ? 0.2 : 0.3,
          d.kind === 'rock' ? 0.05 : 0.55, d.kind === 'rock' ? 0.35 + d.c * 0.15 : 0.45 + d.c * 0.1);
        mesh.setColorAt(i, this.tmpC);
      }
      for (const m of Object.values(kinds)) if (m?.instanceColor) m.instanceColor.needsUpdate = true;
    }
    // Matrices every frame: rocks and corals are still, grass and kelp sway.
    const cnt = { rock: 0, coral: 0, grass: 0, kelp: 0 };
    for (const d of this.decor) {
      const mesh = { rock: this.rocks, coral: this.corals, grass: this.grass, kelp: this.kelp }[d.kind];
      if (!mesh) continue;
      const i = cnt[d.kind]++;
      if (i >= mesh.count) continue;
      const sway = d.kind === 'grass' || d.kind === 'kelp' ? Math.sin(t * (d.kind === 'kelp' ? 0.7 : 1.3) + d.x * 0.3 + d.z * 0.2) * (d.kind === 'kelp' ? 0.12 : 0.18) : 0;
      this.e.set(sway, d.r, sway * 0.6);
      this.q.setFromEuler(this.e);
      const sy = d.kind === 'kelp' ? d.s * (1 + hash01(Math.round(d.x), Math.round(d.z), 3) * 0.8) : d.kind === 'rock' ? d.s * 0.7 : d.s;
      this.m.compose(new THREE.Vector3(d.x, d.y + (d.kind === 'rock' ? d.s * 0.15 : -0.05), d.z), this.q, new THREE.Vector3(d.s, sy, d.s));
      mesh.setMatrixAt(i, this.m);
    }
    for (const m of [this.rocks, this.corals, this.grass, this.kelp]) if (m) m.instanceMatrix.needsUpdate = true;
  }

  private updateShafts(cam: THREE.Vector3, t: number): void {
    this.shafts.forEach((s, i) => {
      if (!s.visible) return;
      const a = i * 2.4 + 0.7, r = 8 + (i % 4) * 7;
      s.position.set(cam.x + Math.cos(a) * r + Math.sin(t * 0.1 + i) * 2, 0, cam.z + Math.sin(a) * r);
      s.rotation.set(0.28, a, 0.12 * Math.sin(t * 0.2 + i));
      (s.material as THREE.ShaderMaterial).uniforms.uTime.value = t;
      (s.material as THREE.ShaderMaterial).uniforms.uOpacity.value = 0.09 + 0.06 * Math.sin(t * 0.6 + i * 1.9);
    });
  }

  private updateBubbles(cam: THREE.Vector3, dt: number): void {
    const p = this.bubblePos;
    for (let i = 0; i < p.length; i += 3) {
      if (p[i + 1] === 0 && p[i] === 0) { // first use: scatter around the camera
        p[i] = cam.x + (Math.random() - 0.5) * 14; p[i + 1] = cam.y + (Math.random() - 0.5) * 10; p[i + 2] = cam.z + (Math.random() - 0.5) * 14;
      }
      p[i + 1] += dt * (0.7 + ((i / 3) % 5) * 0.18);
      p[i] += Math.sin(p[i + 1] * 1.7 + i) * dt * 0.15;
      if (p[i + 1] > -0.3 || Math.hypot(p[i] - cam.x, p[i + 2] - cam.z) > 12 || p[i + 1] < cam.y - 8) {
        p[i] = cam.x + (Math.random() - 0.5) * 14; p[i + 1] = cam.y - 3 - Math.random() * 4; p[i + 2] = cam.z + (Math.random() - 0.5) * 14;
      }
    }
    (this.bubbles.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }

  private updateSnow(cam: THREE.Vector3, dt: number, t: number): void {
    const p = this.snowPos, n = this.snowCount * 3, W = 20, H = 12;
    // Slow current plus a gentle sink; each particle wobbles on its own phase.
    const cx = Math.sin(t * 0.05) * 0.12 + 0.1, cz = Math.cos(t * 0.04) * 0.08;
    for (let i = 0; i < n; i += 3) {
      const k = i / 3;
      p[i]! += (cx + Math.sin(t * 0.6 + k) * 0.03) * dt;
      p[i + 1]! += (-0.02 + Math.sin(t * 0.4 + k * 1.7) * 0.02) * dt;
      p[i + 2]! += (cz + Math.cos(t * 0.5 + k * 0.7) * 0.03) * dt;
      // Wrap into a box around the camera (positions are stored world-space; offsets re-centre when the diver moves).
      let dx = p[i]! - cam.x, dy = p[i + 1]! - cam.y, dz = p[i + 2]! - cam.z;
      dx -= Math.floor((dx + W / 2) / W) * W; dz -= Math.floor((dz + W / 2) / W) * W; dy -= Math.floor((dy + H / 2) / H) * H;
      p[i] = cam.x + dx; p[i + 1] = Math.min(cam.y + dy, -0.5); p[i + 2] = cam.z + dz;
    }
    (this.snow.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }

  private updateChests(cam: THREE.Vector3, t: number): void {
    this.chests.children.forEach((g, i) => {
      const c = g.userData.chest as { x: number; z: number };
      g.visible = Math.hypot(c.x - cam.x, c.z - cam.z) < 150;
      const glow = this.glows[i];
      if (glow) glow.material.opacity = 0.45 + 0.25 * Math.sin(t * 2 + i);
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.setActive(false);
    this.life.clear();
    this.group.removeFromParent();
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose()); else mat?.dispose();
    });
    this.white.dispose();
    for (const g of [this.rockGeo, this.coralGeo, this.grassGeo, this.kelpGeo]) g.dispose();
    releaseDetailTexture();
  }
}

function mergeSimple(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let n = 0;
  for (const p of parts) n += p.getAttribute('position').count;
  const pos = new Float32Array(n * 3);
  let o = 0;
  for (const p of parts) { const a = p.getAttribute('position').array as ArrayLike<number>; for (let i = 0; i < a.length; i++) pos[o++] = a[i]; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

function glowTexture(): THREE.Texture {
  const size = 64;
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  if (!canvas) return new THREE.Texture();
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,0.35)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

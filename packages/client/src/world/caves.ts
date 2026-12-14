// Island caves, client side (Development Update 01; rules and geometry live in shared/src/caves.ts).
//
//  * OUTSIDE (Update 05): every cave entrance is a large opening in a rock outcrop, sized and styled per cave (shared `mouth`):
//    a swept, displaced rock tunnel with a thick weathered skin (cave-geometry.ts), faced with fractured crag / boulder rocks
//    (rock-geometry.ts) under the procedural rock texture (surface-detail.ts), stalactite fangs and roots at the lip, ferns.
//  * INSIDE: the interior (a detached space, see shared caves.ts) is built from the shared depth / floor / roof functions the
//    server walks on: one finely displaced, textured rock shell with strata and flowstone, real speleothems (stalactites,
//    stalagmites, columns), wall boulders and rubble, pools with rims, lanterns, chests, the sword, bats and crabs.
//    Built lazily the first time you go in, and shown only while you are in it: the rest of the world is hidden and the
//    lighting (fog, a torch that follows you, a daylight glow at the mouth) is set for a cave that stays readable.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  ALTAR_CAVE_ID, MOONFANG_CAVE_ID, ECHO_HOLLOW_ID, allCaves, caveAt, caveDepth, caveFloorY, caveRoofY, creaturePose, groundY, hash, laneDist, noise2,
  type CaveContainer, type CaveCreature, type CaveDef,
} from '@ahoy/shared';
import { getQuestWorld } from './quest-world';
import { ROCK_STYLES, fbm3, realisticRock } from './rock-geometry';
import { applySurfaceDetail } from './surface-detail';
import { buildMouthShell, columnGeometry, fernGeometry, speleothemGeometry, vineGeometry } from './cave-geometry';
import { ArenaDressing } from './cave-arena';
import { AltarDressing } from './altar-dressing';
import { TORCH_CAPS, TorchSet, interiorFloor, planEntranceTorches, planInteriorTorches, torchLit } from './cave-torches';
import { ExitOpening, exitLight } from './cave-exit';
import { CaveDetail } from './cave-detail';
import { CaveLandmarks } from './cave-landmarks';
import { readSky, sm as smooth01 } from './cave-fx';
import type { Quality } from '../state/store';
import { EmpressView } from './empress-view';
import { GorgathView } from './gorgath-view';
import { MoonfangView } from './moonfang-view';
import { createCaveBat, createCaveCrab, type CaveRig } from './animal-cave';

const sm = (a: number, b: number, v: number): number => THREE.MathUtils.smoothstep(v, a, b);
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
  chests: { c: CaveContainer; root: THREE.Object3D; lid?: THREE.Object3D; glint?: THREE.Sprite; sword?: boolean; coins?: THREE.Object3D }[];
  creatures: { c: CaveCreature; root: THREE.Group; wings?: THREE.Object3D[]; flee: THREE.Vector2; legs?: THREE.Object3D[]; rig?: CaveRig }[];
  water: THREE.Mesh | null; lanterns: THREE.Vector3[]; glows: THREE.Sprite[];
  /** The boss-arena dressing (caves with a `cave.arena`; see cave-arena.ts). */
  arena?: ArenaDressing | AltarDressing; empress?: EmpressView; gorgath?: GorgathView; moonfang?: MoonfangView;
  /** Burning torches on the walls (cave-torches.ts), the daylight opening of the exit (cave-exit.ts) and the extra detail (cave-detail.ts). */
  /** The resumable shell-building task (see buildShell). */
  shell?: () => boolean; formations?: () => boolean;
  torches?: TorchSet; exit?: ExitOpening; detail?: CaveDetail; landmarks?: CaveLandmarks;
}

/** How close (m) you must be to an entrance for its interior to start building in the background, a step or two per frame. */
export const PREBUILD_RADIUS = 170;
/** Soft per-frame budget (ms) for those background build steps (one step always runs, so the build always finishes). */
export const PREBUILD_BUDGET_MS = 5;
/** The fade overlay: fully black for HOLD ms (the world swap and any residual work hide behind it), then clears over FADE ms. */
const FADE_HOLD_MS = 140, FADE_MS = 600;

/** A cave whose interior is being built in steps (see CaveLayer.prepare). */
interface Pending { it: Interior; steps: (() => boolean | void)[]; i: number }

export interface CaveFrame { t: number; dt: number; camera: THREE.PerspectiveCamera; own: { x: number; y: number; z: number } | null }

export class CaveLayer {
  /** Outside part: all entrances. */
  readonly outer = new THREE.Group();
  /** Inside part: the interiors (each built on first visit). */
  readonly inner = new THREE.Group();
  /** The cave the local player is in, or null. */
  current: CaveDef | null = null;
  private interiors = new Map<string, Interior>();
  /** Where the Empress listens for `isl_boss` messages (set by the world: store.onMessage). */
  subscribe?: (cb: (m: unknown) => void) => () => void;
  /** Camera shake from Gorgath's blows (amplitude 0..1 at the viewer); set by the world. */
  onShake?: (amp: number) => void;
  private tex = glowTexture();
  private ambient = new THREE.AmbientLight(0x6a6c80, 0.9);
  private torch = new THREE.PointLight(TORCH_COLOR, 11, 18, 1.7);
  private mouth = new THREE.PointLight(0xd8ecff, 12, 18, 1.8);
  /** Outside: the glow of daylight (or firelight at night) inside the nearest entrance, so the recess reads as a hollow you can see into. */
  // THE LIGHT SET NEVER CHANGES (this is the cure for the enter/leave freeze). three.js keys every material's shader program on the
  // number of lights, so adding/removing/hiding a light recompiled every material in the world on each transition, and released
  // (destroyed) the old programs. All of these stay `visible` for the layer's whole life; outside the caves they sit at intensity 0
  // (the mouth light doubles as the daylight glow in the nearest entrance's recess), and inside the sun, hemisphere and fill go to 0.
  // The pooled real lights: the nearest lanterns, braziers and torches light themselves (2 on low, up to 4 on high).
  private lantern: THREE.PointLight[];
  private pickIdx = [-1, -1, -1, -1]; private pickD = [0, 0, 0, 0];
  /** Interiors being built in the background, and the ones whose shaders were pre-compiled. */
  private pending = new Map<string, Pending>();
  private compiled = new Set<string>();
  /** The renderer and camera, learnt from a zero-size probe mesh's onBeforeRender (the layer is not handed them). */
  private gl: THREE.WebGLRenderer | null = null; private glCam: THREE.Camera | null = null;
  /** Outside: the torches of every entrance (lit from dusk to dawn). */
  private outerTorches: TorchSet | null = null;
  private hidden = new Map<THREE.Object3D, boolean>();
  private fade = document.createElement('div');
  private fadeStart = -1e9; private fadeShown = '';
  private savedEnv = 0.45;
  private wasIn = false;

  private quality: () => Quality;

  constructor(private scene: THREE.Scene, quality: () => Quality = () => 'medium') {
    this.quality = quality;
    this.lantern = Array.from({ length: Math.max(2, TORCH_CAPS[quality()].lights) }, () => new THREE.PointLight(0xffa24a, 0, 11, 1.8));
    this.outer.name = 'caves-outer'; this.inner.name = 'caves-inner';   // `inner` stays visible: it carries the always-on lights (interiors hide themselves)
    this.buildEntrances();
    this.buildEntranceTorches();
    for (const l of [this.ambient, this.torch, this.mouth, ...this.lantern]) { l.intensity = 0; this.inner.add(l); }
    this.mouth.distance = 18; this.mouth.decay = 1.8;
    // A degenerate, colourless triangle that is always drawn: its onBeforeRender hands us the renderer for warm().
    const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    const probe = new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
    probe.frustumCulled = false; probe.name = 'cave-probe'; probe.userData.skipAutoShadow = true;
    probe.onBeforeRender = (r, _s, cam) => { this.gl = r; this.glCam = cam; };
    this.outer.add(probe);
    scene.add(this.outer, this.inner);
    Object.assign(this.fade.style, { position: 'fixed', inset: '0', background: '#000', opacity: '0', pointerEvents: 'none', zIndex: '5', transition: 'none' } satisfies Partial<CSSStyleDeclaration>);
    document.body.appendChild(this.fade);
  }

  /** Cross-fade when the server says you went in or out. */
  flash(): void {
    const now = performance.now();
    if (now - this.fadeStart < 350) return;   // the transition already started its own fade: do not blink twice
    this.fadeStart = now; this.setFade('1');
  }
  private setFade(v: string): void { if (v !== this.fadeShown) { this.fadeShown = v; this.fade.style.opacity = v; } }

  // ───────── Entrances (on the islands) ─────────

  /** Rock material for everything of the caves: the island rock's look (vertex colours + the procedural rock texture). */
  private rockMaterial(side: THREE.Side = THREE.FrontSide, kind: 'rock' | 'cave' = 'rock'): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, side });
    applySurfaceDetail(m, kind, this.quality());
    return m;
  }

  private buildEntrances(): void {
    const caves = allCaves();
    if (!caves.length) return;
    const q = this.quality();
    // 1. The tunnel and its outer skin, one merged mesh for every entrance.
    const shells = caves.map(c => buildMouthShell(c));
    const shell = new THREE.Mesh(mergeGeometries(shells)!, this.rockMaterial(THREE.DoubleSide));
    shells.forEach(g => g.dispose());
    shell.frustumCulled = false; shell.castShadow = true; shell.receiveShadow = false; shell.userData.skipAutoShadow = true; shell.name = 'cave-entrances';   // the recess is lit by daylight, not shadowed black by its own skin
    this.outer.add(shell);
    // 2. The face: fractured rocks (the same generator as the island rocks), instanced per shape.
    const detail = q === 'low' ? 1 : 0;
    const styles = { crag: { ...ROCK_STYLES.crag, detail: 3 - detail }, boulder: { ...ROCK_STYLES.boulder, detail: 3 - detail }, rock: ROCK_STYLES.rock, pebble: ROCK_STYLES.pebble };
    const seeds = [301, 313, 337];
    const buckets = new Map<string, { kind: keyof typeof styles; variant: number; items: THREE.Matrix4[]; colors: THREE.Color[] }>();
    const lo = new THREE.Color('#6a645a'), hi = new THREE.Color('#a8a295');
    const e = new THREE.Euler(), qn = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3();
    for (const c of caves) {
      const cy = Math.cos(c.yaw), sy = Math.sin(c.yaw);
      for (const r of c.mouth.rocks) {
        const x = c.x + r.u * cy + r.w * sy, z = c.z - r.u * sy + r.w * cy;
        const h = Math.min(r.h, 2.6 * r.r + 1.2), syc = h / 1.5;
        const bottom = r.lift > 1 ? c.padY + r.lift : Math.min(c.padY + r.lift, groundY(x, z) - 0.4);
        e.set(0, r.yaw, 0); qn.setFromEuler(e); sc.set(r.r, syc, r.r * (0.8 + 0.4 * ((r.tone * 7.3) % 1)));
        ps.set(x, bottom + 0.5 * syc, z);
        const key = `${r.kind}${r.variant}`;
        let b = buckets.get(key);
        if (!b) buckets.set(key, b = { kind: r.kind, variant: r.variant, items: [], colors: [] });
        b.items.push(new THREE.Matrix4().compose(ps, qn, sc));
        b.colors.push(new THREE.Color().lerpColors(lo, hi, r.tone));
      }
    }
    const faceMat = this.rockMaterial();
    for (const b of buckets.values()) {
      const geo = realisticRock(seeds[b.variant]! + (b.kind === 'crag' ? 0 : b.kind === 'boulder' ? 40 : b.kind === 'rock' ? 80 : 120), styles[b.kind]);
      const mesh = new THREE.InstancedMesh(geo, faceMat, b.items.length);
      b.items.forEach((m, i) => { mesh.setMatrixAt(i, m); mesh.setColorAt(i, b.colors[i]!); });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.frustumCulled = false; mesh.castShadow = true; mesh.receiveShadow = true; mesh.userData.skipAutoShadow = true; mesh.name = `cave-face-${b.kind}`;
      this.outer.add(mesh);
    }
    // 3. Lip: stalactite fangs, hanging roots, ferns.
    this.buildLip(caves);
  }

  /** Two posts and one wall torch at every entrance, burning from dusk to dawn (no real lights: glow, pools and flames only). */
  private buildEntranceTorches(): void {
    const sites = allCaves().flatMap(c => planEntranceTorches(c));
    if (!sites.length) return;
    this.outerTorches = new TorchSet(sites, this.quality(), (x, z) => groundY(x, z), 'cave-entrance-torches');
    this.outer.add(this.outerTorches.group);
  }

  /** Roof height (above the pad) of a mouth at local (u, w): the arch of the opening, lowered toward the back. */
  private roofAt(c: CaveDef, u: number, w: number): number {
    const m = c.mouth, a = Math.min(0.999, Math.abs(u) / m.halfW), f = Math.min(1, Math.max(0, -w / m.depth));
    return m.height * (1 - 0.4 * sm(0.3, 1, f)) * Math.pow(1 - Math.pow(a, m.exp), 1 / m.exp);
  }

  private buildLip(caves: CaveDef[]): void {
    const tite = new THREE.InstancedMesh(speleothemGeometry(11, false), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), caves.length * 14);
    const fern = fernGeometry(), vine = vineGeometry();
    const ferns: THREE.Matrix4[] = [], vines: THREE.Matrix4[] = [];
    const m4 = new THREE.Matrix4(), qn = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3(), flip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
    let n = 0;
    for (const c of caves) {
      const m = c.mouth, cy = Math.cos(c.yaw), sy = Math.sin(c.yaw);
      const at = (u: number, w: number): [number, number] => [c.x + u * cy + w * sy, c.z - u * sy + w * cy];
      for (let i = 0; i < 14; i++) {
        const u = (hash(i, 7, c.seed) - 0.5) * 1.7 * m.halfW, w = -0.4 - hash(i, 8, c.seed) * Math.min(6, m.depth * 0.6);
        const roof = this.roofAt(c, u, w);
        if (roof < 1.2) { tite.setMatrixAt(n++, m4.makeScale(0, 0, 0)); continue; }
        const [x, z] = at(u, w), wd = 0.35 + hash(i, 9, c.seed) * 0.5, len = 0.9 + hash(i, 10, c.seed) * 1.5 * (m.height / 6);
        ps.set(x, c.padY + roof + 0.7, z); sc.set(wd, len, wd); tite.setMatrixAt(n++, m4.compose(ps, flip, sc));
      }
      for (const u of m.vines) {
        const roof = this.roofAt(c, u, -0.35), [x, z] = at(u, -0.35 + (hash(u * 10 | 0, 3, c.seed) - 0.5) * 0.4);
        ps.set(x, c.padY + roof - 0.1, z); sc.set(0.7 + hash(u * 10 | 0, 4, c.seed), 1.3 + hash(u * 10 | 0, 5, c.seed) * 2.4, 0.7 + hash(u * 10 | 0, 6, c.seed)); vines.push(new THREE.Matrix4().compose(ps, qn.identity(), sc));
      }
      for (const f of m.ferns) {
        const [x, z] = at(f.u, f.w);
        ps.set(x, groundY(x, z) - 0.05, z); sc.setScalar(f.s * (0.7 + hash(f.u * 9 | 0, 1, c.seed) * 0.8));
        ferns.push(new THREE.Matrix4().compose(ps, qn.setFromAxisAngle(new THREE.Vector3(0, 1, 0), hash(f.w * 9 | 0, 2, c.seed) * 6.28), sc));
      }
    }
    tite.count = n; tite.instanceMatrix.needsUpdate = true; tite.frustumCulled = false; tite.userData.skipAutoShadow = true; this.outer.add(tite);
    const mk = (geo: THREE.BufferGeometry, list: THREE.Matrix4[], mat: THREE.Material): void => {
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.frustumCulled = false; mesh.userData.skipAutoShadow = true; this.outer.add(mesh);
    };
    mk(fern, ferns, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    mk(vine, vines, new THREE.MeshLambertMaterial({ vertexColors: true }));
  }

  // ───────── Interiors ─────────

  /** Is the interior of this cave completely built (so stepping in costs nothing)? */
  isReady(id: string): boolean { const it = this.interiors.get(id); return !!it && !this.pending.has(id); }
  /** Has the shader warm-up of this interior been done (or is it running)? */
  isWarm(id: string): boolean { return this.compiled.has(id); }

  /** The build, cut into steps so that no single frame has to pay for a whole interior. */
  private stepsFor(it: Interior): (() => boolean | void)[] {
    const steps: (() => boolean | void)[] = [() => this.buildShell(it), () => this.buildFormations(it), () => this.buildDecor(it),
      () => this.buildTorches(it), () => this.buildExit(it), () => this.buildDetail(it), () => this.buildLandmarks(it)];
    if (it.cave.arena) steps.push(() => this.buildArena(it), () => this.buildBoss(it));   // BOSS HOOK: the boss views mount into `it.group` in buildBoss (their GLBs start loading before you arrive)
    steps.push(() => this.buildContainers(it), () => this.buildCreatures(it));
    return steps;
  }

  /** Create the (hidden) interior and queue its build steps. Idempotent. */
  private begin(c: CaveDef): Pending | null {
    if (this.interiors.has(c.id)) return this.pending.get(c.id) ?? null;
    const group = new THREE.Group(); group.name = `cave:${c.id}`; group.visible = false;
    const it: Interior = { cave: c, group, chests: [], creatures: [], water: null, lanterns: [], glows: [] };
    this.inner.add(group); this.interiors.set(c.id, it);
    const p: Pending = { it, steps: this.stepsFor(it), i: 0 };
    this.pending.set(c.id, p);
    return p;
  }

  /**
   * Run build steps of a cave's interior until `budgetMs` has been spent (at least one step per call). Returns true when it is complete.
   * The world calls this a few metres at a time while you approach; update() finishes whatever is left if you are already inside.
   */
  prepare(c: CaveDef, budgetMs = PREBUILD_BUDGET_MS): boolean {
    const p = this.begin(c);
    if (!p) return true;
    const t0 = performance.now();
    do { if (p.steps[p.i]!() !== true) p.i++; } while (p.i < p.steps.length && performance.now() - t0 < budgetMs);
    if (p.i >= p.steps.length) this.pending.delete(c.id);
    return p.i >= p.steps.length;
  }

  private interior(c: CaveDef): Interior {
    while (!this.prepare(c, Infinity)) { /* finish synchronously (only when you arrive before the background build is done) */ }
    return this.interiors.get(c.id)!;
  }

  /**
   * Compile this interior's shaders ahead of time with the live (constant) light set, so the first frame inside needs no program build.
   * Called by update() once the renderer is known; also public for a loading screen / tests.
   */
  warm(renderer: THREE.WebGLRenderer, camera: THREE.Camera, id: string): void {
    const it = this.interiors.get(id); if (!it || this.pending.has(id) || this.compiled.has(id)) return;
    this.compiled.add(id);
    try { void (renderer.compileAsync ? renderer.compileAsync(it.group, camera, this.scene) : Promise.resolve(renderer.compile(it.group, camera, this.scene))).catch(() => { /* a failed warm-up only costs the old hitch */ }); } catch { /* ditto */ }
  }

  /**
   * The rock shell as a resumable task: each call works for ~3 ms and returns true while there is more to do (the depth grid, the
   * vertices, the index buffer, the normals and the colours are the heavy parts of the whole interior, so they are time-sliced).
   */
  private buildShell(it: Interior): boolean {
    const task = it.shell ??= this.shellTask(it);
    return task();
  }

  private shellTask(it: Interior): () => boolean {
    const c = it.cave, { x0, z0, x1, z1 } = c.bounds, q = this.quality();
    // The grid only needs the open space and the rock skin round it: cells whose corners are all deep in the rock are skipped, and
    // the cell size grows (bounded vertex count per quality tier) for the very big interiors, so a 300 m cave costs what a small one did.
    const base = q === 'low' ? 0.75 : q === 'medium' ? 0.55 : 0.45, maxV = q === 'low' ? 60000 : q === 'medium' ? 100000 : 150000, sd = c.seed;
    let STEP = base, nx = 0, nz = 0, M = 0, N = 0, dep!: Float32Array, vid!: Int32Array, all!: Float32Array, pos!: Float32Array, col!: Float32Array;
    let phase = 0, attempt = 0, j = 0, v = 0, geo!: THREE.BufferGeometry, nor!: THREE.BufferAttribute;
    const idx: number[] = [];
    const mouth = c.nodes[0]!, t = new THREE.Color(), warm = new THREE.Color('#c4b48e'), STREAK = new THREE.Color('#b3a584'), ALGAE = new THREE.Color('#3f5a3a'), SILT = new THREE.Color('#463d33');
    const floorBase = new THREE.Color('#857d6e'), wallBase = new THREE.Color('#948c7a'), roofBase = new THREE.Color('#726e66');
    return (): boolean => {
      const end = performance.now() + 3;
      for (;;) {
        switch (phase) {
          case 0: nx = Math.ceil((x1 - x0) / STEP) + 1; nz = Math.ceil((z1 - z0) / STEP) + 1; all = new Float32Array(nx * nz); j = 0; phase = 1; break;
          case 1:   // the depth field on the grid
            while (j < nz) {
              for (let i = 0; i < nx; i++) all[j * nx + i] = caveDepth(c, x0 + i * STEP, z0 + j * STEP).d;
              j++; if (performance.now() > end && j < nz) return true;
            }
            phase = 2; return true;
          case 2: {   // which cells are kept
            vid = new Int32Array(nx * nz).fill(-1); M = 0;
            for (let jj = 0; jj < nz - 1; jj++) for (let i = 0; i < nx - 1; i++) {
              const a0 = jj * nx + i;
              if (Math.max(all[a0]!, all[a0 + 1]!, all[a0 + nx]!, all[a0 + nx + 1]!) < -1.9) continue;
              for (const k of [a0, a0 + 1, a0 + nx, a0 + nx + 1]) if (vid[k]! < 0) vid[k] = M++;
            }
            dep = new Float32Array(M);
            for (let k = 0; k < nx * nz; k++) if (vid[k]! >= 0) dep[vid[k]!] = all[k]!;
            if (M * 2 > maxV && attempt < 3) { STEP *= Math.sqrt((M * 2) / maxV) * 1.02; attempt++; phase = 0; return true; }
            N = M; pos = new Float32Array(N * 2 * 3); j = 0; phase = 3; return true;
          }
          case 3:   // vertex positions: floor and roof
            while (j < nz) {
              for (let i = 0; i < nx; i++) {
                const k = vid[j * nx + i]!;
                if (k < 0) continue;
                const x = x0 + i * STEP, z = z0 + j * STEP, d = dep[k]!;
                let fy = caveFloorY(c, x, z), ry = caveRoofY(c, x, z);
                // Real rock is never smooth: gentle undulation underfoot (the walk height is unchanged where you stand), heavy
                // lumps and ledges where the floor climbs into the wall, a rough roof with stepped beds.
                const wallW = 1 - sm(-0.3, 0.45, d);
                fy += (fbm3(x * 0.9, 1, z * 0.9, sd + 3, 3) - 0.5) * 0.09 * (1 - wallW) + (fbm3(x * 0.55, fy * 0.55, z * 0.55, sd + 5, 4) - 0.5) * 1.3 * wallW;
                ry += (fbm3(x * 0.5, ry * 0.5, z * 0.5, sd + 7, 4) - 0.5) * 0.9 + Math.sin(ry * 3.2 + fbm3(x * 0.4, 0, z * 0.4, sd + 9, 2) * 5) * 0.06;
                if (ry < fy + 0.15) ry = fy + 0.15;
                pos.set([x, fy, z], k * 3); pos.set([x, ry, z], (N + k) * 3);
              }
              j++; if (performance.now() > end && j < nz) return true;
            }
            j = 0; phase = 4; return true;
          case 4:   // triangles
            while (j < nz - 1) {
              for (let i = 0; i < nx - 1; i++) {
                const a = vid[j * nx + i]!, b = vid[j * nx + i + 1]!, cc = vid[(j + 1) * nx + i]!, d = vid[(j + 1) * nx + i + 1]!;
                if (a < 0 || b < 0 || cc < 0 || d < 0) continue;
                if (Math.max(dep[a]!, dep[b]!, dep[cc]!, dep[d]!) < -1.9) continue;
                idx.push(a, cc, b, b, cc, d);                       // floor, facing up
                idx.push(N + a, N + b, N + cc, N + b, N + d, N + cc); // roof, facing down
              }
              j++; if (performance.now() > end && j < nz - 1) return true;
            }
            phase = 5; return true;
          case 5:
            geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
            geo.setIndex(idx); phase = 6; return true;
          case 6:
            geo.computeVertexNormals(); nor = geo.getAttribute('normal') as THREE.BufferAttribute; col = new Float32Array(N * 2 * 3); v = 0; all = null as unknown as Float32Array; phase = 7; return true;
          case 7:   // colour: strata and mineral veins, flowstone streaks down the walls, damp and algae by the water, occlusion in the corners, daylight tint at the mouth
            while (v < N * 2) {
              const L = v < N ? 0 : 1, k = v - L * N, x = pos[v * 3]!, y = pos[v * 3 + 1]!, z = pos[v * 3 + 2]!, d = dep[k]!;
              const wallness = 1 - sm(0.2, 1.5, d) * (L === 0 ? 1 : 0.75);          // on the walls (both layers reach them)
              const ny = nor.getY(v) * (L === 0 ? 1 : -1);
              const vein = fbm3(x * 0.9, y * 1.8, z * 0.9, sd + 51, 3);
              const band = Math.sin(y * 4.4 + fbm3(x * 0.3, y * 0.3, z * 0.3, sd + 57, 2) * 6) * 0.5 + 0.5;
              t.copy(L === 0 ? floorBase : roofBase).lerp(wallBase, wallness * 0.8).multiplyScalar(0.72 + vein * 0.5 + (band - 0.5) * 0.14 * wallness);
              // Flowstone: pale vertical drip streaks (stretched noise) on the walls and under the roof.
              const streak = fbm3(x * 2.4, y * 0.28, z * 2.4, sd + 61, 3);
              t.lerp(STREAK, sm(0.56, 0.72, streak) * Math.max(wallness, L === 1 ? 0.5 : 0) * 0.5);
              if (L === 0) {
                // Silt in the low places, damp and algae by the water.
                t.lerp(SILT, sm(0.55, 0.3, fbm3(x * 0.4, 0, z * 0.4, sd + 71, 3)) * (1 - wallness) * 0.5);
                if (c.pool) {
                  const wet = Math.max(0, 1 - Math.hypot(x - c.pool.x, z - c.pool.z) / (c.pool.r + 2.6));
                  t.multiplyScalar(1 - wet * 0.38); t.lerp(ALGAE, wet * wet * sm(0.4, 0.62, fbm3(x * 0.8, 0, z * 0.8, sd + 73, 2)) * 0.6);
                }
              }
              // Occlusion: darker where the wall meets floor/roof, deeper into the narrow reaches.
              t.multiplyScalar(THREE.MathUtils.lerp(0.62, 1, sm(-0.9, 1.7, d)) * (0.9 + 0.1 * ny));
              t.lerp(warm, Math.exp(-Math.hypot(x - mouth.x, z - mouth.z) / 7) * (L === 0 ? 0.3 : 0.2));
              col[v * 3] = t.r; col[v * 3 + 1] = t.g; col[v * 3 + 2] = t.b;
              v++; if ((v & 255) === 0 && performance.now() > end && v < N * 2) return true;
            }
            geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
            this.finishShell(it, geo); return false;
        }
      }
    };
  }

  private finishShell(it: Interior, geo: THREE.BufferGeometry): void {
    const c = it.cave, mouth = c.nodes[0]!;
    const mesh = new THREE.Mesh(geo, this.rockMaterial(THREE.DoubleSide, 'cave'));
    mesh.frustumCulled = false; mesh.userData.skipAutoShadow = true;
    it.group.add(mesh);
    // Pool: a glassy teal sheet just under the lip of its basin, with a rim of wet stones.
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

  /**
   * Stalactites and rubble are scattered here (soft: nothing to stop you); the SOLID formations (stalagmites, columns, breakdown
   * boulders) come from the shared plan (`cave.features`), the very positions the server collides with.
   */
  private buildFormations(it: Interior): boolean {
    const task = it.formations ??= this.formationsTask(it);
    return task();
  }

  private formationsTask(it: Interior): () => boolean {
    const c = it.cave, { x0, z0, x1, z1 } = c.bounds, sd = c.seed;
    type P = [number, number, number];
    const spots = { tite: [] as P[], rock: [] as P[] };
    const area = (x1 - x0) * (z1 - z0);
    const tries = Math.min(12000, Math.round(area * 0.9));
    let phase = 0, kk = 0;
    const scatter = (end: number): boolean => {
    for (let k = kk; k < tries; k++) {
      if ((k & 255) === 255 && performance.now() > end) { kk = k + 1; return true; }
      const x = x0 + hash(k, 1, sd) * (x1 - x0), z = z0 + hash(k, 2, sd) * (z1 - z0);
      const { d } = caveDepth(c, x, z);
      if (d < 0.1) continue;
      const near = Math.hypot(x - c.nodes[0]!.x, z - c.nodes[0]!.z) < 5 || Math.hypot(x - c.spawn.x, z - c.spawn.z) < 2.4;
      const roll = hash(k, 3, sd), r = hash(k, 4, sd);
      if (roll < 0.4) spots.tite.push([x, z, r]);
      else if (roll > 0.62 && roll < 0.92 && !near && laneDist(c, x, z) > 1.2) spots.rock.push([x, z, r]);
    }
    return false;
    };
    const m4 = new THREE.Matrix4(), qn = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), ps = new THREE.Vector3();
    const flip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI), yaw = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const mk = (geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[], colors?: THREE.Color[]): void => {
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((m, i) => { mesh.setMatrixAt(i, m); if (colors) mesh.setColorAt(i, colors[i]!); });
      mesh.frustumCulled = false; mesh.userData.skipAutoShadow = true;
      it.group.add(mesh);
    };
    const spele = (): void => {
    const limestone = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 });
    // Speleothems: three shapes each, so no two neighbours are twins.
    const tites: THREE.Matrix4[][] = [[], [], []], mites: THREE.Matrix4[][] = [[], [], []], cols: THREE.Matrix4[] = [];
    for (const [x, z, r] of spots.tite) {
      const ry = caveRoofY(c, x, z), gap = ry - caveFloorY(c, x, z);
      const h = 0.35 + Math.pow(r, 1.8) * Math.min(3.4, gap * 0.34), w = 0.5 + r * 0.8;
      ps.set(x, ry + 0.25, z); sc.set(w, h, w); qn.copy(flip).premultiply(yaw.setFromAxisAngle(up, r * 40));
      tites[Math.floor(r * 3.99) % 3]!.push(m4.clone().compose(ps, qn, sc));
    }
    // The solid ones, at the shared plan's positions: a stalagmite (with its smaller neighbours) or a column from floor to roof.
    for (const f of c.features) {
      if (f.kind === 'mite') {
        ps.set(f.x, caveFloorY(c, f.x, f.z) - 0.12, f.z); sc.set(f.w, f.h, f.w); qn.setFromAxisAngle(up, f.yaw);
        mites[Math.floor(f.seed * 5.1) % 3]!.push(m4.clone().compose(ps, qn, sc));
      } else if (f.kind === 'column') {
        ps.set(f.x, caveFloorY(c, f.x, f.z) - 0.2, f.z); sc.set(f.w, f.h, f.w); qn.setFromAxisAngle(up, f.yaw);
        cols.push(m4.clone().compose(ps, qn, sc));
      }
    }
    for (let v = 0; v < 3; v++) { mk(speleothemGeometry(sd % 97 + v * 13, false), limestone, tites[v]!); mk(speleothemGeometry(sd % 89 + v * 17 + 3, true), limestone, mites[v]!); }
    mk(columnGeometry(sd % 53), limestone, cols);
    };
    const rocks = (): void => {
    // Rocks: the same fractured generator as the island rocks. Wall boulders swell out of the walls; rubble litters the floor;
    // a ring of stones rims the pool.
    const rockMat = this.rockMaterial(), cave = new THREE.Color('#8a8478'), dark = new THREE.Color('#5a554d'), col = new THREE.Color();
    const boulders: THREE.Matrix4[][] = [[], []], boulderCol: THREE.Color[][] = [[], []], rubble: THREE.Matrix4[][] = [[], []], rubbleCol: THREE.Color[][] = [[], []];
    for (const f of c.features) {
      if (f.kind !== 'boulder') continue;
      const s = f.w, r = f.seed, fy = caveFloorY(c, f.x, f.z);
      e.set(r * 0.4, f.yaw, r * 0.3); qn.setFromEuler(e); ps.set(f.x, fy + s * 0.15, f.z); sc.set(s, s * 0.9, s * (0.8 + r * 0.5));
      const b = r < 0.5 ? 0 : 1; boulders[b]!.push(m4.clone().compose(ps, qn, sc)); boulderCol[b]!.push(col.clone().lerpColors(dark, cave, hash(Math.floor(f.x * 7), Math.floor(f.z * 7), sd)));
    }
    spots.rock.forEach(([x, z, r], i) => {
      const s = 0.1 + Math.pow(r, 2) * 0.5, b = i % 2;
      e.set(r * 5, r * 9, r * 3); qn.setFromEuler(e); ps.set(x, caveFloorY(c, x, z) + s * 0.1, z); sc.set(s, s * 0.7, s * 1.1);
      rubble[b]!.push(m4.clone().compose(ps, qn, sc)); rubbleCol[b]!.push(col.clone().lerpColors(dark, cave, r));
    });
    if (c.pool) {
      const n = 14 + Math.round(c.pool.r * 2);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + hash(i, 5, sd) * 0.3, rr = c.pool.r * (0.98 + hash(i, 6, sd) * 0.25), x = c.pool.x + Math.cos(a) * rr, z = c.pool.z + Math.sin(a) * rr;
        if (caveDepth(c, x, z).d < 0.7) continue;
        const s = 0.16 + hash(i, 7, sd) * 0.3;
        e.set(hash(i, 8, sd), a, 0); qn.setFromEuler(e); ps.set(x, caveFloorY(c, x, z) + s * 0.12, z); sc.set(s * 1.2, s * 0.65, s);
        rubble[i % 2]!.push(m4.clone().compose(ps, qn, sc)); rubbleCol[i % 2]!.push(col.clone().lerpColors(dark, cave, 0.2 + hash(i, 9, sd) * 0.4));
      }
    }
    rocksMeshes = (): void => {
    const rubbleStyles = [ROCK_STYLES.pebble, ROCK_STYLES.rock], boulderStyles = [ROCK_STYLES.rock, { ...ROCK_STYLES.boulder, detail: this.quality() === 'low' ? 2 : 3 }];
    for (let b = 0; b < 2; b++) {
      mk(realisticRock(sd % 211 + b * 31 + 400, boulderStyles[b]!), rockMat, boulders[b]!, boulderCol[b]!);
      mk(realisticRock(sd % 173 + b * 29 + 460, rubbleStyles[b]!), rockMat, rubble[b]!, rubbleCol[b]!);
    }
    };
    };
    let rocksMeshes: () => void = () => {};
    return (): boolean => {
      if (phase === 0) { if (scatter(performance.now() + 3)) return true; phase = 1; return true; }
      if (phase === 1) { spele(); phase = 2; return true; }
      if (phase === 2) { rocks(); phase = 3; return true; }
      rocksMeshes(); return false;
    };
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

  // Torches along the walls, the daylight opening of the exit and the extra detail of the cave: one step each.
  private buildTorches(it: Interior): void {
    const q = this.quality(), c = it.cave;
    it.torches = new TorchSet(planInteriorTorches(c, q), q, interiorFloor(c), 'cave-torches');
    it.group.add(it.torches.group); it.lanterns.push(...it.torches.flames);
  }
  private buildExit(it: Interior): void { it.exit = new ExitOpening(it.cave, this.quality()); it.group.add(it.exit.group); }
  private buildDetail(it: Interior): void { it.detail = new CaveDetail(it.cave, this.quality()); it.group.add(it.detail.group); }
  private buildLandmarks(it: Interior): void { it.landmarks = new CaveLandmarks(it.cave, this.quality()); it.group.add(it.landmarks.group); it.lanterns.push(...it.landmarks.fires); }

  private buildArena(it: Interior): void {
    if (!it.cave.arena) return;
    const a = it.cave.arena.style === 'altar' ? new AltarDressing(it.cave, this.quality(), this.tex) : new ArenaDressing(it.cave, this.quality(), this.tex);
    it.arena = a; it.group.add(a.group); it.lanterns.push(...a.lights);   // the braziers join the pooled lantern lights
  }
  private buildBoss(it: Interior): void {
    if (it.cave.id === ALTAR_CAVE_ID) { it.empress = new EmpressView(it.cave, this.quality(), this.subscribe); it.group.add(it.empress.group); }   // the boss of Whisper Steps
    if (it.cave.id === ECHO_HOLLOW_ID) { it.gorgath = new GorgathView(it.cave, this.quality(), this.subscribe, (a) => this.onShake?.(a)); it.group.add(it.gorgath.group); }   // Gorgath, the Killer Croc of Hushwater
    if (it.cave.id === MOONFANG_CAVE_ID) { it.moonfang = new MoonfangView(it.cave, this.quality(), this.subscribe, (a) => this.onShake?.(a)); it.group.add(it.moonfang.group); }   // Fenrath the Moonfang of Turtle Cove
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
      it.chests.push({ c: k, root, lid, glint, sword: k.tier === 'sword', coins: root.getObjectByName('coins') ?? undefined });
    }
  }

  /** One creature per call (each is a sculpted, jointed rig): returns true while there are more. */
  private buildCreatures(it: Interior): boolean {
    const cr = it.cave.creatures[it.creatures.length];
    if (!cr) return false;
    const root = new THREE.Group();
    // Sculpted models shared with the island animals (world/animal-cave.ts): a fruit bat on finger-bone wings, a jointed crab.
    const rig = cr.kind === 'bat' ? createCaveBat(cr.phase) : createCaveCrab(cr.phase);
    root.add(rig.node);
    it.creatures.push({ c: cr, root, flee: new THREE.Vector2(), rig });
    it.group.add(root);
    return it.creatures.length < it.cave.creatures.length;
  }

  /** Free everything the layer built (interior dressing, entrance torches, lights, the fade overlay). */
  dispose(): void {
    for (const it of this.interiors.values()) { it.torches?.dispose(); it.exit?.dispose(); it.detail?.dispose(); it.landmarks?.dispose(); it.arena?.dispose?.(); it.empress?.dispose(); it.gorgath?.dispose(); it.moonfang?.dispose(); it.group.removeFromParent(); }
    this.interiors.clear(); this.pending.clear(); this.compiled.clear(); this.outerTorches?.dispose(); this.outerTorches = null;
    this.tex.dispose(); this.fade.remove();
    for (const l of [this.ambient, this.torch, this.mouth, ...this.lantern]) l.removeFromParent();
    this.outer.removeFromParent(); this.inner.removeFromParent();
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
    { const t = performance.now() - this.fadeStart, k = t < FADE_HOLD_MS ? 1 : Math.max(0, 1 - (t - FADE_HOLD_MS) / FADE_MS); this.setFade(k > 0 ? String(Math.round(k * k * 1000) / 1000) : '0'); }   // real time: independent of the frame rate
    if (!c) {
      if (this.wasIn) this.leave();
      const day = readSky().daylight;
      this.outerTorches?.update(f.t, f.camera, torchLit(false, day));
      this.outsideLights(f.own, day);
      return false;
    }
    if (!this.wasIn) { this.wasIn = true; this.savedEnv = this.scene.environmentIntensity; this.flash(); }   // the swap happens behind the (already black) fade
    const it = this.interior(c);
    for (const i of this.interiors.values()) i.group.visible = i === it;
    this.hideWorld();
    this.light(f, it);
    this.animate(f, it);
    return true;
  }

  /** The nearest cave entrance to a point, with its squared distance. */
  private nearest(own: { x: number; z: number }): { c: CaveDef; d2: number } | null {
    let best: CaveDef | null = null, bd = Infinity;
    for (const c of allCaves()) { const d = (c.x - own.x) ** 2 + (c.z - own.z) ** 2; if (d < bd) { bd = d; best = c; } }
    return best ? { c: best, d2: bd } : null;
  }

  /**
   * Outside: every cave light stays on at intensity 0 (see the note on the light pool), the mouth light is parked a few metres inside the
   * nearest entrance (within 70 m: strong by day, warm at night), and the nearest interior within PREBUILD_RADIUS is built and its shaders
   * compiled in the background, a step or two per frame, so that stepping in is just a swap.
   */
  private outsideLights(own: { x: number; y: number; z: number } | null, day: number): void {
    this.ambient.intensity = this.torch.intensity = 0; for (const l of this.lantern) l.intensity = 0;
    const n = own ? this.nearest(own) : null;
    if (!n || n.d2 > 70 * 70) { this.mouth.intensity = 0; } else {
      const c = n.c, k = 1 - sm(40, 70, Math.sqrt(n.d2));
      this.mouth.position.set(c.x - Math.sin(c.yaw) * Math.min(7, c.mouth.depth * 0.4), c.padY + c.mouth.height * 0.45, c.z - Math.cos(c.yaw) * Math.min(7, c.mouth.depth * 0.4));
      this.mouth.distance = 14 + c.mouth.depth * 1.2; this.mouth.decay = 1.5; this.mouth.color.setHex(day > 0.4 ? 0xffe9c8 : 0xffa860);
      this.mouth.intensity = k * (day > 0.4 ? 9 + 12 * day : 5);
    }
    if (n && n.d2 < PREBUILD_RADIUS * PREBUILD_RADIUS) {
      if (!this.prepare(n.c)) return;
      if (this.gl && this.glCam) this.warm(this.gl, this.glCam, n.c.id);
    }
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
    this.flash();
    for (const [o, v] of this.hidden) o.visible = v;
    this.hidden.clear();
    this.scene.environmentIntensity = this.savedEnv;
    for (const i of this.interiors.values()) i.group.visible = false;
    // The cave lights are zeroed by outsideLights() (they are never hidden); the sun, hemisphere and fill were only dimmed, and the atmosphere rewrites them every frame.
  }

  private light(f: CaveFrame, it: Interior): void {
    const sc = this.scene, c = it.cave;
    for (const o of sc.children) if ((o as THREE.Light).isLight) (o as THREE.Light).intensity = 0;   // the sun means nothing down here (dimmed, never hidden: a changed light count would rebuild every shader)
    // Fenrath's den is lit well enough to read the way in and fight in (a cool, natural grey-blue, not daylight); every other cave stays dark.
    const bright = it.cave.id === MOONFANG_CAVE_ID;
    this.ambient.color.set(bright ? 0x9aa6c4 : 0x6a6c80); this.ambient.intensity = bright ? 2.3 : 0.9;
    if (sc.fog) { const fog = sc.fog as THREE.Fog; fog.color.set(bright ? 0x262a38 : 0x14110f); fog.near = bright ? 16 : 6; fog.far = bright ? 150 : 58; }
    if (sc.background instanceof THREE.Color) sc.background.set(bright ? 0x14161e : 0x0b0a09); else sc.background = new THREE.Color(bright ? 0x14161e : 0x0b0a09);
    if (sc.fog && it.arena && !bright) it.arena.applyFog(sc.fog as THREE.Fog, f.own!);
    sc.environmentIntensity = bright ? 0.55 : 0.12;
    const own = f.own!;
    this.torch.position.set(own.x, own.y + 1.9, own.z);
    const m = c.nodes[0]!;
    // Daylight pours in at the exit: warm and strong by day, a pale blue glow at night (the opening itself is cave-exit.ts).
    const sky = readSky(), xp = it.exit?.plan, xl = exitLight(sky);
    if (xp) this.mouth.position.set(xp.x - xp.out.x * 1.2, xp.y + xp.height * 0.4, xp.z - xp.out.z * 1.2); else this.mouth.position.set(m.x, caveFloorY(c, m.x, m.z) + 1.6, m.z + 1.2);
    this.mouth.distance = 18; this.mouth.decay = 1.8; this.mouth.color.copy(xl.color); this.mouth.intensity = xl.intensity;
    // The nearest lanterns, braziers and torches light themselves (a few flicker-pooled real lights, by quality). A tiny insertion
    // selection by squared distance: no array copy, no sort, no hypot per lantern per frame.
    const nLights = Math.max(2, Math.min(this.lantern.length, TORCH_CAPS[this.quality()].lights)), pi = this.pickIdx, pd = this.pickD;
    for (let i = 0; i < nLights; i++) { pi[i] = -1; pd[i] = Infinity; }
    const ls = it.lanterns;
    for (let k = 0; k < ls.length; k++) {
      const l = ls[k]!, d = (l.x - own.x) ** 2 + (l.z - own.z) ** 2;
      if (d >= pd[nLights - 1]!) continue;
      let j = nLights - 1;
      while (j > 0 && pd[j - 1]! > d) { pd[j] = pd[j - 1]!; pi[j] = pi[j - 1]!; j--; }
      pd[j] = d; pi[j] = k;
    }
    for (let i = 0; i < this.lantern.length; i++) {
      const l = this.lantern[i]!, k = i < nLights ? pi[i]! : -1;
      if (k < 0) { l.intensity = 0; continue; }
      l.position.copy(ls[k]!); l.intensity = (bright ? 11 : 7) * (1 + Math.sin(f.t * 9 + i * 2.1) * 0.05 + Math.sin(f.t * 23 + i) * 0.03);
    }
    // A darkness vignette: the further from any light (torch, lantern, the exit by day), the closer the fog draws in.
    if (sc.fog) {
      let dn = pi[0]! >= 0 ? Math.sqrt(pd[0]!) : 99;
      if (xp) dn = Math.min(dn, Math.hypot(xp.x - own.x, xp.z - own.z) * (1.6 - 0.6 * sky.daylight));
      const k = 1 - smooth01(4, 20, dn), fog = sc.fog as THREE.Fog;
      if (!bright) { fog.near = 6 + 4 * k; fog.far = 56 + 28 * k; }
    }
    this.torch.intensity = (bright ? 20 : 11) * (1 + Math.sin(f.t * 7.3) * 0.03 + Math.sin(f.t * 3.1) * 0.03);
  }

  private animate(f: CaveFrame, it: Interior): void {
    const sky = readSky();
    it.arena?.update(f.t, f.dt, f.own, f.camera, sky.daylight);
    it.empress?.update(f.t, f.dt, f.own, f.camera, sky.daylight);
    it.gorgath?.update(f.t, f.dt, f.own, f.camera, sky.daylight);
    it.moonfang?.update(f.t, f.dt, f.own, f.camera, sky.daylight);
    it.torches?.update(f.t, f.camera, 1);
    it.exit?.update(f.t, f.camera, sky, torchLit(false, sky.daylight));
    it.detail?.update(f.t, f.camera);
    it.landmarks?.update(f.t, f.camera);
    const own = f.own!, claimed = getQuestWorld()?.progress.claimedRewards ?? [];
    if (it.water) { (it.water.material as THREE.MeshPhongMaterial).opacity = 0.7 + Math.sin(f.t * 1.3) * 0.04; it.water.position.y = it.cave.pool!.waterY + Math.sin(f.t * 0.9) * 0.012; }
    it.glows.forEach((g, i) => { (g.material as THREE.SpriteMaterial).opacity = (i === 0 ? 0.25 + 0.55 * sky.daylight : 0.7) + Math.sin(f.t * 5 + i * 2) * 0.05; });
    for (const ch of it.chests) {
      const open = claimed.includes(`container:${ch.c.id}`);
      if (ch.sword) ch.root.visible = !open;
      if (ch.lid) ch.lid.rotation.x = open ? -1.9 : 0;
      if (ch.coins) ch.coins.visible = false;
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
        cr.rig!.pose(f.t, true, scared, cr.c.phase);
      } else {
        cr.root.position.set(x, caveFloorY(it.cave, x, z) + (caveFloorY(it.cave, x, z) < y0 ? 0 : 0), z);
        cr.root.rotation.y = scared ? Math.atan2(dx, dz) : p.heading;
        const moving = p.moving || scared;
        cr.rig!.pose(f.t, moving, scared, cr.c.phase);
      }
    }
  }
}
